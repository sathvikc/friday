import path from 'node:path';
import type { Call, Handler } from '../ui/args.js';
import { type Ctx, FridayError } from '../lib/context.js';
import { type Config, loadConfig, saveConfig } from '../home/config.js';
import { getHarness, harnessName, loadHarnesses } from '../harnesses/registry.js';
import { addSchedules, appName } from '../background/app-schedule.js';
import { activityLines, describeActivity, pollActivity } from '../background/activity.js';
import { type CuratorRun, describeCurator, restoreItem, runCurator, setPinned } from '../background/curator.js';
import { doctor } from '../app/doctor.js';
import { findCli, howToInstall } from '../harnesses/clis.js';
import { readText, removePath } from '../lib/fsx.js';
import { gitCommit } from '../lib/git.js';
import { answerFile, finishJob, nextJob } from '../background/handout.js';
import { sayHello } from '../harnesses/hello.js';
import { describeJob, releaseLock, runJob, takeLock } from '../background/job.js';
import { checkRunner, describeRunner, modelRows, modelsFor } from '../harnesses/models.js';
import { getProgram, loadPrograms, noteOutcome, runProgram, runPrograms, setEnabled } from '../background/programs.js';
import { digestLines, markDone } from '../background/digest.js';
import { confirm } from '../ui/prompts.js';
import { chatRunners, doneBy, jobState, type JobRunner, jobRunners, runnerCtx, saveFails, suggestedRunners } from '../background/runner.js';
import { applySchedule, detachRound, noteRound, scheduleProblem } from '../background/schedule.js';
import { askBackfill, BACKFILL_DAYS, parseBackfill, pickRunners } from '../app/setup.js';
import { keptReplies, settle } from '../memory/review.js';
import { statusLines } from '../app/status.js';
import { buildQueuedTools } from '../tools/toolqueue.js';
import { appSchedule, heldNow } from '../background/tickets.js';
import { ago, list, plural, style, title } from '../ui/ui.js';
import { filesWritten } from './build.js';
import { goneFromFriday, tellOnce } from '../home/gone.js';
import { afterChange, findTool, parseRunner } from './shared.js';

/**
 * What runs when nobody asks: `friday status`, `doctor`, `job` and a round itself, `models`, `activity`, `digest`
 * and `curator`.
 */

const status: Handler = (c) => {
  for (const l of statusLines(c.ctx, loadConfig(c.ctx))) c.say(l);
  return 0;
};

const check: Handler = (c) => {
  if (c.flag('files')) return filesWritten(c);
  const r = doctor(c.ctx, loadConfig(c.ctx));
  for (const l of r.lines) c.say(l);
  return r.problems ? 1 : 0;
};

// ---------- the background job ----------

const names = (ctx: Ctx, runners: JobRunner[], order: Config['job']['order']) =>
  runners.map((r) => describeRunner(r, harnessName(ctx, r.tool))).join(order === 'take-turns' ? ' and ' : ', then ');

/** Keep who does background work, saying what looks off: a tool's own list of models can lag, so it isn't an error. */
function useRunners(c: Call, cfg: Config, runners: JobRunner[], order: Config['job']['order']): void {
  for (const r of runners.filter((x) => !x.via)) {
    const a = getHarness(c.ctx, r.tool);
    if (!findCli(c.ctx, a, true)) {
      c.say(`! ${howToInstall(c.ctx, a)}`);
      continue;
    }
    const problem = checkRunner(modelsFor(c.ctx, cfg, getHarness(c.ctx, r.tool)), r);
    if (problem) c.say(`! ${problem}. Friday will try it anyway; \`friday harness models ${r.tool}\` lists the names.`);
  }
  cfg.job.runners = runners;
  cfg.job.order = order;
  c.say(`✓ Background work: ${names(c.ctx, runners, order)}${runners.length > 1 && order === 'take-turns' ? ', taking turns' : ''}`);
}

async function pick(c: Call, cfg: Config): Promise<boolean> {
  const tools = loadHarnesses(c.ctx).filter((a) => cfg.harnesses.includes(a.id));
  if (!tools.length) throw new FridayError("Friday isn't in any harness yet: `friday install`");
  if (!c.ctx.interactive) {
    const here = tools.filter((a) => findCli(c.ctx, a, true));
    if (!here.length) throw new FridayError(`${tools.map((a) => howToInstall(c.ctx, a)).join('\n')}\nOr without a command, in a chat when you ask: \`friday agent update learning --with ${tools[0]!.id}/chat\``);
    const s = suggestedRunners(c.ctx, here.map((a) => a.id)).map((r) => [r.tool, r.model, r.tier ?? r.effort].filter(Boolean).join('/'));
    throw new FridayError(`Say who does it: \`friday agent update learning --with ${s[0]}\`\n${s.length > 1 ? `Also possible here: ${s.slice(1).join(', ')}\n` : ''}Model names: \`friday harness models\``);
  }
  const r = await pickRunners(c.ctx, cfg, tools);
  if (!r.runners.length) {
    c.say('Background learning stays off. Set it up any time with `friday agent on learning`.');
    return false;
  }
  c.say();
  useRunners(c, cfg, r.runners, r.order);
  return true;
}

function saveJob(c: Call, cfg: Config, backfill?: number | 'all'): void {
  if (!c.ctx.dryRun) saveConfig(c.ctx, cfg);
  const s = applySchedule(c.ctx, cfg, backfill);
  if (s.manual) c.say(scheduleProblem(s));
  if (cfg.git && !c.ctx.dryRun) gitCommit(c.ctx, 'friday: background learning');
}

const job: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  switch (c.part(['status', 'on', 'off', 'use', 'test', 'run', 'next', 'done'], 'status')) {
    // Asked by a chat that catches up, or by a schedule in an app; the answers are for its AI.
    case 'next': {
      const r = nextJob(ctx, cfg, { ...(c.pos[1] ? { id: c.pos[1], part: Number(c.pos[2]) || 1 } : {}), scheduled: c.flag('scheduled') });
      c.out(r.text);
      return r.ok ? 0 : 1;
    }
    case 'done': {
      if (!c.pos[1]) return c.usage('Give the id from the end of the last part.');
      const file = c.str('file');
      const answer = file ? readText(path.resolve(ctx.cwd, file)) : c.as('job', ...c.pos.slice(2)).text();
      if (answer === null) throw new FridayError(`There's no file ${file}.`);
      if (file && path.resolve(ctx.cwd, file) === answerFile(ctx, c.pos[1])) removePath(ctx, answerFile(ctx, c.pos[1]));
      const r = finishJob(ctx, cfg, c.pos[1], answer);
      if (r.changed) afterChange(ctx, cfg, 'friday: learned in a catch-up');
      c.out(r.text);
      return r.ok ? 0 : 1;
    }
    case 'status':
      for (const l of describeJob(ctx, cfg)) c.say(l);
      if (cfg.job.enabled) c.say('\nChange it: `friday agent update learning`, `friday agent off learning`. Limits: `friday config`');
      return 0;
    case 'off':
      cfg.job.enabled = false;
      saveJob(c, cfg);
      c.say('✓ Background learning is off. What it learned stays. Back on: `friday agent on learning`');
      return 0;
    case 'on': {
      const given = c.str('backfill');
      let backfill = given === undefined ? undefined : (parseBackfill(given) ?? c.usage(`--backfill takes a number of days or "all", not "${given}".`));
      if (!doneBy(ctx, cfg) && !(await pick(c, cfg))) return 0;
      if (backfill === undefined && !cfg.job.liveFrom && ctx.interactive) backfill = await askBackfill(ctx, BACKFILL_DAYS);
      cfg.job.enabled = true;
      saveJob(c, cfg, backfill);
      const reach = cfg.job.backfillDays === 'all' ? 'all your chats' : cfg.job.backfillDays ? `chats from the last ${plural(cfg.job.backfillDays, 'day')} on` : 'chats from now on';
      c.say(`✓ Background learning is on: ${jobRunners(ctx, cfg).length ? `every ${plural(cfg.job.every, 'minute')}, with ` : ''}${names(ctx, cfg.job.runners, cfg.job.order)}, reading ${reach}`);
      c.say(`  At most ${plural(cfg.job.callsPerDay, 'model call')} a day. See how it goes: \`friday job\``);
      await addSchedules(ctx, cfg);
      return 0;
    }
    case 'test': {
      const runners = jobRunners(ctx, cfg);
      if (!doneBy(ctx, cfg)) throw new FridayError('No harness is picked for background work: `friday agent update learning`');
      for (const r of chatRunners(ctx, cfg)) {
        const last = appSchedule(ctx, r.tool).asked;
        c.say(r.via === 'chat' ? `  · ${r.harness.name}: say "catch up with Friday" in a chat there. The first job is the test` : last ? `  ✓ ${appName(r.harness)} last asked for a job ${ago(ctx, last)}` : `  ! ${appName(r.harness)} hasn't asked for a job yet`);
      }
      const failed = runners.map(({ harness, ...r }) => sayHello(ctx, cfg, harness, r)).filter((h) => !h.ok);
      for (const h of failed) c.say(`  ! ${h.why}`);
      return failed.length ? 1 : 0;
    }
    case 'use': {
      const typed = c.pos.slice(1).flatMap((x) => x.split(',')).filter((x) => x.trim());
      if (c.flag('take-turns') && c.flag('in-order')) return c.usage('Pick one: --take-turns or --in-order.');
      const order = c.flag('take-turns') ? 'take-turns' : c.flag('in-order') ? 'in-order' : cfg.job.order;
      if (typed.length) useRunners(c, cfg, typed.map((x) => parseRunner(ctx, cfg, x)), order);
      else if ((c.flag('take-turns') || c.flag('in-order')) && cfg.job.runners.length) useRunners(c, cfg, cfg.job.runners, order);
      else if (!(await pick(c, cfg))) return 0;
      if (!cfg.job.enabled && ctx.interactive && (await confirm(ctx, 'Background learning is off. Turn it on?', true))) cfg.job.enabled = true;
      saveJob(c, cfg);
      if (typed.length) c.say('  See if it works: `friday agent test`');
      await addSchedules(ctx, cfg);
      if (!cfg.job.enabled) c.say('  Background learning is still off: `friday agent on learning`');
      return 0;
    }
    default:
      return runAll(c, cfg);
  }
};

/** One round of everything that runs in the background, each part on its own: one that fails doesn't stop the next. */
async function runAll(c: Call, cfg: Config): Promise<number> {
  const { ctx } = c;
  const scheduled = c.flag('scheduled');
  if (ctx.dryRun) {
    for (const l of describeJob(ctx, cfg)) c.say(l);
    return 0;
  }
  if (ctx.interactive && !scheduled && !doneBy(ctx, cfg)) {
    if (!(await pick(c, cfg))) return 0;
    saveConfig(ctx, cfg);
  }
  if (c.flag('detach')) {
    detachRound(ctx);
    if (!scheduled) c.say('✓ Started a background round. `friday agent show learning` shows how it goes.');
    return 0;
  }
  if (!takeLock(ctx, 'run')) {
    c.say('A background round is already running. `friday agent show learning` shows how it goes.');
    return 0;
  }
  noteRound(ctx);
  let failed = false;
  const part = async (name: string, work: () => unknown) => {
    try {
      await work();
    } catch (e) {
      failed = true;
      c.say(`  ✗ ${name}: ${(e as Error).message}`);
    }
  };
  if (scheduled) c.say(`\n${ctx.now().toISOString()}`);
  else c.say(title(ctx, 'Background round'));
  try {
    await part('Activity', () => {
      const a = pollActivity(ctx, cfg);
      if (a.polled) c.say(`  ✓ Activity: ${plural(a.logged, 'new event')} in ${plural(a.items, 'item')}`);
      for (const [k, v] of Object.entries(a.errors)) c.say(`  ! ${k}: ${v}`);
      // An agent's own line below says why it stopped.
      for (const g of goneFromFriday(ctx, cfg)) if (tellOnce(ctx, g) && g.key.startsWith('gone:activity.')) c.say(`  ! ${g.text}`);
    });
    await part('Agents', () => {
      for (const r of runPrograms(ctx, cfg).filter((x) => x.ran || x.error)) {
        if (r.waits) c.say(`  · ${r.name}: ${r.waits}`);
        else if (r.ran && (!r.error || r.raised.length)) c.say(`  ✓ ${r.name}${r.late ? ', late' : ''}: ${r.raised.length ? `found ${plural(r.raised.length, 'thing')}` : 'nothing new'}${r.resolved ? `, ${r.resolved} solved` : ''}${r.prepared ? `, ${plural(r.prepared, 'plan')} ready` : ''}`);
        if (!r.error) continue;
        failed = true;
        c.say(`  ! ${r.name}: ${r.error}`);
      }
    });
    // A schedule that is there only for programs or activity makes no model call of its own.
    if (cfg.job.enabled || !scheduled) {
      await part('Tools', () => {
        const b = buildQueuedTools(ctx, cfg);
        if (b.drafted.length) c.say(`  ✓ Tools drafted: ${list(b.drafted)}. Look at them: \`friday tool queue\``);
        if (b.blocked.length) c.say(`  ! Couldn't draft ${list(b.blocked)}`);
        if (b.error) c.say(`  ! ${b.error}`);
      });
      await part('Review', () => {
        // Words wait for a chat when there is no command to ask.
        const kept = jobRunners(ctx, cfg).length && !heldNow(ctx).has('review') ? keptReplies(ctx) : [];
        if (!kept.length) return;
        const r = settle(ctx, cfg, [], kept);
        for (const k of r.kept) c.say(`  ✓ Kept as you said: ${k.text}`);
        for (const d of r.dropped) c.say(`  ✓ Dropped as you said: ${d}`);
        for (const u of r.unsure) c.say(`  · Asked again in \`friday review\`: ${u.reply.p.text}`);
        if (r.waits) c.say(`  ! ${r.waits}`);
        if (r.kept.length || r.dropped.length || r.unsure.length) afterChange(ctx, cfg, 'friday: review, in your words');
      });
      await part('Learning', () => {
        const before = jobState(ctx);
        const s = runJob(ctx, cfg, { limit: c.str('limit') ? Number(c.str('limit')) : undefined });
        c.say(`  ✓ Learning: ${plural(s.distilled, 'chat')} read so far, ${s.pending.toLocaleString('en-US')} to go${s.pending && !jobRunners(ctx, cfg).length && doneBy(ctx, cfg) ? '. Say "catch up with Friday" in any chat to have them read' : ''}`);
        if (s.learned?.length) {
          c.say(`  ✓ New: ${plural(s.learned.length, 'thing')}`);
          for (const l of s.learned) c.say(`    - ${l.text}`);
          afterChange(ctx, cfg, 'friday: learned from chats');
        }
        if (!s.resting) saveFails(ctx, noteOutcome(ctx, { key: 'learning', label: 'learning from your chats', look: 'friday agent show learning', after: 12 }, before.fails ?? 0, s.distilled > before.distilled ? undefined : s.lastError));
        if (s.lastError) {
          failed = true;
          c.say(`  ! ${s.lastError}`);
        }
      });
      await part('Curator', () => {
        const r = runCurator(ctx, cfg);
        if (r.ran) tidied(c, cfg, r);
      });
    }
    return failed ? 1 : 0;
  } finally {
    releaseLock(ctx, 'run');
  }
}

const models: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const tools = c.pos.length ? c.pos.map((x) => findTool(ctx, x)) : loadHarnesses(ctx).filter((a) => a.headless && cfg.harnesses.includes(a.id));
  if (!tools.length) {
    c.say('None of your harnesses can work in the background, so there are no models to pick. `friday harness add` adds one that can.');
    return 0;
  }
  const rctx = runnerCtx(ctx, cfg);
  const all = tools.map((harness) => {
    const here = !!harness.headless && !!findCli(rctx, harness, true);
    return { harness, here, models: here ? modelsFor(ctx, cfg, harness, { refresh: c.flag('refresh') }) : [] };
  });
  if (c.flag('json')) {
    c.out(JSON.stringify(Object.fromEntries(all.map((x) => [x.harness.id, x.models])), null, 2));
    return 0;
  }
  const usable: string[] = [];
  all.forEach(({ harness, here, models: known }, i) => {
    if (i) c.say();
    c.say(title(ctx, harness.name));
    if (!here) {
      c.say(`  ! ${harness.headless ? howToInstall(ctx, harness) : "It can't work in the background."}`);
      return;
    }
    const rec = harness.headless!.recommended;
    usable.push([harness.id, rec?.model, rec?.tier ?? rec?.effort].filter(Boolean).join('/'));
    if (rec) c.say(`  Suggested for background work: ${[rec.model, rec.tier && `${rec.tier} tier`, rec.effort && `${rec.effort} effort`].filter(Boolean).join(', ')}`);
    if (harness.models?.find) c.say(`  To see them in ${harness.name} itself: ${harness.models.find}`);
    if (known.length) {
      c.say();
      for (const l of modelRows(ctx, known)) c.say(l);
    } else c.say("  It doesn't list its models to Friday. Leave the model out to use its default.");
  });
  if (usable.length) c.say(`\nPick for background work: \`friday agent update learning --with ${usable[0]}\`\nPrices are per million tokens.`);
  return 0;
};

// ---------- programs, digest, activity ----------

const activity: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['log', 'poll', 'status'], 'log');
  if (part === 'poll') {
    const a = pollActivity(ctx, cfg, { force: true });
    c.say(`✓ ${plural(a.logged, 'new event')} in ${plural(a.items, 'item')}`);
    for (const [k, v] of Object.entries(a.errors)) c.say(`! ${k}: ${v}`);
    return Object.keys(a.errors).length ? 1 : 0;
  }
  const lines = part === 'log' ? activityLines(ctx, Number(c.str('days') ?? 7)) : [];
  if (!lines.length) for (const l of describeActivity(ctx, cfg)) c.say(l);
  for (const l of lines) c.out(l);
  return 0;
};

const program: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['run', 'on', 'off'], 'run');
  if (!c.pos[1]) return c.usage('Name the agent.');
  const p = getProgram(ctx, c.pos[1]);
  if (part !== 'run') {
    setEnabled(ctx, p, part === 'on');
    if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: agent ${p.name} ${part}`);
    const s = applySchedule(ctx, cfg);
    c.say(`✓ ${p.name} is ${part}${part === 'on' && p.then === 'prepare' ? ". It uses model calls from background learning's daily limit." : ''}`);
    if (s.manual) c.say(scheduleProblem(s));
    return 0;
  }
  // The check reads what the last look at the sources found, so look first.
  pollActivity(ctx, cfg, { force: true });
  if (!takeLock(ctx, 'run')) throw new FridayError('A background round is running. Try again when it ends.');
  let r: ReturnType<typeof runProgram>;
  try {
    r = runProgram(ctx, cfg, p, { force: true });
  } finally {
    releaseLock(ctx, 'run');
  }
  if (r.error) c.say(`! ${r.error}`);
  else if (r.waits) c.say(`· ${r.waits}`);
  if ((!r.error && !r.waits) || r.raised.length) c.say(r.raised.length ? `✓ Found ${plural(r.raised.length, 'thing')}:` : `✓ Nothing new${r.resolved ? `, ${r.resolved} solved` : ''}`);
  for (const t of r.raised) c.say(`  - ${t}`);
  if (cfg.git && (r.raised.length || r.resolved)) gitCommit(ctx, `friday: agent ${p.name}`);
  return r.error ? 1 : 0;
};

const digest: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  if (c.part(['list', 'done'], 'list') === 'done') {
    const ns = c.numbers(1);
    if (!ns.length) return c.usage('Give the numbers `friday review` shows.');
    const done = markDone(ctx, ns);
    for (const t of done) c.say(`✓ ${t}`);
    if (!done.length) c.say('Nothing open has that number.');
    if (cfg.git && done.length && !ctx.dryRun) gitCommit(ctx, 'friday: digest done');
    return 0;
  }
  const lines = digestLines(ctx).filter((l) => c.flag('all') || !l.done);
  c.say(title(ctx, 'Found', 'by your background agents'));
  if (!lines.length) c.say(loadPrograms(ctx).some((p) => p.enabled) ? '  Nothing waits for you.' : '  Nothing yet. This fills up once an agent of yours is on: `friday agent`');
  let day = '';
  for (const l of lines) {
    if (l.day !== day) c.say(`\n  ${style(ctx, 'dim', (day = l.day))}`);
    c.say(`  ${String(l.n).padStart(2)}. ${l.done ? '✓ ' : ''}${l.text}`);
  }
  if (lines.some((l) => !l.done)) c.say('\nHandled some? `friday digest done 1,2`');
  return 0;
};

// ---------- curator ----------

function tidied(c: Call, cfg: Config, r: CuratorRun): void {
  const { ctx } = c;
  if (r.archived.length) c.say(`  ✓ Set aside, unused: ${list(r.archived)}`);
  for (const m of r.merged) c.say(`  ✓ ${list(m.fold)} joined into ${m.keep}`);
  if (r.stale.length) c.say(`  · Unused for a while: ${list(r.stale)}`);
  if (r.error) c.say(`  ! ${r.error}`);
  if (!r.archived.length && !r.merged.length && !r.stale.length && !r.error) c.say('  ✓ Nothing to tidy');
  if (r.archived.length || r.merged.length) afterChange(ctx, cfg, 'friday: tidy');
  else if (cfg.git && !ctx.dryRun && r.stale.length) gitCommit(ctx, 'friday: tidy');
}

const curator: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['status', 'run', 'restore', 'pin', 'unpin'], 'status');
  if (part === 'status') {
    for (const l of describeCurator(ctx, cfg)) c.say(l);
    return 0;
  }
  if (part === 'run') {
    if (!takeLock(ctx, 'run')) throw new FridayError('A background round is running. Try again when it ends.');
    try {
      c.say(title(ctx, 'Tidying'));
      tidied(c, cfg, runCurator(ctx, cfg, { force: true }));
    } finally {
      releaseLock(ctx, 'run');
    }
    return 0;
  }
  const name = c.pos[1];
  if (!name) return c.usage('Name the skill, tool or topic.');
  if (part === 'restore') {
    const r = restoreItem(ctx, name);
    afterChange(ctx, cfg, `friday: restore ${r.kind} ${name}`);
    c.say(`✓ ${name} is back (${r.kind})`);
    return 0;
  }
  setPinned(cfg, name, part === 'pin');
  if (!ctx.dryRun) saveConfig(ctx, cfg);
  if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: curator ${part} ${name}`);
  c.say(part === 'pin' ? `✓ ${name} is never set aside now` : `✓ ${name} can be set aside again`);
  return 0;
};

export const backgroundCommands: Record<string, Handler> = { status, doctor: check, job, models, activity, program, digest, curator };
