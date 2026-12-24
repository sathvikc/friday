import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { type Ctx, resolvePath } from '../lib/context.js';
import { BLOCK_START } from '../lib/block.js';
import { askedIn, hasJobCall, type Row, stampsIn, withoutCatchUps } from '../background/catchup.js';
import { chatsSince } from '../home/config.js';
import { cacheFile, exists, listDir, readJson, readText, writeText } from '../lib/fsx.js';
import { loadHarnesses } from '../harnesses/registry.js';
import { scriptChats, scriptMessages } from '../harnesses/script.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { queryTerms, rank, recencyWeight, stem } from './search.js';

/**
 * Search the tools' own local transcripts when ~/.friday has nothing. Formats are internal to each
 * tool and change between versions, so extraction is shape-based rather than schema-based: find
 * a user or assistant role and its text, skip tool calls, tool output and injected context.
 *
 * Shapes seen: Claude Code {type:"user", message:{role, content}} and, for messages sent mid-turn,
 * {type:"attachment", attachment:{type:"queued_command", prompt, origin:{kind:"human"}}}; Codex rollout
 * {type:"response_item", payload:{type:"message", role, content:[{type:"input_text", text}]}},
 * Gemini CLI {type:"user"|"gemini", content: "text" or [{text}]}, Antigravity {type:"USER_INPUT"|"PLANNER_RESPONSE", status, content},
 * Copilot CLI and VS Code legacy events {type:"user.message"|"assistant.message", data:{content}}.
 * Devin CLI keeps sessions in SQLite, read through `node:sqlite` (see devinSessions). Devin Desktop and
 * cloud sessions aren't readable: use the friday-save-conversation skill there.
 *
 * Not conversation, and skipped: whole files that are a subagent's thread (Codex guardian reviews and
 * spawned agents mark it in the first line, `payload.source.subagent`; Claude keeps them under
 * `subagents/`, excluded by the harness); Claude's API replays (`api-request*` line types), compaction
 * summaries, synthetic and API-error replies, and headless SDK runs (`entrypoint:"sdk-cli"`).
 *
 * Every reader here also leaves out the parts of a chat that were a catch-up with Friday (catchup.ts), so learning,
 * saved chats, search and everything else that reads a chat never sees one.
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
  matched: number;
  total: number;
}

const TEXT_PARTS = new Set(['text', 'input_text', 'output_text']);
/** A part of a message that is text. Gemini CLI gives parts no type. */
const isText = (p: Record<string, unknown>) => (p.type === undefined ? typeof p.text === 'string' : TEXT_PARTS.has(String(p.type)));
const TAG_ONLY = /^<\/?[a-z_-]+(\s[^>]*)?>$/i;
const TURN_TYPE = /^(user|assistant|gemini)([._]message)?$/;
// Codex lists attached files ahead of the request: "# Files mentioned by the user: <paths> … ## My request:\n<text>".
// Pasted files ("# Files pasted by the user:") are the user's own text and stay.
const ATTACHMENTS = /^# Files mentioned by the user:[\s\S]*?\n## My request:\n/;

/** What someone typed, without what Antigravity wraps around it (<USER_REQUEST>…</USER_REQUEST>, then details of its own). */
export const typedText = (text: string): string => (/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(text)?.[1] ?? text).trim();

const foldersFile = (ctx: Ctx) => cacheFile(ctx, 'chat-folders.json');

/** Remember the folder a chat is in, for a harness whose chats don't say. The newest 1,000 are kept. */
export function noteFolder(ctx: Ctx, tool: string, id: string, folder: string): void {
  const all = readJson<Record<string, string>>(foldersFile(ctx), {});
  const key = `${tool}:${id}`;
  if (all[key] === folder) return;
  delete all[key];
  writeText(ctx, foldersFile(ctx), `${JSON.stringify(Object.fromEntries([...Object.entries(all), [key, folder]].slice(-1000)))}\n`);
}

// Gemini CLI keeps what a hook added (Friday's own notes too) inside the user's message.
const HOOK_CONTEXT = /<hook_context>[\s\S]*?<\/hook_context>/g;

function roleOf(o: Record<string, unknown>): Turn['role'] | null {
  const pick = (v: unknown) => (v === 'user' || v === 'assistant' ? v : null);
  const type = typeof o.type === 'string' ? o.type : '';
  const m = TURN_TYPE.exec(type);
  if (m) return m[1] === 'user' ? 'user' : 'assistant';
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
      .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && isText(p as Record<string, unknown>))
      .map((p) => String(p.text ?? ''))
      .filter((t) => !TAG_ONLY.test(t.trim())) // Codex wraps pasted images in `<image …>` / `</image>` parts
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
  // Claude Code: hidden or injected lines, subagent turns, compaction summaries, rate-limit/API-error
  // replies, and headless SDK runs (plugins and scripts calling `claude -p`).
  if (o.isMeta || o.isSidechain || o.isCompactSummary || o.isApiErrorMessage || o.entrypoint === 'sdk-cli') return null;
  if ((o.message as Record<string, unknown> | undefined)?.model === '<synthetic>') return null;
  // Claude Code: messages typed while the agent is working arrive as queued-command attachments.
  const att = o.attachment as Record<string, unknown> | undefined;
  if (o.type === 'attachment' && att?.type === 'queued_command' && typeof att.prompt === 'string') {
    const human = (att.origin as Record<string, unknown> | undefined)?.kind === 'human' || att.humanTurn === true;
    return human && att.prompt.trim() ? { role: 'user', text: att.prompt.trim() } : null;
  }
  if (o.type === 'USER_INPUT' || o.type === 'PLANNER_RESPONSE') {
    const text = typeof o.content === 'string' && o.status !== 'RUNNING' ? typedText(o.content) : '';
    return text ? { role: o.type === 'USER_INPUT' ? 'user' : 'assistant', text } : null;
  }
  // A typed line that isn't a turn (Claude's `api-request*` replays of the whole prompt, metadata) is
  // never conversation, even when it carries a message with a role.
  if (typeof o.type === 'string' && !o.payload && !TURN_TYPE.test(o.type)) return null;
  const role = roleOf(o);
  if (!role) return null;
  const msg = (o.message ?? o.payload ?? o.data ?? o) as Record<string, unknown>;
  const text = textOf(msg.content ?? msg.text ?? (typeof o.message === 'string' ? o.message : undefined))
    .trim()
    .replace(ATTACHMENTS, '')
    .replace(HOOK_CONTEXT, '')
    .trim();
  if (!text) return null;
  // Harness-injected context (environment blocks, AGENTS.md, slash-command echoes, interrupt markers)
  // and Friday's own memory block.
  if (/^<[a-z_-]+[\s>]/i.test(text) || /^# AGENTS\.md instructions/.test(text) || /^\[Request interrupted by user/.test(text)) return null;
  if (text.includes(BLOCK_START.slice(0, 18))) return null;
  return { role, text };
}

type LineTurn = Turn & { line: number };

/** What a reader found: the turns, and whether a catch-up was left out of them. */
interface Read {
  turns: LineTurn[];
  left: boolean;
}

/** The user started this themselves, though it isn't kept as a message: a skill by its name, a scheduled run (Claude Code). */
const STARTED = /^\s*<(?:command-name|command-message|scheduled-task)\b/;
/** Lines that repeat earlier ones: a compaction, or everything sent to the model. A stamp in there is a copy. */
const REPEATS = /"isCompactSummary":true|"type":"(?:compacted|prompt_snapshot|summary|session\.compaction_[a-z]+)"/;

/** One line of a JSONL chat, with what tells a catch-up from the rest. */
function rowFrom(line: string, n: number): Row<LineTurn> {
  const turn = turnFromLine(line);
  const row: Row<LineTurn> = turn ? { turn: { ...turn, line: n } } : {};
  if (turn?.role === 'user') {
    if (/^\{[^\n]*"type":"queued_command"/.test(line)) row.meanwhile = true;
  } else if (!turn && /"role":"user"/.test(line) && /<(?:command-|scheduled-task)/.test(line)) {
    try {
      const o = JSON.parse(line) as { isMeta?: unknown; message?: { content?: unknown } };
      if (!o.isMeta && STARTED.test(textOf(o.message?.content))) row.start = true;
    } catch {
      /* a line cut short */
    }
  }
  if ((turn?.role === 'user' || row.start) && !row.meanwhile) {
    const at = Date.parse(/"timestamp":"([^"]+)"/.exec(line)?.[1] ?? '');
    if (at) row.at = at;
  }
  if (line.includes('[Friday job ') && !REPEATS.test(line)) {
    const quoted = turn ? stampsIn(turn.text) : [];
    row.stamps = stampsIn(line).filter((s) => !quoted.includes(s));
  }
  return row;
}

/** Search drops repeated text; a saved copy keeps every turn. */
function dedupe(turns: LineTurn[]): LineTurn[] {
  const seen = new Set<string>();
  return turns.filter((t) => {
    const key = `${t.role}\u0000${t.text}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

function readLines(file: string, asked?: number[]): Read {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return { turns: [], left: false };
  }
  return withoutCatchUps(raw.split('\n').map((l, i) => rowFrom(l.trim(), i + 1)), asked);
}

/** Turns in order. Search dedupes repeated text; a saved copy keeps every turn (`dedupe: false`). */
export function readTurns(file: string, opts: { dedupe?: boolean } = {}): LineTurn[] {
  const { turns } = readLines(file);
  return opts.dedupe === false ? turns : dedupe(turns);
}

/** VS Code stores a full chat snapshot first, followed by mutable metadata/removal events. */
export function readVscodeTurns(file: string, opts: { dedupe?: boolean } = {}): LineTurn[] {
  const { turns } = readSnapshot(file);
  return opts.dedupe === false ? turns : dedupe(turns);
}

function readSnapshot(file: string): Read {
  const none = { turns: [], left: false };
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return none;
  }
  let line: string;
  try {
    const chunks: Buffer[] = [];
    const buf = Buffer.alloc(64 * 1024);
    let length = 0;
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      const newline = buf.subarray(0, n).indexOf(0x0a);
      const size = newline < 0 ? n : newline;
      if (size) chunks.push(Buffer.from(buf.subarray(0, size)));
      length += size;
      if (newline >= 0) break;
    }
    line = Buffer.concat(chunks, length).toString('utf8').replace(/\r$/, '');
  } catch {
    return none;
  } finally {
    fs.closeSync(fd);
  }
  let snapshot: Record<string, unknown>;
  try {
    snapshot = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return none;
  }
  if (snapshot.kind !== 0 || !snapshot.v || typeof snapshot.v !== 'object' || Array.isArray(snapshot.v)) return none;
  const state = snapshot.v as Record<string, unknown>;
  const requests = Array.isArray(state.requests) ? state.requests : [];
  const rows: Array<Row<LineTurn>> = [];
  for (const value of requests) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const request = value as Record<string, unknown>;
    const message = request.message && typeof request.message === 'object' && !Array.isArray(request.message)
      ? request.message as Record<string, unknown>
      : undefined;
    const prompt = typeof message?.text === 'string' ? message.text.trim() : '';
    // One request is one part of the chat: its commands and what they printed are in it.
    const { message: _typed, response: parts, ...rest } = request;
    const shown = (part: unknown) => !!part && typeof part === 'object' && !Object.hasOwn(part, 'kind');
    const work = JSON.stringify([rest, Array.isArray(parts) ? parts.filter((p) => !shown(p)) : []]);
    const at = typeof request.timestamp === 'number' ? request.timestamp : undefined;
    rows.push({ ...(prompt ? { turn: { role: 'user', text: prompt, line: 1 } } : { start: true }), stamps: stampsIn(work), job: hasJobCall(work), ...(at ? { at } : {}) });
    const response = Array.isArray(request.response)
      ? request.response
          .filter((part): part is Record<string, unknown> => !!part && typeof part === 'object' && !Array.isArray(part))
          .filter((part) => !Object.hasOwn(part, 'kind') && typeof part.value === 'string')
          .map((part) => part.value as string)
          .join('')
          .trim()
      : '';
    if (response) rows.push({ turn: { role: 'assistant', text: response, line: 1 } });
  }
  return withoutCatchUps(rows);
}

// ---------- Devin CLI: sessions in SQLite ----------

type Sqlite = typeof import('node:sqlite');
let sqlite: Sqlite | null | undefined;

/** `node:sqlite` is built in from Node 22.13 (flagged before); without it Devin sessions are skipped. */
function loadSqlite(): Sqlite | null {
  if (sqlite !== undefined) return sqlite;
  const emit = process.emitWarning;
  process.emitWarning = () => {}; // "SQLite is an experimental feature" on Node 22-24 would end up in the agent's output
  try {
    sqlite = createRequire(import.meta.url)('node:sqlite') as Sqlite;
  } catch {
    sqlite = null;
  } finally {
    process.emitWarning = emit;
  }
  return sqlite;
}

/** A Devin chat_message: typed prompts are `user` with `is_user_input`; replies are `assistant` text. */
function devinTurn(raw: unknown): Turn | null {
  let m: { role?: unknown; content?: unknown; metadata?: { is_user_input?: unknown } };
  try {
    m = JSON.parse(String(raw)) as typeof m;
  } catch {
    return null;
  }
  const text = typeof m.content === 'string' ? m.content.trim() : '';
  if (!text) return null;
  if (m.role === 'user' && m.metadata?.is_user_input === true) return { role: 'user', text };
  return m.role === 'assistant' ? { role: 'assistant', text } : null;
}

/**
 * Devin CLI sessions (devin 3000.16.16): `sessions.main_chain_id` is the newest message of the active
 * branch, `message_nodes.parent_node_id` links back to the first. Devin keeps writing to the database
 * (WAL mode), so Friday reads a private copy of it and its -wal/-shm files, never the live file.
 */
export interface DevinSession {
  id: string;
  started: Date;
  mtime: Date;
  cwd?: string;
  turns: LineTurn[];
  /** A catch-up was left out of them. */
  left?: boolean;
}

export function devinSessions(db: string): DevinSession[] {
  const lib = loadSqlite();
  if (!lib || !fs.existsSync(db)) return [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-devin-'));
  try {
    for (const ext of ['', '-wal', '-shm']) {
      if (fs.existsSync(db + ext)) fs.copyFileSync(db + ext, path.join(tmp, `sessions.db${ext}`));
    }
    const conn = new lib.DatabaseSync(path.join(tmp, 'sessions.db'), { readOnly: true });
    try {
      const nodes = conn.prepare('SELECT node_id, parent_node_id, chat_message FROM message_nodes WHERE session_id = ?');
      const out: DevinSession[] = [];
      for (const s of conn.prepare('SELECT * FROM sessions').all()) {
        if (s.hidden) continue;
        const byId = new Map(nodes.all(s.id as string).map((r) => [r.node_id, r]));
        const rows: Array<Row<LineTurn>> = [];
        const seen = new Set<unknown>();
        for (let n = byId.get(s.main_chain_id as number); n && !seen.has(n.node_id); n = byId.get(n.parent_node_id as number)) {
          seen.add(n.node_id);
          const t = devinTurn(n.chat_message);
          const quoted = t ? stampsIn(t.text) : [];
          rows.unshift({ ...(t ? { turn: { ...t, line: Number(n.node_id) } } : {}), stamps: stampsIn(String(n.chat_message)).filter((x) => !quoted.includes(x)) });
        }
        const { turns, left } = withoutCatchUps(rows);
        const at = (v: unknown) => new Date(Number(v) * 1000);
        out.push({
          id: String(s.id),
          started: at(s.created_at ?? s.last_activity_at),
          mtime: at(s.last_activity_at ?? s.created_at),
          cwd: typeof s.working_directory === 'string' ? s.working_directory : undefined,
          turns,
          left,
        });
      }
      return out;
    } finally {
      conn.close();
    }
  } catch {
    return []; // schema changed or the copy was torn: recall just has no Devin results
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Turns as markdown in the friday-save-conversation format: `## User` / `## Assistant` sections, text
 * word for word. One reply is often split across lines (text, tool call, text), so consecutive
 * assistant parts are joined; separate user messages stay separate. Empty string for no turns.
 */
export function renderConversation(turns: Turn[]): string {
  const parts: string[] = [];
  let last: Turn['role'] | null = null;
  for (const turn of turns) {
    if (turn.role === 'assistant' && last === 'assistant') parts.push(`\n${turn.text}\n`);
    else parts.push(`${parts.length ? '\n' : ''}## ${turn.role === 'user' ? 'User' : 'Assistant'}\n\n${turn.text}\n`);
    last = turn.role;
  }
  return parts.join('');
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface SessionConversation {
  tool: string;
  files: string[];
  markdown: string;
  /** The first thing the user typed, for a title. */
  firstPrompt: string;
}

/**
 * One session's transcript as markdown in the friday-save-conversation format: every user and
 * assistant turn in order and word for word, consecutive assistant parts joined. `id` is the
 * session id the tool uses (harness `transcripts.session.match`, where `{id}` stands for it).
 */
export function conversationFor(ctx: Ctx, a: HarnessSpec, id: string): SessionConversation | null {
  const own = a.transcripts?.format === 'script';
  const match = a.transcripts?.session?.match ?? '';
  if ((!match && !own) || !id) return null;
  const re = new RegExp(match.replace('{id}', escapeRe(id)).replace('{id8}', escapeRe(id.slice(0, 8))));
  const sources = harnessSources(ctx, a)
    .filter((src) => (own ? src.file.endsWith(`#${id}`) : re.test(src.file)))
    .sort((x, y) => (x.file < y.file ? -1 : 1));
  const turns = sources.flatMap((src) => src.turns({ dedupe: false }));
  const markdown = renderConversation(turns);
  const firstPrompt = turns.find((t) => t.role === 'user')?.text ?? '';
  return markdown ? { tool: a.id, files: sources.map((src) => src.file), markdown, firstPrompt } : null;
}

/**
 * The calling session's own transcript. Finds it through the session id the tool puts in the
 * environment of commands it runs (harness `transcripts.session.env`), trying the tool Friday
 * detected first. Returns null when no tool's session can be found, so the agent writes the
 * conversation out instead.
 */
export function sessionConversation(ctx: Ctx, tool: string): SessionConversation | null {
  const harnesses = loadHarnesses(ctx).filter((a) => a.transcripts?.session?.env && ctx.env[a.transcripts.session.env]);
  harnesses.sort((a, b) => Number(b.id === tool) - Number(a.id === tool));
  for (const a of harnesses) {
    const found = conversationFor(ctx, a, ctx.env[a.transcripts!.session!.env!]!);
    if (found) return found;
  }
  return null;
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

/**
 * A thread the tool ran by itself (a reviewer, a spawned worker) says so in its first line, e.g. Codex
 * `{type:"session_meta", payload:{source:{subagent:…}}}`. Only the first 64 KB are read: that line
 * also carries the full base instructions.
 */
export function isSubagentThread(file: string): boolean {
  let head = '';
  try {
    const fd = fs.openSync(file, 'r');
    try {
      // Most first lines are short; only read further when the first line is longer than 4 KB.
      for (const size of [4 * 1024, 64 * 1024]) {
        const buf = Buffer.alloc(size);
        const read = fs.readSync(fd, buf, 0, size, 0);
        head = buf.toString('utf8', 0, read);
        if (head.includes('\n') || read < size) break;
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
  const nl = head.indexOf('\n');
  const first = nl >= 0 ? head.slice(0, nl) : head;
  try {
    const o = JSON.parse(first) as { type?: string; content?: unknown; payload?: { source?: unknown } };
    // Antigravity's starts with what another chat sent it, with that chat's id. A hook's text there has no sender.
    if (o.type === 'SYSTEM_MESSAGE' && typeof o.content === 'string' && /\[Message\] timestamp=\S+ sender=(?!system\b)\S+/.test(o.content)) return true;
    const source = o.payload?.source;
    return !!source && typeof source === 'object' && 'subagent' in source;
  } catch {
    return /"source":\{"subagent"/.test(first); // first line longer than 64 KB
  }
}

export interface TranscriptSource {
  tool: string;
  /** A file, or `<db>#<session id>` for a session inside a database. */
  file: string;
  mtime: Date;
  /** Its size on disk, tool output and all; for a session in a database, of its text. */
  bytes: number;
  /** One conversation, even when it spans several files (harness `transcripts.key`). */
  key: string;
  started: Date;
  /** The working directory the session ran in, when the transcript records one. */
  cwd: () => string | undefined;
  turns: (opts?: { dedupe?: boolean }) => LineTurn[];
  /** After `turns` gave nothing: it couldn't be read this time, rather than being empty. */
  unread?: () => boolean;
  /** A catch-up with Friday was left out of `turns`. */
  caughtUp?: () => boolean;
}

/** The first `cwd` (Claude Code, Codex) or `working_directory` recorded near the top of a transcript; Copilot's workspace.yaml. */
export function transcriptCwd(file: string): string | undefined {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(64 * 1024);
    let n: number;
    try {
      n = fs.readSync(fd, buf, 0, buf.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    const text = buf.toString('utf8', 0, n);
    const m = /"(?:cwd|working_directory|workingDirectory)"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(text);
    if (m) return JSON.parse(`"${m[1]}"`) as string;
    // Antigravity has it only on the commands it ran, and in its shorter file as JSON inside the JSON.
    const ran = /"Cwd"\s*:\s*("(?:[^"\\]|\\.)+")/.exec(text);
    if (ran) {
      const dir = JSON.parse(ran[1]!) as string;
      return dir.startsWith('"') ? (JSON.parse(dir) as string) : dir;
    }
    // Gemini CLI keeps it once per project, beside the folder of its chats.
    const root = readText(path.join(path.dirname(path.dirname(file)), '.project_root'));
    if (root?.trim()) return root.trim();
    // Copilot keeps the session's folder beside its events, in workspace.yaml.
    const ws = /^cwd:\s*['"]?(.+?)['"]?\s*$/m.exec(fs.readFileSync(path.join(path.dirname(file), 'workspace.yaml'), 'utf8'));
    return ws?.[1];
  } catch {
    return undefined;
  }
}

/** What a harness's own script listed, for as long as one command needs it: several parts of it ask. */
const listedChats = new Map<string, { at: number; found: TranscriptSource[] }>();

/** The chats a harness's own script lists. One that fails gives none this time; `friday doctor` says why. */
function scriptSources(ctx: Ctx, a: HarnessSpec): TranscriptSource[] {
  const key = a.file ?? a.id;
  const known = listedChats.get(key);
  if (known && performance.now() - known.at < 2000) return known.found;
  let found: TranscriptSource[] = [];
  try {
    found = scriptChats(ctx, a).map((c) => {
      let got: Read | undefined;
      // A script gives the messages only, so the words of the request and the chat that asked have to do.
      const read = () => {
        try {
          return (got ??= withoutCatchUps(scriptMessages(ctx, a, c.id).map((m, i) => ({ turn: { ...m, line: i + 1 } })), askedIn(ctx, `${a.id}:${c.id}`))).turns;
        } catch {
          return [];
        }
      };
      return {
        unread: () => got === undefined,
        caughtUp: () => (read(), !!got?.left),
        tool: a.id,
        file: `${a.file}#${c.id}`,
        key: c.id.replace(/[^\w.-]/g, '_'),
        mtime: c.updated,
        bytes: 0,
        started: c.started,
        cwd: () => c.folder,
        turns: (o: { dedupe?: boolean } = {}) => (o.dedupe === false ? read() : dedupe(read())),
      };
    });
  } catch {
    /* said by doctor and `friday harness check` */
  }
  listedChats.set(key, { at: performance.now(), found });
  return found;
}

/** One harness's transcripts, subagent threads left out. */
export function harnessSources(ctx: Ctx, a: HarnessSpec): TranscriptSource[] {
  const t = a.transcripts;
  if (!t) return [];
  if (t.format === 'script') return scriptSources(ctx, a);
  const out: TranscriptSource[] = [];
  for (const input of [t, ...(t.sources ?? [])]) {
    const exclude = input.exclude ? new RegExp(input.exclude) : null;
    const include = input.include ? new RegExp(input.include) : null;
    const keyRe = input.key ? new RegExp(input.key) : null;
    const root = resolvePath(input.dir, ctx);
    const idOf = (file: string) => keyRe?.exec(file)?.[1] ?? path.basename(file).replace(/\.[^.]+$/, '');
    const keyOf = (file: string) => {
      const key = idOf(file);
      if (!input.keyNamespace) return key;
      const relative = path.relative(root, file).split(path.sep).join('/');
      const digest = createHash('sha256').update(`${input.keyNamespace}\0${relative}`).digest('hex').slice(0, 8);
      return `${digest}:${input.keyNamespace}:${key}`;
    };
    const whole = (f: string) => (input.uncut && exists(path.join(path.dirname(f), input.uncut)) ? path.join(path.dirname(f), input.uncut) : f);
    const files = walkFiles(root, new RegExp(input.match)).filter((f) => include?.test(f) !== false && !exclude?.test(f)).map(whole);
    if (input.format === 'devin-sqlite') {
      out.push(...files.flatMap((db) =>
        devinSessions(db).map((s) => ({
          tool: a.id,
          file: `${db}#${s.id}`,
          key: keyOf(`${db}#${s.id}`),
          mtime: s.mtime,
          bytes: s.turns.reduce((n, t) => n + t.text.length, 0),
          started: s.started,
          cwd: () => s.cwd,
          caughtUp: () => !!s.left,
          turns: (o: { dedupe?: boolean } = {}) => (o.dedupe === false ? s.turns : dedupe(s.turns)),
        })),
      ));
      continue;
    }
    for (const file of files) {
      if (input.format !== 'vscode-chat' && isSubagentThread(file)) continue;
      try {
        const st = fs.statSync(file);
        const read = () => (input.format === 'vscode-chat' ? readSnapshot(file) : readLines(file, askedIn(ctx, `${a.id}:${idOf(file)}`)));
        out.push({
          tool: a.id,
          file,
          key: keyOf(file),
          mtime: st.mtime,
          bytes: st.size,
          started: st.birthtimeMs > 0 && st.birthtimeMs <= st.mtimeMs ? st.birthtime : st.mtime,
          cwd: () => (t.folder === 'hook' ? readJson<Record<string, string>>(foldersFile(ctx), {})[`${a.id}:${idOf(file)}`] : undefined) ?? transcriptCwd(file),
          caughtUp: () => read().left,
          turns: (o: { dedupe?: boolean } = {}) => (o.dedupe === false ? read().turns : dedupe(read().turns)),
        });
      } catch {
        /* vanished */
      }
    }
  }
  return out;
}

/** Every harness's transcripts the user lets Friday read (`chats.since`), newest first; subagent threads are left out before the cap applies. */
export function transcriptSources(ctx: Ctx, max = Infinity, tool?: string): TranscriptSource[] {
  const since = chatsSince(ctx)?.getTime() ?? 0;
  return loadHarnesses(ctx)
    .filter((a) => !tool || a.id === tool)
    .flatMap((a) => harnessSources(ctx, a))
    .filter((s) => s.mtime.getTime() >= since)
    .sort((x, y) => y.mtime.getTime() - x.mtime.getTime())
    .slice(0, max);
}

/** A window of the text around the first word that matches a query term (by stem or prefix). */
export function snippetAround(text: string, qTerms: string[], width = 220): string {
  const flat = text.replace(/\s+/g, ' ');
  let at = 0;
  for (const m of flat.matchAll(/[\p{L}\p{N}]+/gu)) {
    const st = stem(m[0].toLowerCase());
    if (qTerms.some((q) => st === q || (q.length >= 3 && st.startsWith(q)))) {
      at = m.index;
      break;
    }
  }
  const start = Math.max(0, at - 60);
  const s = flat.slice(start, start + width);
  return `${start > 0 ? '…' : ''}${s}${start + width < flat.length ? '…' : ''}`;
}

/**
 * True for a session the background job ran (from its empty `friday-job-*` folder). Codex and Claude
 * Code don't save those; Copilot and Devin do, and they must never feed back into memory.
 */
export function isJobRun(cwd: string | undefined): boolean {
  return !!cwd && /(^|[\\/])friday-job-[^\\/]*[\\/]?$/.test(cwd);
}

/** BM25-ranked search over the user and assistant turns of every harness's local transcripts (the newest 300). */
export function searchTranscripts(ctx: Ctx, query: string | string[], limit = 10): TranscriptHit[] {
  const docs: Array<{ text: string; weight: number; tool: string; file: string; line: number; role: Turn['role']; mtime: Date }> = [];
  for (const { tool, file, mtime, turns, cwd } of transcriptSources(ctx, 300)) {
    if (isJobRun(cwd())) continue;
    const weight = recencyWeight((ctx.now().getTime() - mtime.getTime()) / 86_400_000);
    for (const t of turns()) docs.push({ text: t.text, weight, tool, file, line: t.line, role: t.role, mtime });
  }
  const qTerms = queryTerms(query);
  // Newer sessions win ties: sources are newest first and the ranking sort is stable.
  return rank(docs, query, { limit }).map(({ doc: d, score, matched, total }) => ({
    tool: d.tool,
    file: d.file,
    line: d.line,
    role: d.role,
    snippet: snippetAround(d.text, qTerms),
    mtime: d.mtime,
    score,
    matched,
    total,
  }));
}
