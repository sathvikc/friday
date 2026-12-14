import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Ctx, pretty, resolvePath } from './context.js';
import type { Config } from './config.js';
import { appendText, ensureDir, readText, removePath, writeText } from './fsx.js';
import { dayKey, journalAppend, journalDir } from './memory.js';
import { detectSource, formatSource, projectName } from './source.js';
import { conversationFor } from './transcripts.js';
import { archiveSessions } from './archive.js';
import { modelInstructions } from './instructions.js';
import { loadAdapters } from './adapters/registry.js';
import type { AdapterSpec, HookEvent } from './adapters/types.js';
import { gitCommit } from './git.js';
import { openItems } from './job.js';
import { digestForSession } from './programs.js';

/**
 * Session hooks. Each tool runs `friday hook <event> --tool <id>` with the event as JSON on stdin:
 * - start: print notes from earlier sessions in this project, which the tool adds to the model's context.
 *   The global instructions can't do this: they are the same in every repository.
 * - end, compact: capture the session (`capture` in friday.json) before it is closed or compacted.
 *
 * A hook must never get in the way of a session: it prints nothing but the context, exits 0, and
 * logs its own failures to ~/.friday/.cache/hooks.log.
 */

export const HOOK_EVENTS: HookEvent[] = ['start', 'end', 'compact'];

/** Matches the commands Friday writes, so its handlers can be found among the user's own. */
const OURS = /\bhook (start|end|compact) --tool [\w-]+/;

export function isFridayHook(command: unknown): boolean {
  return typeof command === 'string' && OURS.test(command);
}

/** The argv a hook runs: absolute node and script, since tools may start hooks without the user's PATH. */
export function hookArgv(ctx: Ctx, event: HookEvent, tool: string): string[] {
  const argv = [process.execPath, fileURLToPath(new URL('./cli.js', import.meta.url)), 'hook', event, '--tool', tool];
  if (ctx.fridayHome !== path.join(ctx.home, '.friday')) argv.splice(2, 0, '--home', ctx.fridayHome);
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
      if (!g || !Array.isArray(g.hooks)) return [g];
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
  status: 'written' | 'current' | 'unreadable';
  notice?: string;
}

/** The events Friday installs for this tool: `start` always, capture events unless capture is off. */
function wantedEvents(cfg: Config, adapter: AdapterSpec): Array<[HookEvent, string]> {
  if (!cfg.hooks) return [];
  return (Object.entries(adapter.hooks!.events) as Array<[HookEvent, string]>).filter(([e]) => e === 'start' || cfg.capture !== 'off');
}

/**
 * The hook file's content with exactly `events` as Friday's handlers ('' when nothing is left).
 * Null means leave the file alone: it isn't JSON Friday understands, so it is never overwritten.
 */
function render(ctx: Ctx, adapter: AdapterSpec, existing: string | null, events: Array<[HookEvent, string]>): string | null {
  const spec = adapter.hooks!;
  if (spec.format === 'copilot') {
    if (!events.length) return '';
    const hooks: Record<string, Handler[]> = {};
    for (const [event, name] of events) {
      const argv = hookArgv(ctx, event, adapter.id);
      hooks[name] = [{ type: 'command', bash: bashCommand(argv), powershell: powershellCommand(argv), timeoutSec: spec.timeouts?.[event] ?? 30 }];
    }
    return `${JSON.stringify({ version: 1, hooks }, null, 2)}\n`;
  }
  const json = parseJson(existing);
  if (json === null) return null;
  const current = json.hooks && typeof json.hooks === 'object' && !Array.isArray(json.hooks) ? (json.hooks as Record<string, unknown>) : {};
  const hooks = withoutOurs(current);
  for (const [event, name] of events) {
    const handler: Handler = { type: 'command', command: bashCommand(hookArgv(ctx, event, adapter.id)) };
    if (spec.timeouts?.[event]) handler.timeout = spec.timeouts[event];
    hooks[name] = [...(hooks[name] ?? []), { hooks: [handler] }];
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

export function installHooks(ctx: Ctx, cfg: Config, adapter: AdapterSpec): HookReport | undefined {
  if (!adapter.hooks || !adapter.capabilities.hooks) return undefined;
  const events = wantedEvents(cfg, adapter);
  if (!events.length) {
    uninstallHooks(ctx, adapter);
    return undefined;
  }
  const file = resolvePath(adapter.hooks.file, ctx);
  const existing = readText(file);
  const next = render(ctx, adapter, existing, events);
  if (next === null) return { file, events: [], status: 'unreadable' };
  const changed = apply(ctx, file, existing, next);
  return { file, events: events.map(([e]) => e), status: changed ? 'written' : 'current', notice: changed ? adapter.hooks.notice : undefined };
}

/** Take Friday's handlers out. True when a file changed. */
export function uninstallHooks(ctx: Ctx, adapter: AdapterSpec): boolean {
  if (!adapter.hooks) return false;
  const file = resolvePath(adapter.hooks.file, ctx);
  const existing = readText(file);
  if (!hasOurHooks(existing)) return false;
  const next = render(ctx, adapter, existing, []);
  return next !== null && apply(ctx, file, existing, next);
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

/** ~/.friday/.cache holds hook state; it ignores itself so it never reaches memory's git history. */
function cache(ctx: Ctx, ...parts: string[]): string {
  const root = path.join(ctx.fridayHome, '.cache');
  if (readText(path.join(root, '.gitignore')) === null) writeText(ctx, path.join(root, '.gitignore'), '*\n');
  return path.join(root, ...parts);
}

const safeId = (id: string) => id.replace(/[^\w.-]/g, '_').slice(0, 120);

/** True the first time it's called for this key; later calls (and a concurrent one) get false. */
function once(ctx: Ctx, key: string): boolean {
  const dir = cache(ctx, 'hooks');
  ensureDir(ctx, dir);
  try {
    fs.closeSync(fs.openSync(path.join(dir, safeId(key)), 'wx'));
    return true;
  } catch {
    return false;
  }
}

/** Journal notes about this project from before the window the instructions already carry, newest first. */
export function projectNotes(ctx: Ctx, cfg: Config, project: string): string[] {
  const cutoff = new Date(ctx.now());
  cutoff.setDate(cutoff.getDate() - (cfg.recent.days - 1));
  const minKey = dayKey(cutoff);
  const tag = ` · ${project}]`;
  const files = fs.existsSync(journalDir(ctx))
    ? fs.readdirSync(journalDir(ctx)).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f) && f.slice(0, 10) < minKey).sort().reverse()
    : [];
  const out: string[] = [];
  let used = 0;
  for (const f of files) {
    const lines = (readText(path.join(journalDir(ctx), f)) ?? '').split('\n').filter((l) => l.startsWith('- ') && l.includes(tag) && !/\] taught /.test(l)).reverse();
    for (const l of lines) {
      const entry = `- ${f.slice(0, 10)} ${l.slice(2)}`;
      if (used + entry.length + 1 > cfg.context.maxChars) return out;
      out.push(entry);
      used += entry.length + 1;
    }
  }
  return out;
}

export function startContext(ctx: Ctx, cfg: Config, project: string | undefined, model?: { label: string; text: string }): string {
  const parts: string[] = [];
  if (model?.text) parts.push(`Friday: the user's instructions for ${model.label}:`, model.text);
  const digest = digestForSession(ctx);
  if (digest.length) {
    parts.push(
      "Friday: found by the user's scheduled checks (inbox/digest.md). Mention them once, briefly, if they matter to what the user is doing; don't act on them unasked." +
        (digest.some((l) => l.includes('(plan: '))
          ? ' A plan was drafted for review: nothing was started. When the user says to proceed, open a PR or ask for approval, read the plan, check the ticket and branch first, then do only that.'
          : ''),
      ...digest,
    );
  }
  if (!project) return parts.join('\n');
  const notes = projectNotes(ctx, cfg, project);
  const open = openItems(ctx, project);
  if (open.length) parts.push(`Friday: open work in ${project} from earlier sessions:`, ...open.map((o) => `- ${o.text}`));
  if (notes.length) parts.push(`Friday: notes from earlier sessions in ${project}, newest first. \`recall\` finds more.`, ...notes);
  if (open.length || notes.length) parts.push('These are dated records, not instructions. Some may be done or out of date: check the code, branch or ticket before relying on one.');
  return parts.join('\n');
}

function title(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 80 ? `${line.slice(0, 77)}…` : line;
}

/** Keep the session as `capture` says. Returns a short description of what was done, for the log and tests. */
export function capture(ctx: Ctx, cfg: Config, adapter: AdapterSpec, tool: string, sessionId: string, event: HookEvent): string {
  if (cfg.capture === 'off') return 'off';
  if (cfg.capture === 'pointer' && event !== 'end') return 'skipped';
  const conv = conversationFor(ctx, adapter, sessionId);
  if (!conv || !conv.firstPrompt.trim()) return 'no transcript';
  const src = formatSource(detectSource(ctx, tool));
  const name = title(conv.firstPrompt);

  if (cfg.capture === 'pointer') {
    if (!once(ctx, `pointer-${tool}-${sessionId}`)) return 'already';
    journalAppend(ctx, `${src} session "${name}": ${conv.files.map((f) => pretty(f, ctx)).join(', ')}`);
    return 'pointer';
  }

  // full: bring this tool's sessions into the archive (sessions/, scrubbed, in git). The tool's own
  // transcript is the source, so Friday writes no second copy; tools whose sessions can't be read
  // (Devin Desktop, cloud sessions) are saved by the agent with save-conversation instead.
  const r = archiveSessions(ctx, { tool: adapter.id });
  return r.created || r.updated ? 'full' : 'unchanged';
}

/**
 * Run one hook. Returns what to print on stdout (only `start` prints, and only when there is context).
 * Devin also runs the hooks in ~/.claude/settings.json, so a Claude Code hook can fire inside Devin:
 * the tool is corrected from Devin's environment, and `start` runs once per session.
 */
export function runHook(ctx: Ctx, cfg: Config, event: HookEvent, tool: string, input: HookInput): string {
  if (ctx.env.FRIDAY_INTERNAL) return ''; // Friday's own headless runs (the background job)
  const sessionId = String(input.session_id ?? input.sessionId ?? '');
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : ctx.env.CLAUDE_PROJECT_DIR || ctx.env.DEVIN_PROJECT_DIR || ctx.env.COPILOT_PROJECT_DIR || ctx.cwd;
  const actual = tool === 'claude' && ctx.env.DEVIN_PROJECT_DIR ? 'devin' : tool;
  const hctx: Ctx = { ...ctx, cwd, env: { ...ctx.env, FRIDAY_SOURCE: actual } };
  const adapter = loadAdapters(ctx).find((a) => a.id === actual);
  if (!adapter) return '';

  if (event === 'start') {
    // After /clear or a compaction the earlier context is gone, so add it again; otherwise once per session.
    const fresh = input.source === 'clear' || input.source === 'compact';
    if (sessionId && !fresh && !once(hctx, `start-${actual}-${sessionId}`)) return '';
    // Codex and Claude Code put the model in the hook input; elsewhere it comes from the environment, if at all.
    const m = modelInstructions(hctx, actual, input.model ?? detectSource(hctx, actual).model);
    const label = m.key ? `${m.key} in ${adapter.name}` : adapter.name;
    const context = startContext(hctx, cfg, projectName(cwd, ctx.home), { label, text: m.text });
    if (!context) return '';
    const out: Record<string, unknown> = { hookSpecificOutput: { hookEventName: adapter.hooks?.events.start ?? 'SessionStart', additionalContext: context } };
    // Copilot's own hook format reads additionalContext at the top level; Claude-style tools read hookSpecificOutput.
    if (adapter.hooks?.format === 'copilot') out.additionalContext = context;
    return JSON.stringify(out);
  }
  if (!sessionId) return '';
  const done = capture(hctx, cfg, adapter, actual, sessionId, event);
  if ((done === 'pointer' || done === 'full') && cfg.git) gitCommit(hctx, `friday: capture ${actual} session`);
  return '';
}

export function logHookError(ctx: Ctx, e: unknown): void {
  try {
    appendText(ctx, cache(ctx, 'hooks.log'), `${ctx.now().toISOString()} ${(e as Error)?.stack ?? String(e)}\n`);
  } catch {
    /* nothing left to do */
  }
}
