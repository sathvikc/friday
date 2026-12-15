/**
 * Facts about a project, learned from its sessions, that reach a session's start only once they hold up.
 *
 * Two kinds, in `facts/<project>.md`:
 * - Learned: what the background job distilled. A note starts pending; each later batch of sessions
 *   that shows it again confirms it; at `facts.confirmAfter` sessions it is used at session start.
 *   A batch that shows it no longer holds drops it. Dropped facts are kept, marked, so they aren't
 *   learned again from an old session.
 * - Counted: commands run in several sessions of the project, and commands that failed in several,
 *   found without a model by reading the sessions' tool calls (`scanRepeats`). Counting is the
 *   confirmation, so these are used as soon as they're found. Repeated queries to a system become
 *   tool ideas instead (`inbox/tools.md`).
 *
 * The journal keeps every distilled note as the record; `recall` still finds them all.
 */
import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, FridayError } from './context.js';
import type { Config } from './config.js';
import { readText, writeText } from './fsx.js';
import { dayKey } from './memory.js';
import { projectName } from './source.js';
import { isJobRun, transcriptSources } from './transcripts.js';
import { scrubSecrets } from './scrub.js';
import { wantTool } from './toolqueue.js';

export interface Fact {
  text: string;
  state: 'pending' | 'confirmed' | 'dropped';
  /** Sessions (batches) that showed it. */
  seen: number;
  last: string;
}

export interface ProjectFacts {
  learned: Fact[];
  counted: string[];
}

const NONE = '_none';
const slug = (project: string | undefined) => (project ? project.replace(/[^\w.-]+/g, '-').slice(0, 80) : NONE);
export const factsDir = (ctx: Ctx) => path.join(ctx.fridayHome, 'facts');
const factsFile = (ctx: Ctx, project: string | undefined) => path.join(factsDir(ctx), `${slug(project)}.md`);

const LEARNED_RE = /^- \[( |x|-)\] (.+) \((?:(\d+) sessions?, last|dropped) (\d{4}-\d{2}-\d{2})\)$/;
const squash = (s: string) => s.toLowerCase().replace(/[`"'.]/g, '').replace(/\s+/g, ' ').trim();

export function readFacts(ctx: Ctx, project: string | undefined): ProjectFacts {
  const out: ProjectFacts = { learned: [], counted: [] };
  let section = '';
  for (const l of (readText(factsFile(ctx, project)) ?? '').split('\n')) {
    if (l.startsWith('## ')) section = l.slice(3).toLowerCase();
    else if (section.startsWith('learned')) {
      const m = LEARNED_RE.exec(l);
      if (m) out.learned.push({ text: m[2]!, state: m[1] === 'x' ? 'confirmed' : m[1] === '-' ? 'dropped' : 'pending', seen: Number(m[3] ?? 0), last: m[4]! });
    } else if (section.startsWith('counted') && l.startsWith('- ')) out.counted.push(l.slice(2));
  }
  return out;
}

function writeFacts(ctx: Ctx, project: string | undefined, f: ProjectFacts, confirmAfter: number): void {
  const mark = (x: Fact) => (x.state === 'confirmed' ? 'x' : x.state === 'dropped' ? '-' : ' ');
  const tail = (x: Fact) => (x.state === 'dropped' ? `(dropped ${x.last})` : `(${x.seen} session${x.seen === 1 ? '' : 's'}, last ${x.last})`);
  const body = [
    `# Facts: ${project ?? '(no project)'}`,
    '',
    `Learned from your sessions. A learned fact is used at session start once ${confirmAfter} sessions show it ([x]); a session that shows it no longer holds drops it ([-]). Counted facts come from commands run in several sessions. Edit or delete lines freely.`,
    '',
    '## Learned',
    ...f.learned.map((x) => `- [${mark(x)}] ${x.text} ${tail(x)}`),
    '',
    '## Counted',
    ...f.counted.map((c) => `- ${c}`),
    '',
  ];
  writeText(ctx, factsFile(ctx, project), body.join('\n'));
}

/** Pending and confirmed learned facts, numbered from 1, as the distill prompt shows them. */
export function liveFacts(ctx: Ctx, project: string | undefined): Fact[] {
  return readFacts(ctx, project).learned.filter((x) => x.state !== 'dropped');
}

/**
 * Apply one batch: new notes become pending facts (or confirm one with the same text), `confirms`
 * and `contradicts` are 1-based numbers into `liveFacts` as the prompt showed them.
 */
export function learnFacts(ctx: Ctx, confirmAfter: number, project: string | undefined, batch: { notes: string[]; confirms: number[]; contradicts: number[]; day: string }): { added: number; confirmed: number; dropped: number } {
  const f = readFacts(ctx, project);
  const live = f.learned.filter((x) => x.state !== 'dropped');
  const touched = new Set<Fact>();
  let confirmed = 0;
  let dropped = 0;
  let added = 0;
  const bump = (x: Fact) => {
    if (touched.has(x) || x.state === 'dropped') return;
    touched.add(x);
    x.seen++;
    x.last = batch.day;
    if (x.state === 'pending' && x.seen >= confirmAfter) {
      x.state = 'confirmed';
      confirmed++;
    }
  };
  for (const n of batch.contradicts) {
    const x = live[n - 1];
    if (x && !touched.has(x)) {
      x.state = 'dropped';
      x.last = batch.day;
      touched.add(x);
      dropped++;
    }
  }
  for (const n of batch.confirms) {
    const x = live[n - 1];
    if (x) bump(x);
  }
  for (const text of batch.notes) {
    const same = f.learned.find((x) => squash(x.text) === squash(text));
    if (same) {
      bump(same); // a dropped fact seen again stays dropped: the old session can't outvote the newer one
      continue;
    }
    const x: Fact = { text: text.replace(/\s+/g, ' ').trim(), state: confirmAfter <= 1 ? 'confirmed' : 'pending', seen: 1, last: batch.day };
    f.learned.push(x);
    touched.add(x);
    added++;
  }
  if (added || confirmed || dropped || touched.size) writeFacts(ctx, project, f, confirmAfter);
  return { added, confirmed, dropped };
}

/** What a session in `project` starts with: confirmed learned facts and counted ones. */
export function factsForSession(ctx: Ctx, project: string): string[] {
  const f = readFacts(ctx, project);
  return [...f.learned.filter((x) => x.state === 'confirmed').map((x) => `- ${x.text}`), ...f.counted.map((c) => `- ${c}`)];
}

export function listFacts(ctx: Ctx): Array<{ project: string; facts: ProjectFacts }> {
  const dir = factsDir(ctx);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const project = f.slice(0, -3);
      return { project: project === NONE ? '(no project)' : project, facts: readFacts(ctx, project === NONE ? undefined : project) };
    });
}

// ---------- counting repeats, no model ----------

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
/** Queries to a system: repeated, they're a tool to write, not a fact. */
const QUERY = /^(curl|wget|http|https|xh|gh api|az|aws|gcloud|kubectl|oc|argocd|jira|glab api)\b/;

/** One comparable line per command: no `cd x &&`, no env prefixes, ids and numbers as placeholders. */
export function normalizeCommand(cmd: string): string | undefined {
  let c = cmd.split('\n')[0]!.trim();
  c = c.replace(/^(?:cd\s+\S+\s*(?:&&|;)\s*)+/, '');
  c = c.replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/, '');
  c = c.replace(/(?:\s+(?:2>&1|\|\s*(?:head|tail|grep|less|cat)\b.*))+$/, '');
  c = c.replace(/\s+/g, ' ').trim();
  if (!c) return undefined;
  const first = c.split(' ')[0]!;
  if (LOOKING.test(first)) return undefined;
  if (first === 'git' && !/^git (bisect|lfs)/.test(c)) return undefined; // git is always repeated; it says nothing about this repo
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
  [file: string]: { mtime: number; project?: string; day: string; ok: string[]; failed: string[] };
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
    if (!e || e.mtime !== mtime) {
      const cwd = s.cwd();
      if (isJobRun(cwd)) continue;
      const ok = new Set<string>();
      const failed = new Set<string>();
      for (const c of toolCalls(s.file)) {
        const n = normalizeCommand(c.command);
        if (n) (c.failed ? failed : ok).add(n);
      }
      e = { mtime, project: cwd ? (projectName(cwd, ctx.home) ?? path.basename(cwd)) : undefined, day: dayKey(s.mtime), ok: [...ok], failed: [...failed] };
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
