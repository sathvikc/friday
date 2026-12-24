import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError } from '../lib/context.js';
import type { ActivitySource, Config } from '../home/config.js';
import { getTool, runTool } from '../tools/tools.js';
import { findBin, listDir, readText, writeText } from '../lib/fsx.js';
import { dayKey, timeKey } from '../memory/memory.js';
import { gitCommit } from '../lib/git.js';
import { activityDir } from '../home/layout.js';
import { runnerCtx } from './runner.js';
import { ago, plural, rows, title } from '../ui/ui.js';

/**
 * The activity log (R21): what happened in the systems the user works with, kept without a model.
 *
 * Friday knows no system itself. Each source is a saved tool or a command of the user's (`activity.sources`) that
 * prints the things they follow as JSON lines, with the state each is in now. A poll turns what changed into dated
 * lines in `activity/<day>.md`. Events are keyed (item + what happened), so a line is written once however often it is
 * polled, and dated by when it happened, not when Friday noticed. `recall` searches the log like the journal.
 *
 * The snapshot of the last poll is there for the user's own checks (`FRIDAY_ACTIVITY` holds its path).
 */

export interface Item {
  /** Stable id across polls: `<source>:<id>`. */
  key: string;
  source: string;
  /** What it is, in the user's words: order, invoice, request, or `item`. */
  kind: string;
  /** Where it belongs: a project, a client, a list. */
  scope?: string;
  /** How a person names it: `#12`, `INV-12`. */
  ref?: string;
  title: string;
  /** The state it is in, in the system's own words. */
  state: string;
  url?: string;
  created?: string;
  updated?: string;
  closed?: string;
  /** Anything else the source prints is kept, for the user's own checks. */
  [more: string]: unknown;
}

export interface Event {
  at: string;
  what: string;
}

export interface ActivityState {
  lastPoll?: string;
  errors: Record<string, string>;
  items: Record<string, Item>;
  /** Event ids already logged, with when they happened (pruned after a few months). */
  seen: Record<string, string>;
}

/** Reads one source; injectable so tests run without one. */
export type Fetch = (ctx: Ctx, source: ActivitySource) => Item[];

const DAY = 86_400_000;

export { activityDir };

function statePath(ctx: Ctx): string {
  const root = path.join(ctx.fridayHome, '.cache');
  if (readText(path.join(root, '.gitignore')) === null) writeText(ctx, path.join(root, '.gitignore'), '*\n');
  return path.join(root, 'activity.json');
}

export function activityState(ctx: Ctx): ActivityState {
  try {
    const s = JSON.parse(readText(statePath(ctx)) ?? '') as Partial<ActivityState>;
    return { errors: s.errors ?? {}, items: s.items ?? {}, seen: s.seen ?? {}, ...(s.lastPoll ? { lastPoll: s.lastPoll } : {}) };
  } catch {
    return { errors: {}, items: {}, seen: {} };
  }
}

/** File programs' commands can read for the reconciled state (`FRIDAY_ACTIVITY`). */
export function activitySnapshotPath(ctx: Ctx): string {
  return statePath(ctx);
}

// ---------- sources ----------

/** A command that prints items as a JSON array or one JSON object per line: {key, title, state, url, ...}. */
export const fetchSource: Fetch = (ctx, source) => {
  if (source.tool) {
    // A saved tool: Friday passes its secret and refuses tools that write.
    const r = runTool(ctx, getTool(ctx, source.tool), source.args ?? [], { background: true });
    if (r.error) throw new FridayError(r.error);
    if (r.cut) throw new FridayError(`${source.tool} printed more than its max characters; raise max in its TOOL.md or print less`);
    return parseItems(source.id, r.output);
  }
  if (!source.argv?.length) throw new FridayError('a source needs a tool or an argv');
  const bin = path.isAbsolute(source.argv[0]!) ? source.argv[0]! : findBin(source.argv[0]!, ctx);
  if (!bin) throw new FridayError(`${source.argv[0]} is not on PATH`);
  const r = spawnSync(bin, source.argv.slice(1), { encoding: 'utf8', timeout: 120_000, cwd: ctx.fridayHome, env: { ...ctx.env, FRIDAY_INTERNAL: '1' }, windowsHide: true });
  if (r.status !== 0) throw new FridayError(`exit ${r.status ?? r.signal}`);
  return parseItems(source.id, r.stdout);
};

export function parseItems(source: string, text: string): Item[] {
  const t = text.trim();
  if (!t) return [];
  const raw: unknown[] = t.startsWith('[') ? (JSON.parse(t) as unknown[]) : t.split('\n').filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l) as unknown);
  return raw.flatMap((x) => {
    const o = x as Partial<Item> & { id?: string };
    const id = o.key ?? o.id;
    if (!id || !o.title) return [];
    return [{ ...o, key: `${source}:${id}`, source, kind: o.kind ?? 'item', title: String(o.title), state: String(o.state ?? 'open') } as Item];
  });
}

// ---------- events and the log ----------

const label = (i: Item) => [i.kind === 'item' && i.ref ? '' : i.kind, i.ref].filter(Boolean).join(' ');

/** What an item's current state says happened, each with its own time. Ids make them write-once. */
export function eventsOf(i: Item): Array<Event & { id: string }> {
  const out: Array<Event & { id: string }> = [];
  const add = (what: string, at: string | undefined) => {
    if (at) out.push({ id: `${i.key}|${what}`, what, at });
  };
  add('opened', i.created);
  // It ended in this state (merged, paid, cancelled), or this is one it reached on the way.
  if (i.closed) add(i.state, i.closed);
  else if (!i.created || i.state !== 'open') add(`status ${i.state}`, i.updated);
  return out;
}

export function eventLine(i: Item, e: Event): string {
  const where = `[${i.source}${i.scope ? ` · ${i.scope}` : ''}]`;
  const what = e.what.startsWith('status ') ? `${label(i)} ${e.what.replace('status ', 'is ')}` : `${label(i)} ${e.what}`;
  return `${where} ${what}: ${i.title}${i.url ? ` ${i.url}` : ''}`;
}

/** Add lines to a day file, keeping it in time order. */
function addToDay(ctx: Ctx, day: string, lines: string[]): void {
  const file = path.join(activityDir(ctx), `${day}.md`);
  const old = (readText(file) ?? '').split('\n').filter((l) => l.startsWith('- '));
  const all = [...old, ...lines].map((l, n) => ({ l, n })).sort((a, b) => a.l.slice(2, 7).localeCompare(b.l.slice(2, 7)) || a.n - b.n);
  writeText(ctx, file, `# ${day}\n\n${all.map((x) => x.l).join('\n')}\n`);
}

export interface PollResult {
  polled: boolean;
  logged: number;
  items: number;
  errors: Record<string, string>;
}

/** The names of the saved tools and commands in `activity.sources`. */
export const activitySources = (cfg: Config): string[] => (cfg.activity.sources ?? []).map((s) => s.id);

/** One poll, if due (or forced): fetch, reconcile the snapshot, log what changed. Never calls a model. */
export function pollActivity(ctx: Ctx, cfg: Config, opts: { force?: boolean; fetch?: Fetch } = {}): PollResult {
  const state = activityState(ctx);
  const now = ctx.now();
  if (!cfg.activity.enabled && !opts.force) return { polled: false, logged: 0, items: Object.keys(state.items).length, errors: state.errors };
  if (!opts.force && state.lastPoll && now.getTime() - Date.parse(state.lastPoll) < cfg.activity.every * 60_000) {
    return { polled: false, logged: 0, items: Object.keys(state.items).length, errors: state.errors };
  }
  const read = opts.fetch ?? fetchSource;
  const since = new Date(now.getTime() - cfg.activity.days * DAY);
  const rctx: Ctx = runnerCtx(ctx, cfg);
  const fresh: Item[] = [];
  const errors: Record<string, string> = {};
  for (const s of cfg.activity.sources ?? []) {
    try {
      fresh.push(...read(rctx, s));
    } catch (e) {
      // A failed source keeps its last known state, so nothing reads as gone because the network was down.
      errors[s.id] = (e as Error).message;
      fresh.push(...Object.values(state.items).filter((i) => i.source === s.id));
    }
  }
  const items = Object.fromEntries(fresh.map((i) => [i.key, i]));
  const byDay = new Map<string, string[]>();
  let logged = 0;
  const floor = since.getTime();
  for (const item of Object.values(items)) {
    for (const e of eventsOf(item)) {
      if (state.seen[e.id]) continue;
      const at = new Date(e.at);
      if (Number.isNaN(at.getTime())) continue;
      state.seen[e.id] = e.at;
      // The first poll knows items, not their history: older events are recorded as seen, not logged.
      if (at.getTime() < floor) continue;
      const day = dayKey(at);
      (byDay.get(day) ?? byDay.set(day, []).get(day)!).push(`- ${timeKey(at)} ${eventLine(item, e)}`);
      logged++;
    }
  }
  for (const [day, lines] of byDay) addToDay(ctx, day, lines);
  // Forget event ids after four months, so the file stays small.
  for (const [id, at] of Object.entries(state.seen)) if (now.getTime() - Date.parse(at) > 120 * DAY) delete state.seen[id];
  state.items = items;
  state.errors = errors;
  state.lastPoll = now.toISOString();
  writeText(ctx, statePath(ctx), `${JSON.stringify(state)}\n`);
  if (logged && cfg.git) gitCommit(ctx, `friday: activity, ${logged} event(s)`);
  return { polled: true, logged, items: Object.keys(items).length, errors };
}

/** The log for the last `days` days, oldest first. */
export function activityLines(ctx: Ctx, days: number): string[] {
  const min = dayKey(new Date(ctx.now().getTime() - (days - 1) * DAY));
  const out: string[] = [];
  for (const f of listDir(activityDir(ctx)).filter((x) => /^\d{4}-\d{2}-\d{2}\.md$/.test(x) && x.slice(0, 10) >= min).sort()) {
    const lines = (readText(path.join(activityDir(ctx), f)) ?? '').split('\n').filter((l) => l.startsWith('- '));
    if (lines.length) out.push(`${f.slice(0, 10)}`, ...lines.map((l) => `  ${l}`));
  }
  return out;
}

export function describeActivity(ctx: Ctx, cfg: Config): string[] {
  const s = activityState(ctx);
  const sources = activitySources(cfg);
  if (!sources.length) {
    return [
      title(ctx, 'Activity', 'no sources'),
      '  Friday can keep a log of what happens in the systems you work with, without a model.',
      '  Ask any of your harnesses to make a tool for one, then add it to `activity.sources` in friday.json.',
    ];
  }
  return [
    title(ctx, 'Activity', cfg.activity.enabled ? `on, every ${plural(cfg.activity.every, 'minute')}` : 'off'),
    ...rows(ctx, [
      ['Looks at', sources.join(', ')],
      ['Last look', ago(ctx, s.lastPoll)],
      ['Follows', plural(Object.keys(s.items).length, 'item')],
    ]),
    ...Object.entries(s.errors).map(([src, err]) => `  ! ${src}: ${err}`),
  ];
}
