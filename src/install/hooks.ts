import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError, pretty, resolvePath } from '../lib/context.js';
import { isCatchUpRequest } from '../background/catchup.js';
import type { Config } from '../home/config.js';
import { selfArgv } from '../app/self.js';
import { appendText, cacheFile, ensureDir, exists, isDir, listDir, localCommand, readJson, readText, removePath, writeText } from '../lib/fsx.js';
import { parseCommand, parseFrontMatter } from '../lib/frontmatter.js';
import { dayKey, journalAppend, journalDir, notesForMessage, withoutAlso } from '../memory/memory.js';
import { detectSource, formatSource, projectInfo, projectNames, type ProjectInfo } from '../harnesses/source.js';
import { conversationFor, harnessSources, isJobRun, noteFolder, typedText } from '../memory/transcripts.js';
import { archiveSessions } from '../memory/archive.js';
import { modelInstructions } from './instructions.js';
import { adoptLegacyFacts, factsForSession } from '../memory/facts.js';
import { loadHarnesses } from '../harnesses/registry.js';
import { runScript } from '../harnesses/script.js';
import type { HarnessSpec, HookEvent, UserHookEvent } from '../harnesses/types.js';
import { gitCommit } from '../lib/git.js';
import { catchUpOffer } from '../background/handout.js';
import { openItems } from '../background/job.js';
import { digestForSession } from '../background/programs.js';
import { waitingForUser } from '../memory/ideas.js';
import { roundFromChat } from '../background/schedule.js';
import { readFacts } from '../memory/facts.js';
import { topicContext, topicIndex, topicsForProject, topicsForPrompt } from '../memory/scopes.js';

/**
 * Session hooks. Each harness runs `friday hook <event> --tool <id>` with the event as JSON on stdin:
 * - start: print notes from earlier sessions in this project, which the tool adds to the model's context.
 *   The global instructions can't do this: they are the same in every repository.
 * - prompt: bring in a topic the prompt names (memory/topics), once per session.
 * - end, compact: capture the session (`capture` in friday.json) before it is closed or compacted.
 *
 * A hook must never get in the way of a session: it prints nothing but the context, exits 0, and
 * logs its own failures to ~/.friday/.cache/hooks.log.
 */

export const HOOK_EVENTS: HookEvent[] = ['start', 'prompt', 'end', 'compact'];

/** Matches the commands Friday writes, so its handlers can be found among the user's own. */
const OURS = /\bhook (?:start|prompt|end|compact|run [\w-]+) --tool [\w-]+/;

export function isFridayHook(command: unknown): boolean {
  return typeof command === 'string' && OURS.test(command);
}

/** The argv a hook runs: absolute node and script, since tools may start hooks without the user's PATH. */
export function hookArgv(ctx: Ctx, event: HookEvent, tool: string, on?: string): string[] {
  const self = selfArgv(ctx);
  const argv = [...self, 'hook', event, '--tool', tool, ...(on ? ['--on', on] : [])];
  if (ctx.fridayHome !== path.join(ctx.home, '.friday')) argv.splice(self.length, 0, '--home', ctx.fridayHome);
  return argv;
}

// ---------- the user's own hooks ----------

/**
 * A hook the user wants in every harness: ~/.friday/hooks/<name>/HOOK.md, with the script beside it.
 *
 *   ---
 *   on: pre-tool              # start, prompt, pre-tool, post-tool, stop, end, compact
 *   match: Bash               # pre-tool and post-tool: regex on the tool's name for a tool call
 *   copilot.match: bash       # tool names differ, so a tool can have its own
 *   run: node ./check.mjs     # ./ is the hook's folder
 *   only: claude, codex       # optional: just these harnesses
 *   timeout: 30
 *   ---
 *
 * Each harness runs `friday hook run <name> --tool <id>`, and Friday runs the script with the tool's event
 * on stdin and passes back its output and exit code, so the same script serves every harness. FRIDAY_TOOL
 * says which tool called, because what a hook prints to block or add context differs per tool.
 */
export const USER_HOOK_EVENTS: UserHookEvent[] = ['start', 'prompt', 'pre-tool', 'post-tool', 'stop', 'end', 'compact'];
export const hooksDir = (ctx: Ctx) => path.join(ctx.fridayHome, 'hooks');
const HOOK_NAME_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;

export interface UserHook {
  name: string;
  dir: string;
  on: UserHookEvent;
  match?: string;
  matchFor: Record<string, string>;
  run: string[];
  only?: string[];
  timeout: number;
  enabled: boolean;
}

export function parseUserHook(name: string, dir: string, raw: string): UserHook {
  const { opts } = parseFrontMatter(raw);
  const on = opts.on as UserHookEvent;
  if (!USER_HOOK_EVENTS.includes(on)) throw new FridayError(`hook ${name}: \`on\` must be one of ${USER_HOOK_EVENTS.join(', ')}`);
  if (!opts.run) throw new FridayError(`hook ${name}: add \`run\`, the command to run`);
  const matchFor: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts)) {
    const m = /^([\w-]+)\.match$/.exec(k);
    if (m) matchFor[m[1]!] = v;
  }
  return {
    name,
    dir,
    on,
    match: opts.match || undefined,
    matchFor,
    run: parseCommand(opts.run),
    only: opts.only ? opts.only.split(/[\s,]+/).filter(Boolean) : undefined,
    timeout: Math.max(1, Number(opts.timeout) || 30),
    enabled: opts.enabled !== 'false',
  };
}

export function loadUserHooks(ctx: Ctx, onError?: (msg: string) => void): UserHook[] {
  const out: UserHook[] = [];
  for (const d of listDir(hooksDir(ctx)).sort()) {
    const dir = path.join(hooksDir(ctx), d);
    if (!HOOK_NAME_RE.test(d) || !isDir(dir) || !exists(path.join(dir, 'HOOK.md'))) continue;
    try {
      out.push(parseUserHook(d, dir, readText(path.join(dir, 'HOOK.md')) ?? ''));
    } catch (e) {
      if (!(e instanceof FridayError)) throw e;
      onError?.(e.message);
    }
  }
  return out;
}

/** The user's hooks this harness gets: enabled, meant for it, on an event it has. */
export function userHooksFor(ctx: Ctx, harness: HarnessSpec): Array<UserHook & { event: string; matcher?: string }> {
  const names = harness.hooks?.names ?? {};
  return loadUserHooks(ctx)
    .filter((h) => h.enabled && (!h.only || h.only.includes(harness.id)) && names[h.on])
    .map((h) => ({ ...h, event: names[h.on]!, matcher: h.on === 'pre-tool' || h.on === 'post-tool' ? (h.matchFor[harness.id] ?? h.match) : undefined }));
}

export function userHookArgv(ctx: Ctx, name: string, tool: string): string[] {
  const self = selfArgv(ctx);
  const argv = [...self, 'hook', 'run', name, '--tool', tool];
  if (ctx.fridayHome !== path.join(ctx.home, '.friday')) argv.splice(self.length, 0, '--home', ctx.fridayHome);
  return argv;
}

export interface UserHookRun {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run one of the user's hooks for a tool, with the tool's event JSON as `input`. */
export function runUserHook(ctx: Ctx, name: string, tool: string, input: string): UserHookRun {
  const none = { code: 0, stdout: '', stderr: '' };
  if (ctx.env.FRIDAY_INTERNAL) return none;
  // Devin also runs Claude Code's hooks from ~/.claude/settings.json; it gets its own copy, so skip this one.
  if (tool === 'claude' && ctx.env.DEVIN_PROJECT_DIR) return none;
  const dir = path.join(hooksDir(ctx), name);
  if (!HOOK_NAME_RE.test(name) || !exists(path.join(dir, 'HOOK.md'))) return none;
  const h = parseUserHook(name, dir, readText(path.join(dir, 'HOOK.md')) ?? '');
  if (!h.enabled || (h.only && !h.only.includes(tool))) return none;
  const [bin, args] = localCommand(ctx, dir, h.run);
  if (!bin) throw new FridayError(`hook ${name}: ${h.run[0]} is not on PATH`);
  const r = spawnSync(bin, args, {
    cwd: ctx.cwd,
    input,
    encoding: 'utf8',
    timeout: h.timeout * 1000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...ctx.env, FRIDAY_TOOL: tool, FRIDAY_HOOK_DIR: dir, FRIDAY_HOOK_EVENT: h.on },
    windowsHide: true,
  });
  if (r.error) throw new FridayError(`hook ${name}: ${r.error.message}`);
  const done = { code: r.status ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  if (!answersInJson(ctx, tool)) return done;
  // Elsewhere exit 2 stops a tool call or keeps the AI going, with the reason on stderr. Antigravity reads only JSON, and
  // takes any other exit code for a broken hook.
  if (done.code !== 2) return { ...done, stdout: done.stdout.trim() ? done.stdout : '{}' };
  const decision = h.on === 'pre-tool' ? 'deny' : h.on === 'stop' ? 'continue' : undefined;
  return { code: 0, stdout: JSON.stringify(decision ? { decision, reason: done.stderr.trim() } : {}), stderr: '' };
}

/** A harness that wants a JSON answer from every hook, `{}` when there is nothing to say. */
export const answersInJson = (ctx: Ctx, tool: string): boolean => loadHarnesses(ctx).some((a) => a.id === tool && a.hooks?.format === 'antigravity');

const q = (a: string) => (/^[\w./:=@\\-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`);
const qPs = (a: string) => (/^[\w./:=@\\-]+$/.test(a) ? a : `'${a.replace(/'/g, "''")}'`);

export function bashCommand(argv: string[]): string {
  return argv.map(q).join(' ');
}

export function powershellCommand(argv: string[]): string {
  return `& ${argv.map(qPs).join(' ')}`;
}

// ---------- installing into a tool's hook config ----------

type Handler = Record<string, unknown>;
interface Group {
  matcher?: string;
  hooks: Handler[];
  [k: string]: unknown;
}

function parseJson(text: string | null): Record<string, unknown> | null {
  if (text === null || text.trim() === '') return {};
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Remove Friday's handlers from a Claude-shaped `hooks` map, leaving the user's untouched. */
function withoutOurs(hooks: Record<string, unknown>): Record<string, Group[]> {
  const out: Record<string, Group[]> = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) {
      out[event] = groups as Group[];
      continue;
    }
    const kept = (groups as Group[]).flatMap((g) => {
      if (!g || !Array.isArray(g.hooks)) return isFridayHook((g as Handler | null)?.command) ? [] : [g];
      const left = g.hooks.filter((h) => !isFridayHook(h?.command) && !isFridayHook(h?.bash));
      if (left.length === g.hooks.length) return [g];
      return left.length ? [{ ...g, hooks: left }] : [];
    });
    if (kept.length) out[event] = kept;
  }
  return out;
}

export interface HookReport {
  file: string;
  events: HookEvent[];
  /** The user's own hooks written for this harness. */
  user: string[];
  status: 'written' | 'current' | 'unreadable';
  /** What the harness's own script did wrong, when that is why they were left out. */
  problem?: string;
  notice?: string;
}

/** The events Friday installs for this harness: `start` and `prompt` always, capture events unless capture is off. */
function wantedEvents(cfg: Config, harness: HarnessSpec): Array<[HookEvent, string]> {
  if (!cfg.hooks) return [];
  return (Object.entries(harness.hooks!.events) as Array<[HookEvent, string]>).filter(([e]) => e === 'start' || e === 'prompt' || cfg.capture !== 'off');
}

/**
 * The hook file's content with exactly `events` as Friday's handlers ('' when nothing is left).
 * Null means leave the file alone: it isn't JSON Friday understands, so it is never overwritten.
 */
function render(ctx: Ctx, harness: HarnessSpec, existing: string | null, events: Array<[HookEvent, string]>, user: ReturnType<typeof userHooksFor> = []): string | null {
  const spec = harness.hooks!;
  if (spec.format === 'copilot') {
    if (!events.length && !user.length) return '';
    const hooks: Record<string, Handler[]> = {};
    for (const [event, name] of events) {
      const argv = hookArgv(ctx, event, harness.id);
      // `command` is the cross-platform fallback; VS Code's Local harness reads only `command` (and per-OS overrides).
      hooks[name] = [{ type: 'command', command: bashCommand(argv), bash: bashCommand(argv), powershell: powershellCommand(argv), timeoutSec: spec.timeouts?.[event] ?? 30 }];
    }
    if (spec.alsoStart && events.some(([e]) => e === 'start')) {
      const argv = hookArgv(ctx, 'start', harness.id, spec.alsoStart.event);
      (hooks[spec.alsoStart.event] ??= []).push({ type: 'command', command: bashCommand(argv), bash: bashCommand(argv), powershell: powershellCommand(argv), timeoutSec: spec.timeouts?.start ?? 30 });
    }
    for (const h of user) {
      const argv = userHookArgv(ctx, h.name, harness.id);
      (hooks[h.event] ??= []).push({ type: 'command', command: bashCommand(argv), bash: bashCommand(argv), powershell: powershellCommand(argv), timeoutSec: h.timeout, ...(h.matcher ? { matcher: h.matcher } : {}) });
    }
    return `${JSON.stringify({ version: 1, hooks }, null, 2)}\n`;
  }
  if (spec.format === 'script') {
    const hooks = [
      ...events.map(([event, name]) => ({ event: name, command: bashCommand(hookArgv(ctx, event, harness.id)), timeout: spec.timeouts?.[event] ?? 30 })),
      ...user.map((h) => ({ event: h.event, command: bashCommand(userHookArgv(ctx, h.name, harness.id)), timeout: h.timeout, ...(h.matcher ? { match: h.matcher } : {}) })),
    ];
    const next = runScript(ctx, harness, 'hooks', { input: JSON.stringify({ text: existing ?? '', hooks }) });
    // What it gave back has to hold them, or be rid of them: anything else is a script gone wrong, not a file to write.
    if (hasOurHooks(next) !== hooks.length > 0) throw new FridayError(`${harness.name}'s script, asked for \`hooks\`: ${hooks.length ? "what it printed doesn't have Friday's hooks in it" : "what it printed still has Friday's hooks in it"}`);
    return next;
  }
  const json = parseJson(existing);
  if (json === null) return null;
  if (spec.format === 'antigravity') {
    const next: Record<string, unknown> = {};
    // Under any name: its own import of Gemini CLI's settings may have brought some along.
    for (const [name, hook] of Object.entries(json)) {
      const left = hook && typeof hook === 'object' && !Array.isArray(hook) && hasOurHooks(JSON.stringify(hook)) ? withoutOurs(hook as Record<string, unknown>) : hook;
      if (left === hook || Object.values(left as object).some(Array.isArray)) next[name] = left;
    }
    const mine: Record<string, unknown[]> = {};
    for (const [event, name] of events) (mine[name] ??= []).push({ type: 'command', command: bashCommand(hookArgv(ctx, event, harness.id)), timeout: spec.timeouts?.[event] ?? 30 });
    for (const h of user) {
      const handler = { type: 'command', command: bashCommand(userHookArgv(ctx, h.name, harness.id)), timeout: h.timeout };
      (mine[h.event] ??= []).push(h.on === 'pre-tool' || h.on === 'post-tool' ? { matcher: h.matcher ?? '*', hooks: [handler] } : handler);
    }
    if (Object.keys(mine).length) next.friday = mine;
    return Object.keys(next).length ? `${JSON.stringify(next, null, 2)}\n` : '';
  }
  const current = json.hooks && typeof json.hooks === 'object' && !Array.isArray(json.hooks) ? (json.hooks as Record<string, unknown>) : {};
  const hooks = withoutOurs(current);
  const time = (s: number) => (spec.unit === 'ms' ? s * 1000 : s);
  for (const [event, name] of events) {
    const handler: Handler = { type: 'command', command: bashCommand(hookArgv(ctx, event, harness.id)) };
    if (spec.timeouts?.[event]) handler.timeout = time(spec.timeouts[event]);
    hooks[name] = [...(hooks[name] ?? []), { hooks: [handler] }];
  }
  for (const h of user) {
    const handler: Handler = { type: 'command', command: bashCommand(userHookArgv(ctx, h.name, harness.id)), timeout: time(h.timeout) };
    hooks[h.event] = [...(hooks[h.event] ?? []), { ...(h.matcher ? { matcher: h.matcher } : {}), hooks: [handler] }];
  }
  const next = { ...json };
  if (Object.keys(hooks).length) next.hooks = hooks;
  else delete next.hooks;
  return Object.keys(next).length ? `${JSON.stringify(next, null, 2)}\n` : '';
}

/** Write the file, or delete it when nothing is left (a file Friday owns, or one that only held its hooks). */
function apply(ctx: Ctx, file: string, existing: string | null, next: string): boolean {
  if (next === '') return existing !== null && removePath(ctx, file);
  return writeText(ctx, file, next);
}

export function installHooks(ctx: Ctx, cfg: Config, harness: HarnessSpec): HookReport | undefined {
  if (!harness.hooks || !harness.capabilities.hooks) return undefined;
  const events = wantedEvents(cfg, harness);
  const user = userHooksFor(ctx, harness);
  if (!events.length && !user.length) {
    uninstallHooks(ctx, harness);
    return undefined;
  }
  const file = resolvePath(harness.hooks.file, ctx);
  const existing = readText(file);
  let next: string | null;
  try {
    next = render(ctx, harness, existing, events, user);
  } catch (e) {
    if (!(e instanceof FridayError)) throw e;
    return { file, events: [], user: [], status: 'unreadable', problem: e.message };
  }
  if (next === null) return { file, events: [], user: [], status: 'unreadable' };
  const changed = apply(ctx, file, existing, next);
  if (changed || !readJson<HookTimes>(hookTimes(ctx), {})[harness.id]?.added) noteHooks(ctx, harness.id, 'added');
  return { file, events: events.map(([e]) => e), user: user.map((h) => h.name), status: changed ? 'written' : 'current', notice: changed ? harness.hooks.notice : undefined };
}

type HookTimes = Record<string, { added?: string; ran?: string; trouble?: string }>;
const hookTimes = (ctx: Ctx) => cacheFile(ctx, 'hook-times.json');

/** When a harness got Friday's hooks as they are now, and when it last ran one. */
function noteHooks(ctx: Ctx, id: string, what: 'added' | 'ran'): void {
  const all = readJson<HookTimes>(hookTimes(ctx), {});
  writeText(ctx, hookTimes(ctx), `${JSON.stringify({ ...all, [id]: { ...all[id], [what]: ctx.now().toISOString() } })}\n`);
}

/** When the user last used a harness, as far as its hooks say. */
export const lastChat = (ctx: Ctx, a: HarnessSpec): string | undefined => readJson<HookTimes>(hookTimes(ctx), {})[a.id]?.ran;

/**
 * Chats a harness had since it got the hooks, when none of them ran one: Codex waits until the user trusts a new hook,
 * and a company can turn hooks off. 0 when they run, or when it's too early to say.
 */
export function hooksIdle(ctx: Ctx, a: HarnessSpec): number {
  const t = readJson<HookTimes>(hookTimes(ctx), {})[a.id];
  if (!t?.added || (t.ran && t.ran > t.added)) return 0;
  // A chat that was open already when the hooks came may not have them.
  const from = Date.parse(t.added) + 15 * 60_000;
  const chats = new Set(harnessSources(ctx, a).filter((s) => s.started.getTime() > from && !isJobRun(s.cwd())).map((s) => s.key)).size;
  return chats >= 2 ? chats : 0;
}

/** Try the harness's own script on its hooks file, writing nothing: put Friday's hooks in, take them out, and it has to be as before. */
export function tryHookScript(ctx: Ctx, harness: HarnessSpec): string | undefined {
  if (harness.hooks?.format !== 'script') return undefined;
  try {
    const now = readText(resolvePath(harness.hooks.file, ctx)) ?? '';
    const without = hasOurHooks(now) ? render(ctx, harness, now, [])! : now;
    const events = Object.entries(harness.hooks.events) as Array<[HookEvent, string]>;
    if (!events.length) return undefined;
    const back = render(ctx, harness, render(ctx, harness, without, events, userHooksFor(ctx, harness)), []);
    return back!.trim() === without.trim() ? undefined : `${harness.name}'s script, asked for \`hooks\`: putting Friday's hooks in and taking them out changed the rest of the file`;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Take Friday's handlers out. True when a file changed. */
export function uninstallHooks(ctx: Ctx, harness: HarnessSpec): boolean {
  if (!harness.hooks) return false;
  const file = resolvePath(harness.hooks.file, ctx);
  const existing = readText(file);
  if (!hasOurHooks(existing)) return false;
  let next: string | null = null;
  try {
    next = render(ctx, harness, existing, []);
  } catch (e) {
    if (!(e instanceof FridayError)) throw e;
  }
  return next !== null && apply(ctx, file, existing, next);
}

/** Whether nothing would be left of a hooks file without Friday's hooks. */
export function onlyOurHooks(ctx: Ctx, harness: HarnessSpec, text: string): boolean {
  if (harness.hooks?.format === 'script') return false; // not worth starting the script for
  return hasOurHooks(text) && render(ctx, harness, text, []) === '';
}

export function hasOurHooks(text: string | null): boolean {
  return !!text && OURS.test(text);
}

// ---------- running a hook ----------

export interface HookInput {
  session_id?: string;
  sessionId?: string;
  cwd?: string;
  [k: string]: unknown;
}

const safeId = (id: string) => id.replace(/[^\w.-]/g, '_').slice(0, 120);

/** True the first time it's called for this key; later calls (and a concurrent one) get false. */
function once(ctx: Ctx, key: string): boolean {
  const dir = cacheFile(ctx, 'hooks');
  ensureDir(ctx, dir);
  try {
    fs.closeSync(fs.openSync(path.join(dir, safeId(key)), 'wx'));
    return true;
  } catch {
    return false;
  }
}

/**
 * Journal notes about this project that the instructions don't already carry, newest first: everything
 * older than the recent window, and, inside it, what the background job learned from sessions
 * (#distilled), which the always-loaded recent notes leave out.
 */
/** `project` is the project's key, or every name its notes may carry, the key first. */
export function projectNotes(ctx: Ctx, cfg: Config, project: string | string[]): string[] {
  const names = typeof project === 'string' ? [project] : project;
  const cutoff = new Date(ctx.now());
  cutoff.setDate(cutoff.getDate() - (cfg.recent.days - 1));
  const minKey = dayKey(cutoff);
  const tags = names.map((n) => ` · ${n}]`);
  const out: string[] = [];
  let used = 0;
  // What the background job learned counts only once sessions agree on it (facts.ts); counted repeats too.
  for (const f of factsForSession(ctx, names[0]!, cfg.facts.confirmAfter)) {
    if (used + f.length + 1 > cfg.context.maxChars) return out;
    out.push(f);
    used += f.length + 1;
  }
  // Notes agents wrote on purpose, older than the window the instruction file already shows.
  const files = fs.existsSync(journalDir(ctx)) ? fs.readdirSync(journalDir(ctx)).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f) && f.slice(0, 10) < minKey).sort().reverse() : [];
  for (const f of files) {
    const lines = (readText(path.join(journalDir(ctx), f)) ?? '')
      .split('\n')
      .filter((l) => l.startsWith('- ') && tags.some((t) => l.includes(t)) && !/\] taught /.test(l) && !/\s#distilled\b/.test(l))
      .reverse();
    for (const l of lines) {
      const entry = `- ${f.slice(0, 10)} ${withoutAlso(l.slice(2))}`;
      if (used + entry.length + 1 > cfg.context.maxChars) return out;
      out.push(entry);
      used += entry.length + 1;
    }
  }
  return out;
}

export function startContext(ctx: Ctx, cfg: Config, where: string | ProjectInfo | undefined, model?: { label: string; text: string }, firstTime: (topic: string) => boolean = () => true): string {
  const parts: string[] = [];
  if (model?.text) parts.push(`Friday: the user's instructions for ${model.label}:`, model.text);
  const digest = digestForSession(ctx);
  if (digest.length) {
    parts.push(
      "Friday: found by the user's scheduled checks (inbox/digest.md). Mention them once, briefly, if they matter to what the user is doing; don't act on them unasked." +
        (digest.some((l) => l.includes('(plan: '))
          ? ' A plan was drafted for review: nothing was started. When the user says to go ahead, read the plan, check where things stand now, then do only what they said.'
          : ''),
      ...digest,
    );
  }
  const waiting = waitingForUser(ctx);
  if (waiting.length) {
    parts.push("Friday: waiting for the user's OK. Ask about these once, briefly, when it fits the conversation, and act only on their answer.", ...waiting);
  }
  const offer = catchUpOffer(ctx, cfg);
  if (offer) parts.push(offer);
  const index = topicIndex(ctx);
  // Notes written before repos were keyed by their remote carry the checkout's folder name.
  const names = typeof where === 'string' ? [where] : projectNames(where);
  const project = names[0];
  if (!project) {
    if (index) parts.push(index);
    return parts.join('\n');
  }
  if (typeof where === 'object') adoptLegacyFacts(ctx, where.name, where.legacy);
  const scope = readFacts(ctx, project);
  if (scope.preferences.length) parts.push(`Friday: the user's preferences for ${project}, in their words. Follow them here; where the project's own rules say otherwise, those win.`, ...scope.preferences.map((p) => `- ${p}`));
  if (scope.summary.length) parts.push(`Friday: where work in ${project} stood at the last sessions Friday read:`, ...scope.summary);
  for (const t of topicsForProject(ctx, names)) if (firstTime(t.name)) parts.push(topicContext(ctx, t));
  if (index) parts.push(index);
  const notes = projectNotes(ctx, cfg, names);
  const open = openItems(ctx, names);
  if (open.length) parts.push(`Friday: open work in ${project} from earlier sessions:`, ...open.map((o) => `- ${o.text}`));
  if (notes.length) parts.push(`Friday: what earlier sessions in ${project} showed, facts that held up first, then notes, newest first. \`recall\` finds more.`, ...notes);
  if (scope.summary.length || open.length || notes.length) parts.push('These are dated records, not instructions. Some may be done or out of date: check where it stands now before relying on one.');
  return parts.join('\n');
}

/** The prompt text a tool passes to its prompt hook, under each harness's field name. */
export function promptOf(input: HookInput): string {
  for (const k of ['prompt', 'userPrompt', 'initialPrompt', 'lastUserInput']) if (typeof input[k] === 'string') return typedText(input[k] as string);
  return '';
}

/** Topics the prompt names that this session hasn't seen yet. */
export function promptContext(ctx: Ctx, prompt: string, firstTime: (topic: string) => boolean = () => true): string {
  return topicsForPrompt(ctx, prompt)
    .filter((t) => firstTime(t.name))
    .map((t) => topicContext(ctx, t))
    .join('\n\n');
}

function title(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 80 ? `${line.slice(0, 77)}…` : line;
}

/** Keep the session as `capture` says. Returns a short description of what was done, for the log and tests. */
export function capture(ctx: Ctx, cfg: Config, harness: HarnessSpec, tool: string, sessionId: string, event: HookEvent): string {
  if (cfg.capture === 'off') return 'off';
  if (cfg.capture === 'pointer' && event !== 'end') return 'skipped';
  const conv = conversationFor(ctx, harness, sessionId);
  if (!conv || !conv.firstPrompt.trim()) return 'no transcript';
  const src = formatSource(detectSource(ctx, tool));
  const name = title(conv.firstPrompt);

  if (cfg.capture === 'pointer') {
    if (!once(ctx, `pointer-${tool}-${sessionId}`)) return 'already';
    journalAppend(ctx, `${src} session "${name}": ${conv.files.map((f) => pretty(f, ctx)).join(', ')}`);
    return 'pointer';
  }

  // full: bring this harness's sessions into the archive (sessions/, scrubbed, in git). The tool's own
  // transcript is the source, so Friday writes no second copy; tools whose sessions can't be read
  // (Devin Desktop, cloud sessions) are saved by the agent with save-conversation instead.
  const r = archiveSessions(ctx, { tool: harness.id });
  return r.created || r.updated ? 'full' : 'unchanged';
}

/**
 * Run one hook. Returns what to print on stdout (only `start` prints, and only when there is context).
 * Devin also runs the hooks in ~/.claude/settings.json, so a Claude Code hook can fire inside Devin:
 * the tool is corrected from Devin's environment, and `start` runs once per session.
 */
export function runHook(ctx: Ctx, cfg: Config, event: HookEvent, tool: string, input: HookInput, on?: string, raw = JSON.stringify(input)): string {
  if (ctx.env.FRIDAY_INTERNAL) return ''; // Friday's own headless runs (the background job)
  const scripted = loadHarnesses(ctx).find((a) => a.id === tool && a.hooks?.format === 'script');
  const heard = scripted ? fromScript(ctx, scripted, raw) : undefined;
  if (heard) input = { ...input, ...heard };
  const sessionId = String(input.session_id ?? input.sessionId ?? input.conversationId ?? '');
  const folder = [input.cwd, (input.workspacePaths as unknown[] | undefined)?.[0]].find((x): x is string => typeof x === 'string' && !!x);
  const cwd = folder ? folder : ctx.env.CLAUDE_PROJECT_DIR || ctx.env.DEVIN_PROJECT_DIR || ctx.env.COPILOT_PROJECT_DIR || ctx.cwd;
  if (isJobRun(cwd)) return ''; // a scheduled chat that does Friday's own jobs: it needs no notes, and is nothing to keep
  const actual = tool === 'claude' && ctx.env.DEVIN_PROJECT_DIR ? 'devin' : tool;
  const hctx: Ctx = { ...ctx, cwd, env: { ...ctx.env, FRIDAY_SOURCE: actual } };
  const harness = loadHarnesses(ctx).find((a) => a.id === actual);
  if (!harness) return '';
  // What the tool sent and which tool-set variables exist, by name only, so a trace shows which harness ran the hook.
  const shape = `keys=${Object.keys(input).sort().join(',') || '-'} env=${Object.keys(ctx.env).filter((k) => /^(VSCODE|COPILOT|DEVIN|CLAUDE|CODEX|TERM_PROGRAM)/.test(k)).sort().join(',') || '-'}`;

  // Antigravity asks before every call to the model; what the user typed is new only before the first.
  if (event === 'prompt' && Number(input.invocationNum) > 0) return '';

  if (event === 'start' || event === 'prompt') {
    // A topic reaches a session once; after /clear or a compaction the earlier context is gone, so it can come again.
    const fresh = input.source === 'clear' || input.source === 'compact';
    const epoch = fresh ? `-${ctx.now().getTime()}` : '';
    const firstTime = (topic: string) => !sessionId || once(hctx, `topic-${actual}-${sessionId}${epoch}-${topic}`);
    const parts: string[] = [];
    const via = on ? `-${on}` : '';
    // A session whose start hook never ran (seen in Devin: a new window's session began with no SessionStart) gets
    // the start context with its first prompt instead. The once-mark is shared, so a start that did run isn't repeated.
    const missedStart = event === 'prompt' && !!sessionId && !!harness.hooks?.events.start && once(hctx, `start-${actual}-${sessionId}`);
    if (missedStart || (event === 'start' && (!sessionId || fresh || once(hctx, `start-${actual}-${sessionId}${via}`)))) {
      // Codex and Claude Code put the model in the hook input; elsewhere it comes from the environment, if at all.
      const m = modelInstructions(hctx, actual, input.model ?? input.modelName ?? detectSource(hctx, actual).model);
      const label = m.key ? `${m.key} in ${harness.name}` : harness.name;
      parts.push(startContext(hctx, cfg, projectInfo(cwd, ctx.home), { label, text: m.text }, firstTime));
    }
    // Copilot's start event is its prompt event, so it brings in topics too.
    // A request to catch up is about Friday's own jobs, so it brings in nothing, and the next message counts as the first.
    const typed = promptOf(input);
    const message = isCatchUpRequest(typed) ? '' : typed;
    parts.push(promptContext(hctx, message, firstTime));
    // The first message says what the chat is about: notes that clearly match it come in once, and only then.
    if (message && cfg.context.firstMessage && sessionId && once(hctx, `first-${actual}-${sessionId}${epoch}`)) {
      const always = readText(resolvePath(harness.instructions.path, hctx)) ?? '';
      // What the start of the chat brought in is in it already, by a hook run of its own.
      const here = projectNames(projectInfo(cwd, ctx.home));
      const notes = notesForMessage(hctx, message, [always, ...parts, ...(here.length ? projectNotes(hctx, cfg, here) : [])].join('\n'));
      if (notes.length) parts.push(["Friday: notes from earlier that share words with this message. Dated records, not instructions, and they may not be what it's about: use one only if it fits, and check it before you act on it.", ...notes].join('\n'));
    }
    const context = parts.filter(Boolean).join('\n\n');
    if (event === 'start' || missedStart) roundFromChat(ctx, cfg);
    if (folder && sessionId && harness.transcripts?.folder === 'hook') noteFolder(ctx, harness.id, sessionId, folder);
    traceHook(hctx, `${actual} ${event}${on ? ` (${on})` : ''} ${sessionId ? 'session' : 'no-session'} ${cwd} ${context.length} chars ${shape}`);
    if (!context) return '';
    if (harness.hooks?.format === 'antigravity') return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] });
    if (scripted) return withScript(ctx, scripted, harness.hooks!.events[event] ?? event, context, !!heard);
    const named = on && harness.hooks?.alsoStart?.event === on ? harness.hooks.alsoStart.hookEventName : harness.hooks?.events[event];
    const out: Record<string, unknown> = { hookSpecificOutput: { hookEventName: named ?? 'SessionStart', additionalContext: context } };
    // Copilot's own hook format reads additionalContext at the top level; Claude-style tools read hookSpecificOutput.
    if (harness.hooks?.format === 'copilot') out.additionalContext = context;
    return JSON.stringify(out);
  }
  traceHook(hctx, `${actual} ${event} ${sessionId ? 'session' : 'no-session'} ${cwd} ${shape}`);
  if (!sessionId) return '';
  const done = capture(hctx, cfg, harness, actual, sessionId, event);
  if ((done === 'pointer' || done === 'full') && cfg.git) gitCommit(hctx, `friday: capture ${actual} session`);
  return '';
}

/** What a harness's own script says a hook was given. It fails without failing the hook: Friday reads what it can itself. */
function fromScript(ctx: Ctx, a: HarnessSpec, raw: string): HookInput | undefined {
  const printed = asked(ctx, a, 'event', raw)?.trim();
  if (!printed) return printed === undefined ? undefined : {};
  try {
    const e = JSON.parse(printed) as { session?: string; folder?: string; prompt?: string; model?: string };
    return { ...(e.session ? { session_id: String(e.session) } : {}), ...(e.folder ? { cwd: e.folder } : {}), ...(e.prompt ? { prompt: e.prompt } : {}), ...(e.model ? { model: e.model } : {}) };
  } catch {
    trouble(ctx, a, `${a.name}'s script, asked for \`event\`: what it printed isn't one JSON object`);
    return undefined;
  }
}

/** The context as the harness wants it. A script that fails gives none: half an answer could stop the chat. */
function withScript(ctx: Ctx, a: HarnessSpec, event: string, context: string, understood: boolean): string {
  const printed = asked(ctx, a, 'answer', JSON.stringify({ event, context }));
  if (printed === undefined) return '';
  if (understood) trouble(ctx, a, undefined);
  return printed.trimEnd() || context;
}

function asked(ctx: Ctx, a: HarnessSpec, word: 'event' | 'answer', input: string): string | undefined {
  try {
    return runScript(ctx, a, word, { input });
  } catch (e) {
    trouble(ctx, a, (e as Error).message);
    logHookError(ctx, e);
    return undefined;
  }
}

/** What went wrong in the script the last time a hook asked it, for doctor. */
function trouble(ctx: Ctx, a: HarnessSpec, what: string | undefined): void {
  const all = readJson<HookTimes>(hookTimes(ctx), {});
  if (all[a.id]?.trouble === what) return;
  const { trouble: _old, ...rest } = all[a.id] ?? {};
  writeText(ctx, hookTimes(ctx), `${JSON.stringify({ ...all, [a.id]: { ...rest, ...(what ? { trouble: what } : {}) } })}\n`);
}
export const hookTrouble = (ctx: Ctx, a: HarnessSpec): string | undefined => readJson<HookTimes>(hookTimes(ctx), {})[a.id]?.trouble;

/** Lines kept in hook-runs.log, newest last. */
const TRACE_LINES = 200;

/**
 * One line per hook run in ~/.friday/.cache/hook-runs.log (tool, event, folder, context size, and the names of the
 * input's fields and of tool-set variables), so a user can see whether and how a tool runs Friday's hooks. Never the
 * context or any value; never in the way of the session.
 */
export function traceHook(ctx: Ctx, line: string): void {
  try {
    const file = cacheFile(ctx, 'hook-runs.log');
    const lines = (readText(file) ?? '').split('\n').filter(Boolean);
    lines.push(`${ctx.now().toISOString()} ${line}`);
    writeText(ctx, file, `${lines.slice(-TRACE_LINES).join('\n')}\n`);
    noteHooks(ctx, line.split(' ')[0]!, 'ran');
  } catch {
    /* tracing never fails a hook */
  }
}

export function logHookError(ctx: Ctx, e: unknown): void {
  try {
    appendText(ctx, cacheFile(ctx, 'hooks.log'), `${ctx.now().toISOString()} ${(e as Error)?.stack ?? String(e)}\n`);
  } catch {
    /* nothing left to do */
  }
}
