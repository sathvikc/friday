/**
 * The user's own hooks: files in `~/.friday/hooks/`, read, matched to the events each harness has, and run.
 */

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError } from '../lib/context.js';
import { selfArgv } from '../app/self.js';
import { exists, isDir, listDir, localCommand, readText } from '../lib/fsx.js';
import { parseCommand, parseFrontMatter } from '../lib/frontmatter.js';
import { loadHarnesses } from '../harnesses/registry.js';
import type { HarnessSpec, UserHookEvent } from '../harnesses/types.js';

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
