import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError, pretty } from './context.js';
import type { Config } from './config.js';
import { appendText, findBin, readText, removePath, writeText } from './fsx.js';
import { dayKey, journalDir, teach, timeKey } from './memory.js';
import { projectName } from './source.js';
import { transcriptSources, type TranscriptSource } from './transcripts.js';
import { loadAdapters } from './adapters/registry.js';
import type { AdapterSpec } from './adapters/types.js';
import { gitCommit } from './git.js';

/**
 * The background job. Each run distills a few finished sessions, newest first, into memory:
 * - notes (decisions, facts, fixes) go to the journal, dated the day of the session;
 * - open work goes to inbox/agent.md, which the start hook shows in that project's next session;
 * - facts about the user and stated preferences are proposed in inbox/user.md, and reach USER.md
 *   or RULES.md only through `friday review` (curated files keep one writer, the user).
 *
 * The model is one of the user's own tools run headless (adapter `headless`), so no API key or new
 * vendor is involved. Those runs are marked FRIDAY_INTERNAL so Friday's hooks ignore them, and are
 * not saved as sessions, so they never feed back into recall.
 */

const DAY = 86_400_000;

function cacheFile(ctx: Ctx, name: string): string {
  const root = path.join(ctx.fridayHome, '.cache');
  if (readText(path.join(root, '.gitignore')) === null) writeText(ctx, path.join(root, '.gitignore'), '*\n');
  return path.join(root, name);
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readText(file) ?? '') as T;
  } catch {
    return fallback;
  }
}

// ---------- which tool distills ----------

/** The tool the job runs headless: `job.tool`, else the first installed tool that can. */
export function jobTool(ctx: Ctx, cfg: Config): AdapterSpec | undefined {
  const all = loadAdapters(ctx);
  if (cfg.job.tool) return all.find((a) => a.id === cfg.job.tool && a.headless);
  return all.find((a) => cfg.harnesses.includes(a.id) && a.headless);
}

export type Runner = (ctx: Ctx, adapter: AdapterSpec, prompt: string) => string;

/** Run the tool headless with the prompt on stdin, from an empty folder so no repo instructions load. */
export const runHeadless: Runner = (ctx, adapter, prompt) => {
  const spec = adapter.headless!;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-job-'));
  const out = path.join(work, 'answer.txt');
  try {
    const argv = spec.argv.map((a) => a.replace('{out}', out));
    const bin = path.isAbsolute(argv[0]!) ? argv[0]! : findBin(argv[0]!, ctx);
    if (!bin) throw new FridayError(`${argv[0]} isn't on PATH for the background job.`);
    const viaShell = /\.(cmd|bat)$/i.test(bin);
    const r = spawnSync(bin, argv.slice(1), {
      cwd: work,
      input: prompt,
      encoding: 'utf8',
      timeout: 10 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
      shell: viaShell,
      env: { ...ctx.env, FRIDAY_INTERNAL: '1' },
    });
    if (r.status !== 0) throw new FridayError(`${adapter.name} exited ${r.status ?? r.signal}: ${`${r.stderr ?? ''}${r.error?.message ?? ''}`.trim().split('\n').slice(-3).join(' ')}`);
    return spec.argv.some((a) => a.includes('{out}')) ? (readText(out) ?? '') : (r.stdout ?? '');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};

// ---------- what to distill ----------

interface Done {
  [file: string]: number;
}

/** Sessions of installed tools, finished (idle long enough), inside the window, not distilled since they last changed. Newest first. */
export function pendingSessions(ctx: Ctx, cfg: Config): TranscriptSource[] {
  const done = readJson<Done>(cacheFile(ctx, 'distilled.json'), {});
  const since = cfg.job.since ? Date.parse(cfg.job.since) : 0;
  const idle = ctx.now().getTime() - cfg.job.idleMinutes * 60_000;
  return transcriptSources(ctx, 100_000).filter(
    (s) => cfg.harnesses.includes(s.tool) && s.mtime.getTime() >= since && s.mtime.getTime() <= idle && done[s.file] !== s.mtime.getTime(),
  );
}

// ---------- the prompt ----------

function conversationText(s: TranscriptSource, maxChars: number): string {
  const text = s
    .turns({ dedupe: false })
    .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text.trim()}`)
    .join('\n\n');
  if (text.length <= maxChars) return text;
  // Keep the start (what was asked) and the larger end (where it landed).
  const head = Math.floor(maxChars * 0.2);
  return `${text.slice(0, head)}\n\n[… ${text.length - maxChars} characters left out …]\n\n${text.slice(text.length - (maxChars - head))}`;
}

function sessionProject(ctx: Ctx, s: TranscriptSource): string | undefined {
  // Claude Code keeps the session's working folder on every line; Codex in session_meta. Read the first lines.
  try {
    const fd = fs.openSync(s.file.split('#')[0]!, 'r');
    const buf = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const m = /"(?:cwd|working_directory)"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(buf.toString('utf8', 0, n));
    if (m) return projectName(JSON.parse(`"${m[1]}"`) as string, ctx.home) ?? path.basename(JSON.parse(`"${m[1]}"`) as string);
  } catch {
    /* unreadable: no project */
  }
  return undefined;
}

function knownFor(ctx: Ctx, project: string | undefined): { notes: string[]; open: string[] } {
  const tag = project ? ` · ${project}]` : null;
  const notes: string[] = [];
  const files = fs.existsSync(journalDir(ctx)) ? fs.readdirSync(journalDir(ctx)).sort().reverse() : [];
  for (const f of files) {
    for (const l of (readText(path.join(journalDir(ctx), f)) ?? '').split('\n').reverse()) {
      if (l.startsWith('- ') && (!tag || l.includes(tag)) && !/\] (session|imported) /.test(l)) notes.push(l.slice(2));
      if (notes.length >= 40) break;
    }
    if (notes.length >= 40) break;
  }
  const open = openItems(ctx, project).map((i) => i.text);
  return { notes, open };
}

export function distillPrompt(tool: string, project: string | undefined, date: string, known: { notes: string[]; open: string[] }, conversation: string): string {
  return `Below is a conversation between a software engineer and an AI coding tool (${tool}${project ? `, project ${project}` : ''}, ${date}). Pick out what is worth remembering in later sessions, in any tool.

Answer with JSON only, no prose and no code fence:
{"notes": [], "open": [], "closed": [], "user": [], "rules": []}

- notes: decisions, facts about systems, fixes and their causes, things learned. One specific line each (names, numbers, paths). At most 6.
- open: work left unfinished or promised for later, as a short task. At most 3.
- closed: tasks from "Open tasks" below that this conversation finished, copied exactly.
- user: lasting facts about the engineer (role, team, stack, what they own), only when they said so. At most 2.
- rules: preferences the engineer stated for how AI tools should work ("always…", "never…", "I prefer…"). At most 2.

Leave a list empty when nothing qualifies. Skip small talk, routine steps, anything already listed under "Known", and anything secret (tokens, passwords, keys, personal data).

Known:
${known.notes.map((n) => `- ${n}`).join('\n') || '(nothing yet)'}

Open tasks:
${known.open.map((n) => `- ${n}`).join('\n') || '(none)'}

Conversation:
${conversation}
`;
}

export interface Distilled {
  notes: string[];
  open: string[];
  closed: string[];
  user: string[];
  rules: string[];
}

export function parseDistilled(answer: string): Distilled {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start === -1 || end <= start) throw new FridayError('The model did not answer with JSON.');
  const raw = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>;
  const list = (k: string, max: number) =>
    (Array.isArray(raw[k]) ? (raw[k] as unknown[]) : [])
      .filter((x): x is string => typeof x === 'string')
      .map((x) => x.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, max);
  return { notes: list('notes', 6), open: list('open', 3), closed: list('closed', 10), user: list('user', 2), rules: list('rules', 2) };
}

// ---------- inboxes ----------

const inboxPath = (ctx: Ctx, who: 'agent' | 'user') => path.join(ctx.fridayHome, 'inbox', `${who}.md`);

export interface OpenItem {
  line: number;
  text: string;
  project?: string;
}

const OPEN_RE = /^- \[ \] (\d{4}-\d{2}-\d{2}) (?:\[([^\]]+)\] )?(.+?)(?: \(([\w-]+)\))?$/;

/** Unchecked tasks in inbox/agent.md, for one project (or all when none given). */
export function openItems(ctx: Ctx, project?: string): OpenItem[] {
  const out: OpenItem[] = [];
  (readText(inboxPath(ctx, 'agent')) ?? '').split('\n').forEach((l, i) => {
    const m = OPEN_RE.exec(l);
    if (m && (!project || m[2] === project)) out.push({ line: i + 1, text: m[3]!, project: m[2] });
  });
  return out;
}

function writeInbox(ctx: Ctx, who: 'agent' | 'user', title: string, mutate: (lines: string[]) => void): void {
  const file = inboxPath(ctx, who);
  const lines = (readText(file) ?? `# ${title}\n`).split('\n');
  mutate(lines);
  writeText(ctx, file, lines.join('\n').replace(/\n*$/, '\n'));
}

export interface Proposal {
  line: number;
  kind: 'user' | 'rules';
  text: string;
  from: string;
}

const PROPOSAL_RE = /^- \[ \] (user|rule): (.+) \(from ([^)]+)\)$/;

/** Proposed edits to USER.md and RULES.md waiting in inbox/user.md. */
export function proposals(ctx: Ctx): Proposal[] {
  const out: Proposal[] = [];
  (readText(inboxPath(ctx, 'user')) ?? '').split('\n').forEach((l, i) => {
    const m = PROPOSAL_RE.exec(l);
    if (m) out.push({ line: i + 1, kind: m[1] === 'rule' ? 'rules' : 'user', text: m[2]!, from: m[3]! });
  });
  return out;
}

/** Accept (teach) or reject proposals by their 1-based number in `proposals()`. */
export function review(ctx: Ctx, cfg: Config, accept: number[], reject: number[]): { accepted: string[]; rejected: string[] } {
  const all = proposals(ctx);
  const pick = (ns: number[]) => ns.map((n) => all[n - 1]).filter((p): p is Proposal => !!p);
  const acc = pick(accept);
  const rej = pick(reject);
  for (const p of acc) teach(ctx, cfg, p.text, { as: p.kind, from: 'friday', force: true });
  const drop = new Set([...acc, ...rej].map((p) => p.line));
  writeInbox(ctx, 'user', 'Inbox for you', (lines) => {
    for (let i = lines.length - 1; i >= 0; i--) if (drop.has(i + 1)) lines.splice(i, 1);
  });
  return { accepted: acc.map((p) => p.text), rejected: rej.map((p) => p.text) };
}

// ---------- applying a distillation ----------

function journalAt(ctx: Ctx, when: Date, entry: string): void {
  const file = path.join(journalDir(ctx), `${dayKey(when)}.md`);
  const header = readText(file) === null ? `# ${dayKey(when)}\n\n` : '';
  appendText(ctx, file, `${header}- ${timeKey(when)} ${entry}\n`);
}

export function applyDistilled(ctx: Ctx, d: Distilled, s: TranscriptSource, project: string | undefined): void {
  const when = s.mtime;
  const src = `[${s.tool}${project ? ` · ${project}` : ''}]`;
  for (const n of d.notes) journalAt(ctx, when, `${src} ${n} #distilled`);
  if (d.open.length || d.closed.length) {
    writeInbox(ctx, 'agent', 'Inbox for the agent', (lines) => {
      for (const c of d.closed) {
        const i = lines.findIndex((l) => OPEN_RE.exec(l)?.[3] === c && (!project || OPEN_RE.exec(l)?.[2] === project));
        if (i !== -1) lines[i] = lines[i]!.replace('- [ ]', '- [x]');
      }
      for (const o of d.open) {
        if (lines.some((l) => OPEN_RE.exec(l)?.[3] === o)) continue;
        lines.push(`- [ ] ${dayKey(when)} ${project ? `[${project}] ` : ''}${o} (${s.tool})`);
      }
    });
  }
  if (d.user.length || d.rules.length) {
    writeInbox(ctx, 'user', 'Inbox for you', (lines) => {
      const from = `${s.tool}, ${dayKey(when)}`;
      for (const u of d.user) if (!lines.some((l) => l.includes(`user: ${u} (`))) lines.push(`- [ ] user: ${u} (from ${from})`);
      for (const r of d.rules) if (!lines.some((l) => l.includes(`rule: ${r} (`))) lines.push(`- [ ] rule: ${r} (from ${from})`);
    });
  }
}

// ---------- one run ----------

export interface JobState {
  lastRun?: string;
  lastError?: string;
  distilled: number;
  pending: number;
  tool?: string;
}

export function jobState(ctx: Ctx): JobState {
  return readJson<JobState>(cacheFile(ctx, 'job.json'), { distilled: 0, pending: 0 });
}

/** True when this process holds the run lock (a stale lock, older than two hours, is taken over). */
function lock(ctx: Ctx): boolean {
  const file = cacheFile(ctx, 'job.lock');
  try {
    fs.closeSync(fs.openSync(file, 'wx'));
    return true;
  } catch {
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > 2 * 3600_000) {
        fs.utimesSync(file, new Date(), new Date());
        return true;
      }
    } catch {
      /* raced with another run */
    }
    return false;
  }
}

export function runJob(ctx: Ctx, cfg: Config, opts: { runner?: Runner; limit?: number } = {}): JobState {
  const state = jobState(ctx);
  if (!lock(ctx)) return state;
  try {
    const adapter = jobTool(ctx, cfg);
    const pending = pendingSessions(ctx, cfg);
    state.tool = adapter?.id;
    state.lastRun = ctx.now().toISOString();
    state.pending = pending.length;
    if (!adapter) {
      state.lastError = 'No installed tool can run headless (Claude Code or Codex). Set job.tool in friday.json.';
      return state;
    }
    const done = readJson<Done>(cacheFile(ctx, 'distilled.json'), {});
    // Schedulers start jobs with a bare PATH; use the one captured when the job was installed.
    const rctx: Ctx = cfg.job.path ? { ...ctx, env: { ...ctx.env, PATH: cfg.job.path } } : ctx;
    let count = 0;
    for (const s of pending.slice(0, opts.limit ?? cfg.job.perRun)) {
      const project = sessionProject(ctx, s);
      const conversation = conversationText(s, cfg.job.maxChars);
      if (conversation.trim()) {
        const answer = (opts.runner ?? runHeadless)(rctx, adapter, distillPrompt(s.tool, project, dayKey(s.mtime), knownFor(ctx, project), conversation));
        applyDistilled(ctx, parseDistilled(answer), s, project);
      }
      done[s.file] = s.mtime.getTime();
      writeText(ctx, cacheFile(ctx, 'distilled.json'), `${JSON.stringify(done)}\n`);
      count++;
    }
    state.distilled += count;
    state.pending = pending.length - count;
    delete state.lastError;
    if (count && cfg.git) gitCommit(ctx, `friday: distill ${count} session(s)`);
    return state;
  } catch (e) {
    state.lastError = (e as Error).message;
    return state;
  } finally {
    writeText(ctx, cacheFile(ctx, 'job.json'), `${JSON.stringify(state, null, 2)}\n`);
    removePath(ctx, cacheFile(ctx, 'job.lock'));
  }
}

export function describeJob(ctx: Ctx, cfg: Config): string[] {
  const s = jobState(ctx);
  const tool = jobTool(ctx, cfg);
  return [
    `Background job: ${cfg.job.enabled ? `every ${cfg.job.every} min` : 'off'}, distilling with ${tool?.name ?? '(no tool that can run headless)'}`,
    `  last run   ${s.lastRun ?? 'never'}${s.lastError ? `  ! ${s.lastError}` : ''}`,
    `  distilled  ${s.distilled} session(s); ${s.pending} waiting${cfg.job.since ? ` (since ${cfg.job.since.slice(0, 10)})` : ''}`,
    `  review     ${proposals(ctx).length} proposal(s) in ${pretty(inboxPath(ctx, 'user'), ctx)}: \`friday review\``,
  ];
}

/** Sessions from the last `days` days are distilled from now on (0: only sessions from now). */
export function backfillFrom(ctx: Ctx, days: number): string {
  return new Date(ctx.now().getTime() - days * DAY).toISOString();
}
