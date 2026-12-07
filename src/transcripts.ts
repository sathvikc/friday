import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, resolvePath } from './context.js';
import { BLOCK_START } from './block.js';
import { listDir } from './fsx.js';
import { loadAdapters } from './adapters/registry.js';

/**
 * Search the tools' own local transcripts when ~/.friday has nothing. Formats are internal to each
 * tool and change between versions, so extraction is shape-based rather than schema-based: find
 * a user or assistant role and its text, skip tool calls, tool output and injected context.
 *
 * Shapes seen: Claude Code {type:"user", message:{role, content}} and, for messages sent mid-turn,
 * {type:"attachment", attachment:{type:"queued_command", prompt, origin:{kind:"human"}}}; Codex rollout
 * {type:"response_item", payload:{type:"message", role, content:[{type:"input_text", text}]}},
 * Copilot events {type:"user.message"|"assistant.message", data:{content}}.
 * Devin keeps none locally that Friday can read: use the friday-save-conversation skill there.
 */
export interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

export interface TranscriptHit {
  tool: string;
  file: string;
  line: number;
  role: Turn['role'];
  snippet: string;
  mtime: Date;
  score: number;
}

const TEXT_PARTS = new Set(['text', 'input_text', 'output_text']);

function roleOf(o: Record<string, unknown>): Turn['role'] | null {
  const pick = (v: unknown) => (v === 'user' || v === 'assistant' ? v : null);
  const type = typeof o.type === 'string' ? o.type : '';
  const m = /^(user|assistant)([._]message)?$/.exec(type);
  if (m) return m[1] as Turn['role'];
  const msg = o.message as Record<string, unknown> | undefined;
  const payload = o.payload as Record<string, unknown> | undefined;
  if (payload && typeof payload === 'object') {
    if (payload.type === 'message') return pick(payload.role);
    return null; // event_msg duplicates response_item; function calls aren't conversation
  }
  return pick(o.role) ?? (msg && typeof msg === 'object' ? pick(msg.role) : null);
}

function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    return v
      .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && TEXT_PARTS.has(String((p as Record<string, unknown>).type)))
      .map((p) => String(p.text ?? ''))
      .join('\n');
  }
  return '';
}

/** One JSONL line → a conversation turn, or null for tool traffic, metadata and injected context. */
export function turnFromLine(line: string): Turn | null {
  if (!line.startsWith('{')) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (o.isMeta || o.isSidechain) return null;
  // Claude Code: messages typed while the agent is working arrive as queued-command attachments.
  const att = o.attachment as Record<string, unknown> | undefined;
  if (o.type === 'attachment' && att?.type === 'queued_command' && typeof att.prompt === 'string') {
    const human = (att.origin as Record<string, unknown> | undefined)?.kind === 'human' || att.humanTurn === true;
    return human && att.prompt.trim() ? { role: 'user', text: att.prompt.trim() } : null;
  }
  const role = roleOf(o);
  if (!role) return null;
  const msg = (o.message ?? o.payload ?? o.data ?? o) as Record<string, unknown>;
  const text = textOf(msg.content ?? msg.text ?? (typeof o.message === 'string' ? o.message : undefined)).trim();
  if (!text) return null;
  // Harness-injected context (environment blocks, AGENTS.md, slash-command echoes) and Friday's own memory block.
  if (/^<[a-z_-]+[\s>]/i.test(text) || /^# AGENTS\.md instructions/.test(text) || text.includes(BLOCK_START.slice(0, 18))) return null;
  return { role, text };
}

export function readTurns(file: string): Array<Turn & { line: number }> {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const turns: Array<Turn & { line: number }> = [];
  const seen = new Set<string>();
  raw.split('\n').forEach((l, i) => {
    const t = turnFromLine(l.trim());
    if (!t) return;
    const key = `${t.role}\u0000${t.text}`;
    if (seen.has(key)) return;
    seen.add(key);
    turns.push({ ...t, line: i + 1 });
  });
  return turns;
}

function walkFiles(dir: string, match: RegExp, depth = 0, out: string[] = []): string[] {
  if (depth > 6) return out;
  for (const name of listDir(dir)) {
    const p = path.join(dir, name);
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) walkFiles(p, match, depth + 1, out);
    else if (match.test(name)) out.push(p);
  }
  return out;
}

/** Transcript files per tool, newest first. */
export function transcriptFiles(ctx: Ctx, maxFiles = 300): Array<{ tool: string; file: string; mtime: Date }> {
  const files: Array<{ tool: string; file: string; mtime: Date }> = [];
  for (const a of loadAdapters(ctx)) {
    if (!a.transcripts) continue;
    const re = new RegExp(a.transcripts.match);
    for (const file of walkFiles(resolvePath(a.transcripts.dir, ctx), re)) {
      try {
        files.push({ tool: a.id, file, mtime: fs.statSync(file).mtime });
      } catch {
        /* vanished */
      }
    }
  }
  return files.sort((x, y) => y.mtime.getTime() - x.mtime.getTime()).slice(0, maxFiles);
}

function snippetAround(text: string, terms: string[], width = 220): string {
  const flat = text.replace(/\s+/g, ' ');
  const lower = flat.toLowerCase();
  const at = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0));
  const start = Math.max(0, at - 60);
  const s = flat.slice(start, start + width);
  return `${start > 0 ? '…' : ''}${s}${start + width < flat.length ? '…' : ''}`;
}

export function searchTranscripts(ctx: Ctx, terms: string[], limit = 10): TranscriptHit[] {
  const hits: TranscriptHit[] = [];
  for (const { tool, file, mtime } of transcriptFiles(ctx)) {
    for (const t of readTurns(file)) {
      const lower = t.text.toLowerCase();
      const score = terms.filter((x) => lower.includes(x)).length;
      if (!score) continue;
      hits.push({ tool, file, line: t.line, role: t.role, snippet: snippetAround(t.text, terms), mtime, score });
    }
  }
  // Best match first; newer sessions win ties (files are already newest first, sort is stable).
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
