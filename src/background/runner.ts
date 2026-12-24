import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError, pretty } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { describeRunner } from '../harnesses/models.js';
import { findCli } from '../harnesses/clis.js';
import { readJson, readText, resolveCmdShim, writeText } from '../lib/fsx.js';
import { dayKey, timeKey } from '../memory/memory.js';
import { loadHarnesses } from '../harnesses/registry.js';
import type { HarnessSpec } from '../harnesses/types.js';

/**
 * Asking a model in the background: which of the user's tools does it (`job.runners`), running it headless,
 * and counting the call against the day's budget. Every background call goes through `askRunners`, so
 * distilling, tool drafts, prepared plans and the curator all follow the user's choice the same way.
 */

/** A tool with its model and setting, as the user picked it in `job.runners`. */
export type JobRunner = Config['job']['runners'][number];
export type ReadyRunner = JobRunner & { harness: HarnessSpec };

/** The setting Friday suggests for each installed harness that can work in the background: its cheapest capable one. */
export function suggestedRunners(ctx: Ctx, harnesses: string[]): JobRunner[] {
  return loadHarnesses(ctx)
    .filter((a) => harnesses.includes(a.id) && a.headless)
    .map((a) => ({ tool: a.id, ...a.headless!.recommended }));
}

/** Who does it without a command: the app on a schedule of its own, or a chat the user asks to catch up. */
export type ChatRunner = JobRunner & { via: 'schedule' | 'chat'; harness: HarnessSpec };

export function chatRunners(ctx: Ctx, cfg: Config): ChatRunner[] {
  const all = loadHarnesses(ctx);
  return cfg.job.runners.flatMap((r) => {
    const harness = r.via && all.find((a) => a.id === r.tool);
    return harness ? [{ ...r, via: r.via!, harness }] : [];
  });
}

/** Who does background work, in words; nothing when the user hasn't picked. */
export function doneBy(ctx: Ctx, cfg: Config): string | undefined {
  const all = loadHarnesses(ctx);
  const names = cfg.job.runners.flatMap((r) => {
    const a = all.find((x) => x.id === r.tool);
    return a && (r.via || a.headless) ? [describeRunner(r, a.name)] : [];
  });
  return names.length ? names.join(cfg.job.order === 'take-turns' ? ' and ' : ', then ') : undefined;
}

/** The tools the user picked for background work that Friday can run itself, in order. Empty until they pick: Friday never picks for them. */
export function jobRunners(ctx: Ctx, cfg: Config): ReadyRunner[] {
  const all = loadHarnesses(ctx);
  return cfg.job.runners.filter((r) => !r.via).flatMap((r) => {
    const harness = all.find((a) => a.id === r.tool && a.headless);
    if (!harness) return [];
    // A routing tier the tool no longer offers (Copilot retired `efficiency`) falls back to the recommended one,
    // so a saved runner doesn't fail every run.
    const router = harness.models?.known?.find((m) => m.id === r.model && m.router);
    const tier = r.tier && router?.tiers && !router.tiers.includes(r.tier) ? (harness.headless!.recommended?.tier ?? r.tier) : r.tier;
    return [{ ...r, ...(tier ? { tier } : {}), harness }];
  });
}

export type Runner = (ctx: Ctx, harness: HarnessSpec, prompt: string, choice?: Omit<JobRunner, 'tool'>) => string;

/** Windows caps a command line at 32,767 characters; a prompt passed as an argument must fit. */
const ARG_PROMPT_MAX_WIN32 = 30_000;

/** A prompt longer than the tool can take: the batch's fault, not the tool's. */
class PromptTooLong extends FridayError {}

/** How long one headless run may take: 3 minutes, or FRIDAY_RUNNER_TIMEOUT seconds. */
function runnerTimeout(ctx: Ctx): number {
  const s = Number(ctx.env.FRIDAY_RUNNER_TIMEOUT);
  return (Number.isFinite(s) && s > 0 ? s : 180) * 1000;
}

/** The tool couldn't be started at all (not on PATH): no model was called, so no call is counted. */
class ToolMissing extends FridayError {}

/**
 * The context background work runs tools in. Schedulers start jobs with a bare PATH, so the PATH captured when
 * the job was set up comes first; the current one follows, so a run started from a terminal still finds a tool
 * installed since.
 */
export function runnerCtx(ctx: Ctx, cfg: Config): Ctx {
  const now = ctx.env.PATH ?? ctx.env.Path ?? '';
  const saved = cfg.job.path ?? '';
  if (!saved) return ctx;
  const dirs = [...new Set([...saved.split(path.delimiter), ...now.split(path.delimiter)].filter(Boolean))];
  return { ...ctx, env: { ...ctx.env, PATH: dirs.join(path.delimiter) } };
}

/** The longest prompt this harness can take here, when it takes the prompt as an argument on Windows; else none. */
export function promptLimit(ctx: Ctx, harness: HarnessSpec): number | undefined {
  return ctx.platform === 'win32' && harness.headless?.argv.includes('{prompt}') ? ARG_PROMPT_MAX_WIN32 : undefined;
}

/**
 * What a harness sets for the commands of one chat. A round started from that chat would pass it on, and the harness
 * it runs would take itself for a part of the chat (Claude Code refuses to start inside another Claude Code).
 */
const CHAT_ENV = /^(CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SSE_PORT|SESSION_ID)|CLAUDE_(PROJECT_DIR|ENV_FILE)|AI_AGENT|CODEX_(THREAD_ID|SANDBOX.*)|DEVIN_PROJECT_DIR|COPILOT_(AGENT_SESSION_ID|CLI|CLI_VERSION|PROJECT_DIR))$/;

export function headlessEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(env).filter(([k]) => !CHAT_ENV.test(k))), FRIDAY_INTERNAL: '1' };
}

/**
 * Run the tool headless from an empty folder (no repo instructions load). The prompt goes on stdin, unless the
 * argv takes `{prompt}` (as an argument) or `{promptFile}` (the path of a file holding it).
 */
export const runHeadless: Runner = (ctx, harness, prompt, choice = {}) => {
  const spec = harness.headless!;
  const inline = spec.argv.includes('{prompt}');
  const limit = promptLimit(ctx, harness);
  if (inline && limit !== undefined && prompt.length > limit) {
    throw new PromptTooLong(`the prompt is too long to pass to ${harness.name} on Windows`);
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-job-'));
  const out = path.join(work, 'answer.txt');
  const promptFile = path.join(work, 'prompt.txt');
  const viaFile = spec.argv.some((a) => a.includes('{promptFile}'));
  try {
    if (viaFile) fs.writeFileSync(promptFile, prompt, 'utf8');
    const extra = [
      ...(choice.model && spec.model ? spec.model : []),
      ...(choice.effort && spec.effort ? spec.effort : []),
      ...(choice.tier && spec.tier ? spec.tier : []),
    ];
    const fill = (a: string) =>
      a === '{prompt}' ? prompt : a.replace('{promptFile}', promptFile).replace('{out}', out).replace('{model}', choice.model ?? '').replace('{effort}', choice.effort ?? '').replace('{tier}', choice.tier ?? '');
    const bin = findCli(ctx, harness);
    if (!bin) throw new ToolMissing(`${spec.argv[0]} isn't on PATH for the background job.`);
    // Never through a shell: the prompt is text from the user's sessions. A Windows shim is run as what it wraps.
    let command = bin;
    let first: string[] = [];
    if (/\.(cmd|bat)$/i.test(bin)) {
      const target = resolveCmdShim(bin);
      if (!target) throw new ToolMissing(`${pretty(bin, ctx)} is a script that only runs through a shell, and the job never passes session text through one`);
      command = target.command;
      first = target.prefix;
    }
    const limit = runnerTimeout(ctx);
    // Said before the wait, so a run from a terminal doesn't look frozen.
    ctx.out(`  ${harness.name}${choice.model ? ` (${[choice.model, choice.tier, choice.effort].filter(Boolean).join(', ')})` : ''} is working on it, up to ${Math.round(limit / 60_000)} min…`);
    const start = (argv: string[]) => spawnSync(command, [...first, ...[...argv, ...extra].map(fill).slice(1)], {
      cwd: work,
      input: inline || viaFile ? '' : prompt,
      encoding: 'utf8',
      timeout: limit,
      killSignal: 'SIGKILL',
      maxBuffer: 16 * 1024 * 1024,
      env: headlessEnv(ctx.env),
      windowsHide: true,
    });
    let r = start(spec.argv);
    // Refused before any model was asked, so this is still one call.
    if (r.status !== 0 && spec.older && `${r.stdout ?? ''}${r.stderr ?? ''}`.includes(spec.older.says)) r = start(spec.older.argv);
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
      throw new FridayError(`${harness.name} didn't answer within ${Math.round(limit / 60_000)} min, so it was stopped (a headless run can wait on a permission prompt nobody sees)`);
    }
    if (r.status !== 0) {
      // Some say what went wrong on stdout (Claude Code: "Not logged in"), others on stderr.
      const tail = (t: string | undefined) => (t ?? '').trim().split('\n').slice(-3).join(' ').slice(-300);
      throw new FridayError(`${harness.name} exited ${r.status ?? r.signal}: ${[tail(r.stdout), tail(r.stderr), r.error?.message].filter(Boolean).join(' · ')}`);
    }
    return spec.argv.some((a) => a.includes('{out}')) ? (readText(out) ?? '') : (r.stdout ?? '');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};


// ---------- the day's budget ----------

export interface JobState {
  lastRun?: string;
  lastError?: string;
  /** Sessions distilled so far. */
  distilled: number;
  pending: number;
  skipped?: number;
  /** Sessions set aside after repeated unusable answers (see `PARK_AFTER`). */
  parked?: number;
  /** Runner (tool/model) that answered last. */
  tool?: string;
  /** Model calls made today, for `callsPerDay`. */
  day?: string;
  calls?: number;
  /** Rounds in a row in which nothing could be learned because something went wrong. */
  fails?: number;
}

const stateFile = (ctx: Ctx) => path.join(ctx.fridayHome, '.cache', 'job.json');

export function jobState(ctx: Ctx): JobState {
  return readJson<JobState>(stateFile(ctx), { distilled: 0, pending: 0 });
}

/** Change a few parts of it. */
export function saveJobState(ctx: Ctx, change: Partial<JobState>): void {
  writeText(ctx, stateFile(ctx), `${JSON.stringify({ ...jobState(ctx), ...change }, null, 2)}\n`);
}

/** Remember how many rounds in a row went wrong. */
export function saveFails(ctx: Ctx, fails: number): void {
  if ((jobState(ctx).fails ?? 0) !== fails) saveJobState(ctx, { fails });
}

/** Count one model call against today's budget (`callsPerDay`), shared by distillation and programs. False when spent. */
export function spendCall(ctx: Ctx, cfg: Config): boolean {
  const state = jobState(ctx);
  const today = dayKey(ctx.now());
  if (state.day !== today) {
    state.day = today;
    state.calls = 0;
  }
  if ((state.calls ?? 0) >= cfg.job.callsPerDay) return false;
  state.calls = (state.calls ?? 0) + 1;
  writeText(ctx, stateFile(ctx), `${JSON.stringify(state, null, 2)}\n`);
  return true;
}

/** Give back a call counted by `spendCall` when no tool could be started, so a missing tool doesn't use up the day. */
function refundCall(ctx: Ctx): void {
  const state = jobState(ctx);
  if (state.day !== dayKey(ctx.now()) || !state.calls) return;
  state.calls -= 1;
  writeText(ctx, stateFile(ctx), `${JSON.stringify(state, null, 2)}\n`);
}


// ---------- asking ----------

export const runnerName = (r: JobRunner) => [r.tool, r.via, r.model, r.tier, r.effort].filter(Boolean).join('/');

export interface Asked<T> {
  /** The first answer that could be read; unset when none could. */
  value?: T;
  /** Which runner gave it. */
  by?: string;
  /** A tool was started, so the call counts. */
  started: boolean;
  /** A tool answered but not usably, or the prompt was too long for it: the prompt's problem, not the tool's. */
  unusable?: string;
  errors: string[];
  /** Nothing but quota stood in the way: worth asking again later, and nobody's fault. */
  resting?: boolean;
}

// ---------- out of quota ----------

const QUOTA_RE = /\b(quota|rate.?limit|usage limit|too many requests|429|limit reached|hit your limit|out of credits|insufficient credits)\b/i;
/** How long a harness that said it is out of quota is left alone, so background work doesn't knock every 15 minutes. */
const REST_MS = 3_600_000;
const restFile = (ctx: Ctx) => path.join(ctx.fridayHome, '.cache', 'resting.json');

interface Rest {
  until: string;
  why: string;
}

/** Who rests, until when, and what it said. */
function resting(ctx: Ctx): Record<string, Rest> {
  const now = ctx.now().toISOString();
  return Object.fromEntries(Object.entries(readJson<Record<string, Rest>>(restFile(ctx), {})).filter(([, r]) => r.until > now));
}

function rest(ctx: Ctx, r: JobRunner, until?: Rest): void {
  const all = resting(ctx);
  if (!until && !(runnerName(r) in all)) return;
  delete all[runnerName(r)];
  writeText(ctx, restFile(ctx), `${JSON.stringify({ ...all, ...(until ? { [runnerName(r)]: until } : {}) })}\n`);
}

/**
 * One background question, tried on each runner until an answer can be read. With `job.order` "take-turns" the
 * first to try moves on with every call of the day, so the work is spread over the tools; the others still step
 * in when it fails. `turn` is how many calls today came before.
 */
export function askRunners<T>(ctx: Ctx, cfg: Config, runners: ReadyRunner[], prompt: string, read: (answer: string) => T, opts: { run?: Runner; turn: number }): Asked<T> {
  const first = cfg.job.order === 'take-turns' ? opts.turn % runners.length : 0;
  const rctx = runnerCtx(ctx, cfg);
  const res: Asked<T> = { started: false, errors: [] };
  const rests = resting(ctx);
  let quota = 0;
  for (const r of [...runners.slice(first), ...runners.slice(0, first)]) {
    const now = rests[runnerName(r)];
    if (now) {
      quota++;
      res.errors.push(`${now.why}. I ask it again at ${timeKey(new Date(now.until))}`);
      continue;
    }
    let answer: string;
    try {
      answer = (opts.run ?? runHeadless)(rctx, r.harness, prompt, { model: r.model, effort: r.effort, tier: r.tier });
      res.started = true;
    } catch (e) {
      res.errors.push(`${describeRunner(r, r.harness.name)}: ${(e as Error).message}`);
      if (e instanceof PromptTooLong) res.unusable = res.errors.at(-1);
      else if (!(e instanceof ToolMissing)) res.started = true;
      if (QUOTA_RE.test((e as Error).message)) {
        quota++;
        rest(ctx, r, { until: new Date(ctx.now().getTime() + REST_MS).toISOString(), why: res.errors.at(-1)!.slice(0, 300) });
      }
      continue;
    }
    rest(ctx, r);
    try {
      return { ...res, value: read(answer), by: runnerName(r) };
    } catch (e) {
      res.unusable = `${describeRunner(r, r.harness.name)}: ${(e as Error).message}`;
      res.errors.push(res.unusable);
    }
  }
  if (quota === runners.length) res.resting = true;
  return res;
}

/** How a question is asked, for one that a chat may answer instead. `key` says which question it is. */
export type Ask = <T>(prompt: string, read: (answer: string) => T, key: string) => Asked<T> | null;

/** Ask nobody: the answer to one question is here, from a chat, and any other keeps waiting. */
export const given = (key: string, answer: string): Ask => (_prompt, read, k) => {
  if (k !== key) return waits();
  try {
    return { value: read(answer), started: true, errors: [] };
  } catch (e) {
    return { started: true, unusable: (e as Error).message, errors: [(e as Error).message] };
  }
};

/** Nobody can be asked now; a chat answers it when the user catches up, or the app on its schedule. */
export const waits = <T>(): Asked<T> => ({ started: false, resting: true, errors: ['waits until a chat catches up'] });

/** `askRunners` with the call taken from today's budget, and given back when no tool could be started. Null: spent. */
export function askOnBudget<T>(ctx: Ctx, cfg: Config, runners: ReadyRunner[], prompt: string, read: (answer: string) => T, run?: Runner): Asked<T> | null {
  if (!spendCall(ctx, cfg)) return null;
  const asked = askRunners(ctx, cfg, runners, prompt, read, { run, turn: jobState(ctx).calls! - 1 });
  if (!asked.started) refundCall(ctx);
  return asked;
}
