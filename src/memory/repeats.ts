/**
 * Commands that come back: run in several chats of a project, or failing in several. Found by counting the commands
 * in the harnesses' own copies of the chats, without a model, so they are used as soon as they're found. Repeated
 * questions to a system become ideas for a tool instead (`inbox/tools.md`).
 */

import path from 'node:path';
import { type Ctx, FridayError } from '../lib/context.js';
import { isJobCommand } from '../background/catchup.js';
import type { Config } from '../home/config.js';
import { readText, writeText } from '../lib/fsx.js';
import { dayKey } from './memory.js';
import { projectInfo } from '../harnesses/source.js';
import { isJobRun, transcriptSources } from './transcripts.js';
import { scrubSecrets } from '../lib/scrub.js';
import { wantTool } from '../tools/toolqueue.js';
import { adoptLegacyFacts, listFacts, PROJECT_KEYS, readFacts, slug, writeFacts } from './facts.js';

export interface ToolCall {
  command: string;
  failed: boolean;
}

const SHELL_NAME = /^(bash|shell|sh|zsh|powershell|pwsh|exec|exec_command|local_shell|run_in_terminal|run_shell_command|container\.exec)$/i;

function argsOf(v: unknown): Record<string, unknown> | undefined {
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v) as unknown;
      return p && typeof p === 'object' ? (p as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  }
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
}

function commandOf(args: Record<string, unknown> | undefined): string | undefined {
  if (!args) return undefined;
  const c = args.command ?? args.cmd;
  if (typeof c === 'string') return c;
  // Codex's ["bash", "-lc", "npm test"]
  if (Array.isArray(c) && c.every((x) => typeof x === 'string')) return c.length >= 3 && /^-\w*c$/.test(c[1] as string) ? (c[c.length - 1] as string) : c.join(' ');
  return undefined;
}

function failedOf(node: Record<string, unknown>): boolean | undefined {
  if (node.is_error === true || node.success === false) return true;
  for (const v of [node, argsOf(node.output), argsOf(node.result)]) {
    if (!v) continue;
    const meta = (v.metadata && typeof v.metadata === 'object' ? v.metadata : v) as Record<string, unknown>;
    const code = meta.exit_code ?? meta.exitCode;
    if (typeof code === 'number') return code !== 0;
  }
  for (const v of [node.output, node.content]) {
    const m = typeof v === 'string' ? /^Exit code: (\d+)/m.exec(v) : null;
    if (m) return m[1] !== '0';
  }
  if (node.is_error === false || node.success === true) return false;
  return undefined;
}

/**
 * Shell commands an agent ran in one transcript, and whether each failed. Shape-based, like
 * `turnFromLine`: Claude Code `tool_use`/`tool_result`, Codex `function_call`/`function_call_output`
 * (`shell`, `exec_command`), and any object with a shell-like tool name and a `command`.
 */
export function toolCalls(file: string): ToolCall[] {
  const text = readText(file);
  if (!text) return [];
  const calls = new Map<string, ToolCall>();
  const anon: ToolCall[] = [];
  const results = new Map<string, boolean>();
  const visit = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) {
      for (const n of node) visit(n, depth + 1);
      return;
    }
    const o = node as Record<string, unknown>;
    const name = o.name ?? o.toolName ?? o.tool_name;
    const id = (o.call_id ?? o.id ?? o.toolCallId) as string | undefined;
    if (typeof name === 'string' && SHELL_NAME.test(name)) {
      const cmd = commandOf(argsOf(o.input ?? o.arguments ?? o.args ?? o.action));
      if (cmd) {
        const call = { command: cmd, failed: false };
        if (typeof id === 'string') calls.set(id, call);
        else anon.push(call);
        return;
      }
    }
    if (o.type === 'local_shell_call') {
      const cmd = commandOf(argsOf(o.action));
      if (cmd) {
        const call = { command: cmd, failed: false };
        if (typeof id === 'string') calls.set(id, call);
        else anon.push(call);
        return;
      }
    }
    const ref = (o.tool_use_id ?? o.call_id ?? o.toolCallId) as string | undefined;
    if (typeof ref === 'string' && (o.type === 'tool_result' || o.type === 'function_call_output' || o.type === 'local_shell_call_output' || 'success' in o || 'is_error' in o)) {
      const f = failedOf(o);
      if (f !== undefined) results.set(ref, f);
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') visit(v, depth + 1);
  };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      visit(JSON.parse(line), 0);
    } catch {
      /* a partial last line */
    }
  }
  for (const [id, f] of results) {
    const c = calls.get(id);
    if (c) c.failed = f;
  }
  return [...calls.values(), ...anon];
}

/** Commands that only look around: they repeat in every session and teach nothing. */
const LOOKING = /^(ls|ll|cat|less|more|head|tail|pwd|cd|echo|printf|grep|rg|ag|find|fd|sed|awk|wc|which|type|true|false|sleep|tree|file|stat|date|env|printenv|export|set|source|clear|history|man|diff|sort|uniq|cut|tr|xargs|jq|code|open|nl|test|\[)$/;
/** Queries to a system (an address, or a command that reads one): repeated, they're a tool to write, not a fact. */
const QUERY = /https?:\/\/|^\S+(?: [\w-]+){0,2} (?:api|get|describe|query|search)\b/;

/** One comparable line per command: no `cd x &&`, no env prefixes, ids and numbers as placeholders. */
export function normalizeCommand(cmd: string): string | undefined {
  let c = cmd.split('\n')[0]!.trim();
  if (isJobCommand(c)) return undefined; // Friday's own work, in a catch-up
  c = c.replace(/^(?:cd\s+\S+\s*(?:&&|;)\s*)+/, '');
  c = c.replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/, '');
  c = c.replace(/(?:\s+(?:2>&1|\|\s*(?:head|tail|grep|less|cat)\b.*))+$/, '');
  c = c.replace(/\s+/g, ' ').trim();
  if (!c) return undefined;
  const first = c.split(' ')[0]!;
  if (LOOKING.test(first)) return undefined;
  if (first === 'git' && !/^git (bisect|lfs)/.test(c)) return undefined; // git is always repeated; it says nothing about this project
  c = c
    .replace(/(-H|--header|-u|--user|--cookie|-b)\s+("[^"]*"|'[^']*'|\S+)/g, '$1 <…>')
    .replace(/\b[0-9a-f]{7,40}\b/gi, '<id>')
    .replace(/\b\d{3,}\b/g, '<n>');
  if (scrubSecrets(c).count) return undefined;
  return c.length > 120 ? `${c.slice(0, 117)}…` : c;
}

export interface RepeatReport {
  projects: number;
  facts: number;
  tools: string[];
}

interface RepeatCache {
  [file: string]: { mtime: number; v?: number; project?: string; legacy?: string; day: string; ok: string[]; failed: string[] };
}

/**
 * Count commands across sessions, per project. A command run in `facts.repeatSessions` sessions
 * becomes a counted fact; one that failed in `facts.failSessions` does too; a query to a system run
 * that often becomes a tool idea. Rewrites each project's Counted section. Reads each transcript once
 * per change.
 */
export function scanRepeats(ctx: Ctx, cfg: Config): RepeatReport {
  const cacheP = path.join(ctx.fridayHome, '.cache', 'repeats.json');
  let cache: RepeatCache = {};
  try {
    cache = JSON.parse(readText(cacheP) ?? '{}') as RepeatCache;
  } catch {
    cache = {};
  }
  const next: RepeatCache = {};
  for (const s of transcriptSources(ctx, 1_000_000)) {
    if (!cfg.harnesses.includes(s.tool) || s.file.includes('#')) continue;
    const mtime = s.mtime.getTime();
    let e = cache[s.file];
    if (!e || e.mtime !== mtime || e.v !== PROJECT_KEYS) {
      const cwd = s.cwd();
      if (isJobRun(cwd)) continue;
      const ok = new Set<string>();
      const failed = new Set<string>();
      // A chat with nothing of the user's left in it was only a catch-up.
      for (const c of s.caughtUp?.() && !s.turns().length ? [] : toolCalls(s.file)) {
        const n = normalizeCommand(c.command);
        if (n) (c.failed ? failed : ok).add(n);
      }
      const info = cwd ? projectInfo(cwd, ctx.home) : undefined;
      e = { mtime, v: PROJECT_KEYS, project: info?.name ?? (cwd ? path.basename(cwd) : undefined), legacy: info?.legacy, day: dayKey(s.mtime), ok: [...ok], failed: [...failed] };
    }
    next[s.file] = e;
  }
  writeText(ctx, cacheP, `${JSON.stringify(next)}\n`);

  type Count = { sessions: number; last: string };
  const byProject = new Map<string, { ok: Map<string, Count>; failed: Map<string, Count> }>();
  const add = (m: Map<string, Count>, k: string, day: string) => {
    const c = m.get(k) ?? { sessions: 0, last: day };
    c.sessions++;
    if (day > c.last) c.last = day;
    m.set(k, c);
  };
  for (const e of Object.values(next)) {
    if (!e.project) continue;
    adoptLegacyFacts(ctx, e.project, e.legacy);
    const p = byProject.get(e.project) ?? { ok: new Map(), failed: new Map() };
    for (const c of e.ok) add(p.ok, c, e.day);
    for (const c of e.failed) add(p.failed, c, e.day);
    byProject.set(e.project, p);
  }
  const report: RepeatReport = { projects: 0, facts: 0, tools: [] };
  for (const [project, p] of byProject) {
    const top = (m: Map<string, Count>, min: number, n: number) =>
      [...m.entries()].filter(([, c]) => c.sessions >= min).sort((a, b) => b[1].sessions - a[1].sessions || a[0].localeCompare(b[0])).slice(0, n);
    const runs = top(p.ok, cfg.facts.repeatSessions, 20);
    const fails = top(p.failed, cfg.facts.failSessions, 3);
    const counted: string[] = [];
    for (const [cmd, c] of runs) {
      if (QUERY.test(cmd)) {
        const name = toolName(cmd);
        if (!name) continue;
        try {
          const r = wantTool(ctx, name, `In ${project}, agents ran \`${cmd}\` by hand in ${c.sessions} sessions (last ${c.last}). A tool could return only the fields that answer the question. Counted from session transcripts; sign-in details weren't recorded.`);
          if (r.added) report.tools.push(name);
        } catch (err) {
          if (!(err instanceof FridayError)) throw err;
        }
      } else if (counted.length < 5) counted.push(`Run in ${c.sessions} sessions here (last ${c.last}): \`${cmd}\``);
    }
    for (const [cmd, c] of fails) if (!QUERY.test(cmd)) counted.push(`Failed in ${c.sessions} sessions here (last ${c.last}): \`${cmd}\`. Check why before running it again.`);
    const f = readFacts(ctx, project);
    if (f.counted.join('\n') === counted.join('\n')) {
      if (counted.length) report.projects++;
      report.facts += counted.length;
      continue;
    }
    f.counted = counted;
    writeFacts(ctx, project, f, cfg.facts.confirmAfter);
    if (counted.length) report.projects++;
    report.facts += counted.length;
  }
  // A project with no counted sessions left (a tool dropped, transcripts deleted) loses its counted facts.
  const scanned = new Set([...byProject.keys()].map(slug));
  for (const { project, facts } of listFacts(ctx)) {
    const key = project === '(no project)' ? undefined : project;
    if (!facts.counted.length || scanned.has(slug(key))) continue;
    facts.counted = [];
    writeFacts(ctx, key, facts, cfg.facts.confirmAfter);
  }
  return report;
}

/** A kebab name for a tool idea from a query command: the host's first label, or the CLI and its subcommand. */
export function toolName(cmd: string): string | undefined {
  const url = /https?:\/\/([^/\s'"]+)(\/[^\s'"?]*)?/.exec(cmd);
  let parts: string[];
  if (url) {
    const host = url[1]!.replace(/:\d+$/, '').split('.').filter((x) => !/^(www|api)$/.test(x));
    const seg = (url[2] ?? '').split('/').filter((x) => x && !/^(api|v\d+|<id>|<n>)$/.test(x) && !x.includes('<'));
    parts = [host[0] ?? 'api', seg[0] ?? 'api'];
  } else {
    const words = cmd.split(' ').filter((w) => !w.startsWith('-') && !w.includes('<') && !w.includes('/'));
    parts = words.slice(0, 3);
  }
  const name = parts.join('-').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  return /^[a-z0-9][a-z0-9-]*$/.test(name) ? name : undefined;
}
