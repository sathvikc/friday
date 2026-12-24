import path from 'node:path';
import { type Ctx, FridayError, resolvePath } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { selfArgv } from '../app/self.js';
import { cacheFile, readJson, readText, removePath, writeText } from '../lib/fsx.js';
import { harnessSources, isJobRun } from '../memory/transcripts.js';
import { runScript } from '../harnesses/script.js';
import type { HarnessSpec, HookEvent } from '../harnesses/types.js';
import { userHookArgv, userHooksFor } from './user-hooks.js';

/**
 * Putting hooks into each harness's settings and taking them out. What they do is in run-hook.ts, and the user's own
 * are in user-hooks.ts. Each harness runs `friday hook <event> --tool <id>` with the event as JSON on stdin:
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

const q = (a: string) => (/^[\w./:=@\\-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`);
const qPs = (a: string) => (/^[\w./:=@\\-]+$/.test(a) ? a : `'${a.replace(/'/g, "''")}'`);

export function bashCommand(argv: string[]): string {
  return argv.map(q).join(' ');
}

export function powershellCommand(argv: string[]): string {
  return `& ${argv.map(qPs).join(' ')}`;
}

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

export type HookTimes = Record<string, { added?: string; ran?: string; trouble?: string }>;
export const hookTimes = (ctx: Ctx) => cacheFile(ctx, 'hook-times.json');

/** When a harness got Friday's hooks as they are now, and when it last ran one. */
export function noteHooks(ctx: Ctx, id: string, what: 'added' | 'ran'): void {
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
