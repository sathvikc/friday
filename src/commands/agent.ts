import type { Call, Handler } from '../args.js';
import { type Ctx, FridayError, pretty } from '../context.js';
import { type Config, loadConfig } from '../config.js';
import { activitySources, activityState } from '../activity.js';
import { type AgentDraft, draftAgent, saveAgent } from '../agent-draft.js';
import { lastTidy } from '../curator.js';
import { callsToday } from '../job.js';
import { describeRunner } from '../models.js';
import { digestLines, getProgram, programState, type Program, readPrograms, schedule } from '../programs.js';
import { goneFromFriday } from '../gone.js';
import { jobRunners, jobState } from '../runner.js';
import { ago, list, plural, rows, style, table, title } from '../ui.js';
import { backgroundCommands } from './background.js';
import { setupCommands } from './setup.js';
import { afterChange, editFile, takeAway } from './shared.js';

/**
 * `friday agent`: everything that works in the background, with one set of verbs. Learning, the weekly tidy and the
 * activity log are agents Friday brings; the user's own are files in ~/.friday/programs. The older commands (`job`,
 * `program`, `curator`, `digest`, `activity`) still work, and this one hands over to them.
 */
const BUILT_IN = ['learning', 'tidy', 'activity'] as const;
type BuiltIn = (typeof BUILT_IN)[number];
const builtIn = (name: string | undefined): BuiltIn | undefined => BUILT_IN.find((b) => b === name);

const { job, curator, activity, digest } = backgroundCommands as Record<string, Handler>;

const state = (ctx: Ctx, on: boolean) => (on ? style(ctx, 'green', 'on') : style(ctx, 'dim', 'off'));

function listAgents(c: Call, cfg: Config): void {
  const { ctx } = c;
  const { programs, broken } = readPrograms(ctx);
  const st = programState(ctx);
  const gone = goneFromFriday(ctx, cfg);
  c.say(title(ctx, 'Agents', 'what works in the background'));
  const open = digestLines(ctx).filter((d) => !d.done);
  const own = programs.map((p) => [p.name, state(ctx, p.enabled), schedule(p), ago(ctx, st[p.name]?.lastRun), 'yours']);
  c.say();
  for (const l of table(ctx, ['Name', '', 'Runs', 'Last run', ''], [
    ['learning', state(ctx, cfg.job.enabled), `every ${plural(cfg.job.every, 'minute')}`, ago(ctx, jobState(ctx).lastRun), style(ctx, 'dim', 'learns from your chats')],
    ['tidy', state(ctx, cfg.curator.enabled), `every ${plural(cfg.curator.everyDays, 'day')}`, ago(ctx, lastTidy(ctx)), style(ctx, 'dim', 'sets aside what nobody uses')],
    ...(activitySources(cfg).length ? [['activity', state(ctx, cfg.activity.enabled), `every ${plural(cfg.activity.every, 'minute')}`, ago(ctx, activityState(ctx).lastPoll), style(ctx, 'dim', 'logs what your own tools report')]] : []),
    ...own,
  ])) c.say(l);
  for (const p of programs) if (st[p.name]?.lastError && !gone.some((g) => g.key === `gone:agent.${p.name}`)) c.say(`  ! ${p.name}: ${st[p.name]!.lastError}`);
  for (const g of gone) c.say(`  ! ${g.text}`);
  for (const b of broken) c.say(`  ! ${b.name} can't be read, so it doesn't run: ${b.error}`);
  const runners = jobRunners(ctx, cfg);
  c.say();
  for (const l of rows(ctx, [
    ['Done by', runners.length ? `${runners.map((r) => describeRunner(r, r.adapter.name)).join(cfg.job.order === 'take-turns' ? ' and ' : ', then ')}; ${callsToday(ctx)} of ${plural(cfg.job.callsPerDay, 'call')} today` : 'no harness picked yet: `friday agent update learning`'],
    ...(open.length ? [['Found', `${plural(open.length, 'thing')} for you: \`friday review\``] as [string, string]] : []),
  ])) c.say(l);
  c.say(own.length ? '\nMore about one: `friday agent show <name>`' : '\nMake your own: `friday agent add "every weekday at 8, remind me to plan the day"`');
}

function showProgram(c: Call, p: Program): void {
  const { ctx } = c;
  const st = programState(ctx)[p.name];
  c.say(title(ctx, p.name, p.enabled ? 'on' : 'off'));
  const looks = p.check === 'tool' ? `the tool ${p.tool}` : p.check === 'command' ? p.command!.join(' ') : p.check;
  const prepares = p.then === 'prepare';
  for (const l of rows(ctx, [
    ['Runs', schedule(p)],
    ...(looks
      ? [['Looks at', looks], ['Then', prepares ? 'has your harness prepare something for each item, for you to read' : 'tells you what it found']] as Array<[string, string]>
      : [[prepares ? 'Prepares' : 'Reminds you', p.options.title || p.name] as [string, string]]),
    ['Last run', ago(ctx, st?.lastRun)],
    ['File', pretty(p.file, ctx)],
  ])) c.say(l);
  if (st?.lastError) c.say(`  ! ${st.lastError}`);
  if (p.body) for (const l of ['', ...p.body.split('\n')]) c.say(l && `  ${l}`);
  const found = digestLines(ctx).filter((d) => d.text.startsWith(`${p.name}: `) && (!d.done || c.flag('all')));
  if (found.length) c.say(`\n${title(ctx, 'Found')}`);
  for (const d of found) c.say(`  ${d.done ? '✓' : '·'} ${d.day}  ${d.text.slice(p.name.length + 2)}`);
}

const words = (c: Call, from: number) => (c.pos[from] === '-' ? c.as('agent', '-').text() : c.pos.slice(from).join(' ')).trim();

/** Write or change one from a sentence, and show what came out. */
function written(c: Call, cfg: Config, what: string, current?: Program): number {
  const { ctx } = c;
  const d = draftAgent(ctx, cfg, what, current);
  if ('waits' in d || 'chat' in d) {
    c.say('waits' in d ? `! ${d.waits}.` : `This one needs a chat. ${d.chat}`);
    c.say(`Paste this into any of your harnesses, and it does it with you:\n\n      ${current ? `Change my Friday background agent ${current.name}: ${what}` : `Make me a Friday background agent: ${what}`}`);
    return 1;
  }
  const taken = !current && (builtIn(d.name) || readPrograms(ctx).programs.some((p) => p.name === d.name));
  const draft: AgentDraft = taken ? rename(ctx, d) : d;
  saveAgent(ctx, draft, current);
  afterChange(ctx, cfg, `friday: agent ${draft.name}`);
  c.say(`✓ ${current ? 'Changed' : 'Made'} ${draft.name}`);
  c.say();
  showProgram(c, getProgram(ctx, draft.name));
  c.say(draft.program.enabled ? '\nNot right? `friday undo`' : `\nIt's off until you turn it on: \`friday agent on ${draft.name}\`. Try it first: \`friday agent run ${draft.name}\`. Not right? \`friday agent update ${draft.name} "<what to change>"\``);
  return 0;
}

function rename(ctx: Ctx, d: AgentDraft): AgentDraft {
  const all = readPrograms(ctx).programs.map((p) => p.name);
  let n = 2;
  while (all.includes(`${d.name}-${n}`)) n++;
  const name = `${d.name}-${n}`;
  return { ...d, name, program: { ...d.program, name, file: d.program.file.replace(/[^/\\]+\.md$/, `${name}.md`) } };
}

export const agent: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['list', 'show', 'add', 'update', 'remove', 'on', 'off', 'run', 'test'], 'list');
  const name = c.pos[1];
  const own = builtIn(name);
  if (part === 'list') {
    listAgents(c, cfg);
    return 0;
  }
  if (part === 'test') return job!(c.as('job', 'test'));
  if (part === 'add') {
    const what = words(c, 1);
    if (!what) return c.usage('Say what it should do and when: `friday agent add "every morning, list what waits for my review"`');
    return written(c, cfg, what);
  }
  if (part === 'run' && (!name || own === 'learning')) return job!(c.as('job', 'run'));
  if (part === 'update' && (own || (!name && c.str('with')))) {
    if (own && own !== 'learning') throw new FridayError(`${own === 'tidy' ? 'The weekly tidy' : 'The activity log'} is set in \`friday config\`, under ${own === 'tidy' ? 'curator' : 'activity'}.`);
    return job!(c.as('job', 'use', ...(c.args.multi.with ?? []), ...c.pos.slice(2)));
  }
  if (!name) return c.usage(`Name the agent: ${list([...BUILT_IN.filter((b) => b !== 'activity' || activitySources(cfg).length), ...readPrograms(ctx).programs.map((p) => p.name)], 12)}`);
  if (own) {
    if (part === 'remove') throw new FridayError(`${name} comes with Friday, so it can be off but not removed: \`friday agent off ${name}\``);
    if (own === 'learning') return job!(c.as('job', part === 'show' ? 'status' : part));
    if (part === 'show') return own === 'tidy' ? curator!(c.as('curator', 'status')) : activity!(c.as('activity', 'log'));
    if (part === 'run') return own === 'tidy' ? curator!(c.as('curator', 'run')) : activity!(c.as('activity', 'poll'));
    return setupCommands.config!(c.as('config', own === 'tidy' ? 'curator.enabled' : 'activity.enabled', part));
  }
  if (part === 'show' && name === 'all') return digest!(c.as('digest', 'list'));
  const p = getProgram(ctx, name);
  if (part === 'show') {
    showProgram(c, p);
    return 0;
  }
  if (part === 'on' || part === 'off' || part === 'run') return backgroundCommands.program!(c.as('program', part, name));
  if (part === 'remove') return takeAway(c, cfg, { kind: 'program', name: p.name, path: p.file, what: `the agent ${p.name}`, after: 'It no longer runs.' });
  const what = words(c, 2);
  return what ? written(c, cfg, what, p) : editFile(c, cfg, p.file, `agent ${p.name}`, 'It runs that way from the next round.');
};

/** The older name for the user's own: the list is this one's, the rest is the same. */
export const program: Handler = (c) => (!c.pos[0] || c.pos[0] === 'list' ? agent(c.as('agent', 'list')) : backgroundCommands.program!(c));
