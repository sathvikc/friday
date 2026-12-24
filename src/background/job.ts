import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { cacheFile, readJson, writeText } from '../lib/fsx.js';
import { dayKey } from '../memory/memory.js';
import { projectInfo } from '../harnesses/source.js';
import { ago, plural, rows, title } from '../ui/ui.js';
import { isJobRun, type TranscriptSource, transcriptSources } from '../memory/transcripts.js';
import { askRunners, doneBy, jobRunners, type JobState, jobState, promptLimit, type Runner } from './runner.js';
import { heldNow } from './tickets.js';
import { gitCommit } from '../lib/git.js';
import { adoptLegacyFacts, PROJECT_KEYS } from '../memory/facts.js';
import { scanRepeats } from '../memory/repeats.js';
import type { NewLine } from '../memory/learned.js';
import { proposals } from '../memory/inbox.js';
import { applyDistilled, conversationText, distillPrompt, grounded, knownFor, parseDistilled } from './distill.js';

/**
 * The background job. Each run is cheap planning plus a capped number of model calls:
 *
 * 1. Survey (no model): every session of an installed harness inside the window, with its project,
 *    size and how much the user typed, cached by file and mtime. Trivial sessions are skipped.
 * 2. Plan: projects with sessions that finished after the job was set up come first, then the
 *    busiest; the long tail last. Within a project, oldest first: older sessions show what
 *    happened, newer ones what holds now (Sathvik, 2026-12-15), so a newer session always gets
 *    the last word on a fact.
 * 3. Batch: consecutive sessions of one project share a model call up to `maxChars`, so the
 *    model sees the thread across sessions and fewer calls are spent.
 * 4. Budget: at most `callsPerRun` calls per run and `callsPerDay` per day, so a long backfill
 *    spreads over days instead of using up the user's quota at once.
 *
 * Each batch is distilled (distill.ts) by the first of `job.runners` (tool + model) that succeeds, run headless:
 * - notes (decisions, facts, fixes) go to the journal, dated the day of their session;
 * - open work goes to inbox/agent.md, which the start hook shows in that project's next session;
 * - facts about the user go into Friday's own part of USER.md, MEMORY.md and SOUL.md (learned.ts), under
 *   what the user wrote; rules for how to work wait in inbox/user.md for their yes (`friday review`).
 *
 * Runs are marked FRIDAY_INTERNAL so Friday's hooks ignore them, and are not saved as sessions, so
 * they never feed back into recall. No API key or new vendor is involved.
 */

const DAY = 86_400_000;

// ---------- survey and plan ----------

interface Done {
  [file: string]: number;
}

interface SurveyEntry {
  mtime: number;
  /** A session the job itself ran (Copilot and Devin save them). */
  internal?: boolean;
  /** `PROJECT_KEYS` when the project was worked out. */
  v?: number;
  project?: string;
  /** The folder name the project went by before remotes were used. */
  legacy?: string;
  userTurns: number;
  userChars: number;
  chars: number;
}

export interface Session {
  source: TranscriptSource;
  project?: string;
  /** The folder name the project went by before remotes were used. */
  legacy?: string;
  chars: number;
  fresh: boolean;
  priority: number;
}

export interface Plan {
  queue: Session[];
  /** Pending sessions per project, busiest first. */
  projects: Array<{ name: string; pending: number; score: number }>;
  skipped: number;
  /** Sessions set aside after `PARK_AFTER` unusable answers; tried again once the session changes. */
  parked: number;
}

/** Sessions whose batch got an answer that couldn't be used, by file: how many times, and the last reason. */
interface Failed {
  [file: string]: { mtime: number; n: number; why: string };
}

/** Unusable answers for the same session before it is set aside, so one bad session never stops learning. */
export const PARK_AFTER = 3;

/**
 * Window start: `backfillDays` before the job was set up, or everything for "all". Before it is set up (the job
 * is off), the window is what turning it on now would read, so status doesn't count sessions it will never read.
 */
export function windowStart(cfg: Config, now = Date.now()): number {
  if (cfg.job.backfillDays === 'all') return 0;
  return (cfg.job.liveFrom ? Date.parse(cfg.job.liveFrom) : now) - cfg.job.backfillDays * DAY;
}

/** What to distill, in order. Reads each transcript once per change (cached), never calls a model. */
export function plan(ctx: Ctx, cfg: Config): Plan {
  const cacheP = cacheFile(ctx, 'survey.json');
  const survey = readJson<Record<string, SurveyEntry>>(cacheP, {});
  const done = readJson<Done>(cacheFile(ctx, 'distilled.json'), {});
  const failed = readJson<Failed>(cacheFile(ctx, 'distill-failed.json'), {});
  const now = ctx.now().getTime();
  const since = windowStart(cfg, now);
  const liveFrom = cfg.job.liveFrom ? Date.parse(cfg.job.liveFrom) : now;
  const idle = now - cfg.job.idleMinutes * 60_000;
  const next: Record<string, SurveyEntry> = {};
  const sessions: Session[] = [];
  let skipped = 0;
  let parked = 0;
  let same = false;
  for (const source of transcriptSources(ctx, 1_000_000)) {
    const mtime = source.mtime.getTime();
    if (!cfg.harnesses.includes(source.tool) || mtime < since || mtime > idle) continue;
    let e = survey[source.file];
    const before = e;
    if (!e || e.mtime !== mtime || e.v !== PROJECT_KEYS) {
      const turns = source.turns({ dedupe: false });
      if (source.unread?.()) continue; // next time
      const user = turns.filter((t) => t.role === 'user');
      const cwd = source.cwd();
      const info = cwd ? projectInfo(cwd, ctx.home) : undefined;
      e = {
        mtime,
        v: PROJECT_KEYS,
        internal: isJobRun(cwd) || undefined,
        project: info?.name ?? (cwd ? path.basename(cwd) : undefined),
        legacy: info?.legacy,
        userTurns: user.length,
        userChars: user.reduce((n, t) => n + t.text.length, 0),
        chars: turns.reduce((n, t) => n + t.text.length, 0),
      };
      // The chat went on, but only to catch up with Friday: there is nothing new in it to read.
      if (before && before.v === e.v && done[source.file] === before.mtime && before.chars === e.chars && before.userTurns === e.userTurns && source.caughtUp?.()) {
        done[source.file] = mtime;
        same = true;
      }
    }
    next[source.file] = e;
    if (e.internal) continue;
    if (done[source.file] === mtime) continue;
    if (failed[source.file]?.mtime === mtime && failed[source.file]!.n >= PARK_AFTER) {
      parked++;
      continue;
    }
    // Nothing to learn from a one-line question or a session the user barely typed in.
    if (e.userTurns < cfg.job.minUserTurns || e.userChars < cfg.job.minUserChars) {
      skipped++;
      continue;
    }
    sessions.push({ source, project: e.project, legacy: e.legacy, chars: e.chars, fresh: mtime >= liveFrom, priority: 0 });
  }
  writeText(ctx, cacheP, `${JSON.stringify(next)}\n`);
  if (same) writeText(ctx, cacheFile(ctx, 'distilled.json'), `${JSON.stringify(done)}\n`);

  // Project activity: every surveyed session in the window counts, distilled or not, fading over 30 days.
  const recency = (t: number) => Math.exp(-(now - t) / (30 * DAY));
  const score = new Map<string, number>();
  for (const e of Object.values(next)) {
    if (e.internal) continue;
    const k = e.project ?? '';
    score.set(k, (score.get(k) ?? 0) + recency(e.mtime) * Math.log(2 + e.userChars));
  }
  // Projects with live work first, then the busiest. Within a project, oldest first: earlier sessions
  // show what happened, later ones what holds now, so a fact is learned before a newer session can
  // confirm, fix or doubt it, and never the other way round.
  const live = new Set(sessions.filter((s) => s.fresh).map((s) => s.project ?? ''));
  for (const s of sessions) s.priority = (live.has(s.project ?? '') ? 1e9 : 0) + (score.get(s.project ?? '') ?? 0);
  sessions.sort((a, b) => b.priority - a.priority || (a.project ?? '').localeCompare(b.project ?? '') || a.source.mtime.getTime() - b.source.mtime.getTime());
  // Notes filed under a checkout's folder name move to the repo's key before anything new is learned.
  const seenKeys = new Set<string>();
  for (const e of Object.values(next)) {
    if (!e.project || !e.legacy || seenKeys.has(`${e.project}\0${e.legacy}`)) continue;
    seenKeys.add(`${e.project}\0${e.legacy}`);
    adoptLegacyFacts(ctx, e.project, e.legacy);
  }

  const pending = new Map<string, number>();
  for (const s of sessions) pending.set(s.project ?? '', (pending.get(s.project ?? '') ?? 0) + 1);
  const projects = [...pending.entries()]
    .map(([name, n]) => ({ name: name || '(no project)', pending: n, score: score.get(name) ?? 0 }))
    .sort((a, b) => b.score - a.score);
  return { queue: sessions, projects, skipped, parked };
}

/** Group the queue into model calls: the next sessions of one project, in order, up to `maxChars`. */
export function batches(queue: Session[], maxChars: number, max: number): Session[][] {
  const left = [...queue];
  const out: Session[][] = [];
  while (left.length && out.length < max) {
    const head = left.shift()!;
    const batch = [head];
    let size = Math.min(head.chars, maxChars);
    // Only the sessions that come next: skipping one to fill the call would read a later session first.
    while (left.length && left[0]!.project === head.project && size + left[0]!.chars <= maxChars) {
      size += left[0]!.chars;
      batch.push(left.shift()!);
    }
    out.push(batch);
  }
  return out;
}

/** These chats were read as they are now. */
export function markRead(ctx: Ctx, files: Array<{ file: string; mtime: number }>): void {
  const doneFile = cacheFile(ctx, 'distilled.json');
  const failedFile = cacheFile(ctx, 'distill-failed.json');
  const done = readJson<Done>(doneFile, {});
  const failed = readJson<Failed>(failedFile, {});
  const hadFailed = files.some((f) => f.file in failed);
  for (const f of files) {
    done[f.file] = f.mtime;
    delete failed[f.file];
  }
  writeText(ctx, doneFile, `${JSON.stringify(done)}\n`);
  if (hadFailed) writeText(ctx, failedFile, `${JSON.stringify(failed)}\n`);
}

/** The answer about these chats couldn't be used. Returns how many are set aside now, after `PARK_AFTER` of those. */
export function markUnusable(ctx: Ctx, files: Array<{ file: string; mtime: number }>, why: string): number {
  const failedFile = cacheFile(ctx, 'distill-failed.json');
  const failed = readJson<Failed>(failedFile, {});
  let parked = 0;
  for (const { file, mtime } of files) {
    const prev = failed[file];
    const n = prev?.mtime === mtime ? prev.n + 1 : 1;
    failed[file] = { mtime, n, why: why.slice(0, 300) };
    if (n >= PARK_AFTER) parked++;
  }
  writeText(ctx, failedFile, `${JSON.stringify(failed)}\n`);
  return parked;
}

// ---------- one run ----------

/** True when this process holds the named lock (a stale lock, older than two hours, is taken over). */
export function takeLock(ctx: Ctx, name = 'job'): boolean {
  const file = cacheFile(ctx, `${name}.lock`);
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

/** One run: plan, then up to `limit` (default `callsPerRun`) model calls within today's budget. */
export function runJob(ctx: Ctx, cfg: Config, opts: { runner?: Runner; limit?: number } = {}): JobState & { learned?: NewLine[]; resting?: boolean } {
  const state = jobState(ctx);
  if (!takeLock(ctx)) return state;
  try {
    const today = dayKey(ctx.now());
    if (state.day !== today) {
      state.day = today;
      state.calls = 0;
    }
    const runners = jobRunners(ctx, cfg);
    const p = plan(ctx, cfg);
    state.lastRun = ctx.now().toISOString();
    // Model-free: commands repeated across a project's sessions become counted facts or tool ideas.
    let counted = false;
    let repeatsError = '';
    try {
      const rep = scanRepeats(ctx, cfg);
      counted = rep.facts > 0 || rep.tools.length > 0;
    } catch (e) {
      repeatsError = `repeats: ${(e as Error).message}`;
    }
    state.pending = p.queue.length;
    state.skipped = p.skipped;
    state.parked = p.parked;
    if (!runners.length) {
      // Nothing went wrong: without a tool the user picked, only the parts that need no model run.
      delete state.lastError;
      return state;
    }
    const budget = Math.max(0, Math.min(opts.limit ?? cfg.job.callsPerRun, cfg.job.callsPerDay - (state.calls ?? 0)));
    const files = (batch: Session[]) => batch.map((b) => ({ file: b.source.file, mtime: b.source.mtime.getTime() }));
    // A chat that is catching up has these.
    const out = heldNow(ctx);
    const queue = p.queue.filter((s) => !out.has(`project:${s.project ?? ''}`));
    let count = 0;
    const learned: NewLine[] = [];
    const errors: string[] = [];
    let rests = false;
    // A project whose next batch failed this run waits for the next run, so its sessions stay oldest first.
    const held = new Set<string>();
    // When every runner takes the prompt as a capped argument (Copilot on Windows), batches are cut to fit;
    // a prompt none of them can take would otherwise stop the job at the same batch every run.
    const limits = runners.map((r) => promptLimit(ctx, r.harness));
    const fit = limits.every((l) => l !== undefined) ? Math.min(...(limits as number[])) : undefined;
    const maxChars = fit ? Math.min(cfg.job.maxChars, Math.floor(fit * 0.6)) : cfg.job.maxChars;
    for (const batch of batches(queue, maxChars, budget)) {
      const project = batch[0]!.project;
      if (held.has(project ?? '')) continue;
      // A batch holds one oversized session (cut to maxChars) or several that fit together.
      const texts = (max: number) => batch.map((b) => ({ tool: b.source.tool, date: dayKey(b.source.mtime), text: conversationText(b.source, max) }));
      let convs = texts(maxChars);
      const known = knownFor(ctx, project, batch[0]!.legacy, convs.map((c) => c.text));
      let prompt = distillPrompt(project, convs, known);
      if (fit && prompt.length > fit) {
        const overhead = prompt.length - convs.reduce((n, c) => n + c.text.length, 0);
        convs = texts(Math.max(1000, Math.floor((fit - overhead - 500) / batch.length)));
        prompt = distillPrompt(project, convs, known);
      }
      // An answer without usable JSON counts as failed, so the next runner gets the batch.
      const asked = askRunners(ctx, cfg, runners, prompt, (answer) => grounded(parseDistilled(answer), convs.map((c) => c.text)), { run: opts.runner, turn: state.calls ?? 0 });
      errors.push(...asked.errors);
      if (asked.resting) rests = true;
      // A call is counted only when a tool was started: one missing from PATH costs nothing.
      if (asked.started) state.calls = (state.calls ?? 0) + 1;
      const { value: result, unusable } = asked;
      if (asked.by) state.tool = asked.by;
      if (!result) {
        // No runner answered at all (quota, login, network): nothing here is this batch's fault. Stop, and
        // leave it first in line for the next run.
        if (!unusable) break;
        // A runner answered but the answer couldn't be used, or the prompt was too long for it: this batch's problem. Count it against each of
        // its sessions, set them aside after PARK_AFTER, and go on with the other projects.
        const parkedNow = markUnusable(ctx, files(batch), unusable);
        if (parkedNow) {
          state.parked = (state.parked ?? 0) + parkedNow;
          errors.push(`set aside ${plural(parkedNow, 'chat')} after ${PARK_AFTER} unusable answers`);
        }
        held.add(project ?? '');
        continue;
      }
      learned.push(...applyDistilled(ctx, cfg, result, batch.map((b) => b.source), project, batch[0]!.legacy, known));
      markRead(ctx, files(batch));
      count += batch.length;
    }
    state.distilled += count;
    state.pending = p.queue.length - count - ((state.parked ?? 0) - p.parked);
    if (repeatsError) errors.push(repeatsError);
    if (errors.length) state.lastError = [...new Set(errors)].slice(-2).join('; ');
    else delete state.lastError;
    if ((count || counted) && cfg.git) gitCommit(ctx, count ? `friday: learn from ${plural(count, 'chat')}` : 'friday: count repeated commands');
    return { ...state, ...(learned.length ? { learned } : {}), ...(rests ? { resting: true } : {}) };
  } catch (e) {
    state.lastError = (e as Error).message;
    return state;
  } finally {
    writeText(ctx, cacheFile(ctx, 'job.json'), `${JSON.stringify(state, null, 2)}\n`);
    releaseLock(ctx);
  }
}

/** Locks are Friday's own run state, not the user's files: released even under --dry-run, which took them. */
export function releaseLock(ctx: Ctx, name = 'job'): void {
  fs.rmSync(cacheFile(ctx, `${name}.lock`), { force: true });
}

/** Background learning for a person: who does it, how it's going, what's next. */
export function describeJob(ctx: Ctx, cfg: Config): string[] {
  const on = cfg.job.enabled;
  const picked = doneBy(ctx, cfg);
  const who = picked ?? 'no harness picked yet';
  if (!on) {
    return [
      title(ctx, 'Background learning', 'off'),
      '  Friday can learn from your finished chats while you work. It uses a harness you already have, on that harness\'s quota.',
      ...(picked ? ['', ...rows(ctx, [['Would use', who]])] : []),
      '',
      '  Turn it on: `friday agent on learning`',
    ];
  }
  const s = jobState(ctx);
  const p = plan(ctx, cfg);
  const perDay = Math.min(cfg.job.callsPerDay, cfg.job.callsPerRun * Math.floor((24 * 60) / Math.max(cfg.job.every, 1)));
  const avg = p.queue.length ? Math.max(1, Math.floor(cfg.job.maxChars / (p.queue.reduce((n, q) => n + q.chars, 0) / p.queue.length))) : 1;
  const days = Math.ceil(p.queue.length / Math.max(1, Math.min(avg, 8) * perDay));
  const reach = cfg.job.backfillDays === 'all' ? 'all of them' : cfg.job.backfillDays ? `the last ${cfg.job.backfillDays} days` : `since ${(cfg.job.liveFrom ?? ctx.now().toISOString()).slice(0, 10)}`;
  const chats = [`${s.distilled.toLocaleString('en-US')} read`, `${p.queue.length.toLocaleString('en-US')} waiting${p.queue.length && jobRunners(ctx, cfg).length ? ` (about ${plural(days, 'day')})` : ''}`];
  if (p.skipped) chats.push(`${p.skipped.toLocaleString('en-US')} too short to learn from`);
  if (p.parked) chats.push(`${p.parked} set aside after ${PARK_AFTER} unusable answers`);
  const toReview = proposals(ctx).length;
  const facts: Array<[string, string]> = [
    ['Done by', cfg.job.runners.length > 1 && cfg.job.order === 'take-turns' ? `${who}, taking turns` : who],
    ['Last run', ago(ctx, s.lastRun)],
    ['Today', `${callsToday(ctx)} of ${plural(cfg.job.callsPerDay, 'model call')}`],
    ['Chats', chats.join(', ')],
    ['Reads', reach],
  ];
  if (p.projects.length) facts.push(['Next', `${p.projects.slice(0, 4).map((x) => `${x.name} (${x.pending})`).join(', ')}${p.projects.length > 4 ? ` and ${p.projects.length - 4} more` : ''}`]);
  if (toReview) facts.push(['For you', `${plural(toReview, 'rule')} to keep or drop: \`friday review\``]);
  return [
    title(ctx, 'Background learning', `on, every ${plural(cfg.job.every, 'minute')}`),
    ...rows(ctx, facts),
    ...(s.lastError ? [`  ! Last problem: ${s.lastError}`] : []),
    ...(picked ? [] : ['  ! No model is called until you pick a harness: `friday agent update learning`']),
  ];
}

/** Model calls made today, by all background work. */
export function callsToday(ctx: Ctx): number {
  const s = jobState(ctx);
  return s.day === dayKey(ctx.now()) ? (s.calls ?? 0) : 0;
}
