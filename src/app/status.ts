import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { goneFromFriday } from '../home/gone.js';
import { brokenHarnesses, loadHarnesses } from '../harnesses/registry.js';
import { activitySources, activityState } from '../background/activity.js';
import { appName, stoppedSchedules } from '../background/app-schedule.js';
import { inWords, needsChat, waiting } from '../background/handout.js';
import { listFacts } from '../memory/facts.js';
import { listDir } from '../lib/fsx.js';
import { loadUserHooks } from '../install/user-hooks.js';
import { readIdeas } from '../memory/ideas.js';
import { purposeState } from '../memory/soul.js';
import { callsToday, plan } from '../background/job.js';
import { openItems, proposals } from '../memory/inbox.js';
import { projectsDir } from '../home/layout.js';
import { arrived } from '../harnesses/presence.js';
import { recentlyLearned } from '../memory/learned.js';
import { dayKey, skillsSourceDir } from '../memory/memory.js';
import { readPrograms } from '../background/programs.js';
import { digestLines } from '../background/digest.js';
import { chatRunners, doneBy, jobRunners, jobState } from '../background/runner.js';
import { appSchedule } from '../background/tickets.js';
import { needsSchedule, scheduleActive, SCHEDULER_OFF } from '../background/schedule.js';
import { listTopics } from '../memory/scopes.js';
import { buildInfo } from './self.js';
import { loadSubagents } from '../install/subagents.js';
import { SKILLS } from '../install/templates.js';
import { readQueue } from '../tools/toolqueue.js';
import { loadTools } from '../tools/tools.js';
import { ago, list, plural, rows, style, title } from '../ui/ui.js';

/**
 * `friday status`: one screen on what Friday has going on, read without a model. What runs, what waits for the
 * user with the command that handles it, what was learned lately, and where their projects stand. Parts with
 * nothing to say are left out. `friday doctor` checks the setup; this shows the work.
 */

const DAY = 86_400_000;
type Row = [string, string];

/** One broken file in ~/.friday shouldn't take the whole screen with it. */
const safe = <T>(read: () => T, fallback: T): T => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

export function statusLines(ctx: Ctx, cfg: Config): string[] {
  const out: string[] = [];
  const section = (name: string, items: Row[] | string[]) => {
    if (!items.length) return;
    out.push('', title(ctx, name), ...(typeof items[0] === 'string' ? (items as string[]) : rows(ctx, items as Row[], { width: 10 })));
  };
  out.push(title(ctx, 'Friday', buildInfo().version));
  if (!cfg.harnesses.length && !cfg.waiting.length) return [...out, "  Friday isn't in any harness yet. Start with `friday install`."];

  const here = arrived(ctx, cfg);
  const names = (pick: (id: string) => boolean) => list(loadHarnesses(ctx).filter((a) => pick(a.id)).map((a) => a.name));
  out.push(...rows(ctx, [
    ['Harnesses', names((id) => cfg.harnesses.includes(id)) || 'none yet'],
    ...(here.length ? [['New here', `${list(here.map((a) => a.name))}: \`friday sync\` adds Friday`] as Row] : []),
    ...(cfg.waiting.length > here.length ? [['Not here', `${names((id) => cfg.waiting.includes(id) && !here.some((a) => a.id === id))}, picked for when you install it`] as Row] : []),
  ], { width: 10 }));
  out.push(...brokenHarnesses(ctx).map((l) => `  ! ${l}`));
  section('In the background', background(ctx, cfg));
  const waiting = forUser(ctx);
  section('Waiting for you', waiting.length ? waiting : ['  Nothing']);
  const learned = safe(() => recentlyLearned(ctx, dayKey(new Date(ctx.now().getTime() - 7 * DAY))), []);
  section('Learned this week', learned.length ? [...learned.slice(0, 5).map((l) => `  - ${l.text}`), ...(learned.length > 5 ? [`  and ${learned.length - 5} more: \`friday edit user\`, \`friday edit memory\``] : [])] : []);
  section('Projects', projects(ctx));
  section('Yours', built(ctx));
  return out;
}

function background(ctx: Ctx, cfg: Config): Row[] {
  const items: Row[] = [];
  const who = doneBy(ctx, cfg);
  if (!cfg.job.enabled) items.push(['Learning', 'off. Turn it on: `friday agent on learning`']);
  else if (!who) items.push(['Learning', '! on, but no harness is picked: `friday agent update learning`']);
  else {
    const s = jobState(ctx);
    const running = fs.existsSync(path.join(ctx.fridayHome, '.cache', 'job.lock'));
    const queue = safe(() => plan(ctx, cfg).queue.length, s.pending);
    items.push(['Learning', `${running ? 'running now' : !jobRunners(ctx, cfg).length ? 'on' : s.lastRun ? `on, last run ${ago(ctx, s.lastRun)}` : 'on, starts with the next background run'}, ${queue ? `${plural(queue, 'chat')} to read` : 'nothing left to read'}`]);
    items.push(['Done by', `${who}; ${callsToday(ctx)} of ${plural(cfg.job.callsPerDay, 'call')} today`]);
    if (s.lastError) items.push(['Problem', s.lastError]);
  }
  for (const r of chatRunners(ctx, cfg)) if (r.via === 'schedule' && appSchedule(ctx, r.tool).asked) items.push(['Schedule', `${appName(r.harness)}, every hour while it's open. Last asked ${ago(ctx, appSchedule(ctx, r.tool).asked)}`]);
  for (const x of stoppedSchedules(ctx, cfg)) items.push(['Problem', x.text]);
  const words = who && safe(() => needsChat(ctx, cfg), false) ? safe(() => inWords(waiting(ctx, cfg)), '') : '';
  if (words) items.push(['To do', `${words}. Say "catch up with Friday" in any chat to do it now`]);
  const { programs, broken } = safe(() => readPrograms(ctx), { programs: [], broken: [] });
  const on = programs.filter((p) => p.enabled).map((p) => p.name);
  if (on.length) items.push(['Agents', list(on)]);
  if (broken.length) items.push(['Problem', `${list(broken.map((b) => b.name))} can't be read: \`friday agent\``]);
  for (const g of safe(() => goneFromFriday(ctx, cfg), [])) items.push(['Problem', g.text]);
  if (needsSchedule(ctx, cfg) && scheduleActive(ctx) === false) items.push(['Problem', `${SCHEDULER_OFF}: \`friday sync\` turns it on`]);
  if (cfg.activity.enabled && activitySources(cfg).length) items.push(['Activity', `${list(activitySources(cfg))}, last looked ${ago(ctx, activityState(ctx).lastPoll)}`]);
  return items;
}

function forUser(ctx: Ctx): Row[] {
  const items: Row[] = [];
  const add = (name: string, n: number, what: string) => {
    if (n) items.push([name, what]);
  };
  const rules = safe(() => proposals(ctx), []);
  add('Rules', rules.length, `${plural(rules.length, 'rule')} to keep or drop`);
  add('Soul', safe(() => purposeState(ctx) === 'ask', false) ? 1 : 0, 'new lines for your SOUL.md, what your AI is here for');
  const drafts = safe(() => readQueue(ctx), []).filter((q) => q.status === 'drafted');
  add('Tools', drafts.length, `${plural(drafts.length, 'draft')} to try, ${list(drafts.map((d) => d.name))}`);
  const ideas = safe(() => readIdeas(ctx), []).filter((i) => i.state === 'open');
  add('Ideas', ideas.length, `${plural(ideas.length, 'idea')}, ${list(ideas.map((i) => i.name), 3)}`);
  const found = safe(() => digestLines(ctx), []).filter((d) => !d.done && !d.key?.startsWith('tool:'));
  add('Found', found.length, `${plural(found.length, 'thing')} by your agents`);
  if (items.length) items.push(['Answer', 'one by one: `friday review`']);
  const open = safe(() => openItems(ctx), []);
  if (open.length) items.push(['Open work', `${plural(open.length, 'task')} your chats left open, in ${list([...new Set(open.map((o) => o.project ?? 'no project'))], 3)}`]);
  return items;
}

function projects(ctx: Ctx): string[] {
  const changed = (p: string) => safe(() => fs.statSync(path.join(projectsDir(ctx), `${p.replace(/[^\w.-]+/g, '-')}.md`)).mtimeMs, 0);
  return safe(() => listFacts(ctx), [])
    .filter((p) => p.facts.summary.length || p.facts.preferences.length || p.facts.learned.length)
    .sort((a, b) => changed(b.project) - changed(a.project))
    .slice(0, 5)
    .flatMap((p) => [`  ${style(ctx, 'bold', p.project)}`, `    ${p.facts.summary[0] ?? 'No summary yet.'}`]);
}

/** What the user or their agents made. Friday's own skills are always there, so they aren't counted. */
function built(ctx: Ctx): Row[] {
  const dir = skillsSourceDir(ctx);
  const skills = listDir(dir).filter((d) => !(d in SKILLS) && !d.startsWith('.') && safe(() => fs.statSync(path.join(dir, d)).isDirectory(), false));
  const parts: Array<[string, string[]]> = [
    ['Skills', skills],
    ['Tools', safe(() => loadTools(ctx), []).map((t) => t.name)],
    ['Subagents', safe(() => loadSubagents(ctx), []).map((a) => a.name)],
    ['Hooks', safe(() => loadUserHooks(ctx), []).map((h) => `${h.name}${h.enabled ? '' : ' (off)'}`)],
    ['Topics', safe(() => listTopics(ctx), []).map((t) => t.name)],
  ];
  return parts.filter(([, names]) => names.length).map(([name, names]) => [name, list(names)]);
}
