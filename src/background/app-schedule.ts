import path from 'node:path';
import { type Ctx, pretty } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { writeText } from '../lib/fsx.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { lastChat } from '../install/hooks.js';
import { pickOne } from '../ui/prompts.js';
import { chatRunners } from './runner.js';
import { appSchedule, noteAppSchedule } from './tickets.js';
import { ago, say, title } from '../ui/ui.js';

/**
 * Background work on an app's own schedule, for a harness whose app can start a chat by itself. Friday can't add such
 * a task from outside: the user pastes one message into the app, and the app's AI makes it. Friday then knows it works
 * when the first job is asked for, and that it stopped when the user goes on using the app and no job is asked for.
 * It never looks in the app's own files.
 */

/** Its name starts with friday-job-, so Friday reads and keeps nothing of the chats in it (isJobRun). */
export const jobChatsDir = (ctx: Ctx): string => path.join(ctx.fridayHome, 'friday-job-chats');

export const appName = (a: HarnessSpec): string => a.schedule?.app ?? a.name;

/** The message that makes the scheduled task, in the words all three apps understand. */
export function scheduleMessage(ctx: Ctx, a: HarnessSpec): string {
  const folder = pretty(jobChatsDir(ctx), ctx);
  return (a.schedule?.message ?? 'Make a scheduled task on this computer called friday-jobs. Run it every hour in the folder {folder}. It should say: "Use the friday-catch-up skill, as a scheduled run." Use a small, cheap model.').replace('{folder}', folder);
}

/** Say how to add the schedule of each harness that is picked for one and hasn't asked yet, and wait for its first job where someone is there. */
export async function addSchedules(ctx: Ctx, cfg: Config): Promise<void> {
  for (const { harness: a } of chatRunners(ctx, cfg).filter((r) => r.via === 'schedule')) {
    if (appSchedule(ctx, a.id).asked || ctx.dryRun) continue;
    writeText(ctx, path.join(jobChatsDir(ctx), '.gitignore'), '*\n');
    noteAppSchedule(ctx, a.id, { added: ctx.now().toISOString() });
    const app = appName(a);
    say(ctx, `\n${title(ctx, `One thing for you to do in ${app}`)}`);
    say(ctx, `  I can't add a scheduled task from here, but ${app} can. Paste this into a new chat there${a.schedule?.where ? `, ${a.schedule.where}` : ''}:\n`);
    say(ctx, `      ${scheduleMessage(ctx, a)}\n`);
    say(ctx, '  Then run the task once. When it asks whether it may use Friday, choose "always allow", or it stops there every time.');
    if (!ctx.interactive) continue;
    say(ctx, ctx.keys ? '\n  This goes on by itself once it has asked for a job.' : '');
    const asked = () => (appSchedule(ctx, a.id).asked ? ('check' as const) : undefined);
    for (;;) {
      const next = await pickOne<'check' | 'later'>(ctx, [{ label: 'Check now', value: 'check', on: true }, { label: 'I do it later', hint: '`friday status` says whether it works', value: 'later' }], asked);
      if (asked()) say(ctx, `  ✓ ${app} asked for its first job, so it works. It does this every hour while it is open.`);
      else if (next === 'check') {
        say(ctx, `  ! ${app} hasn't asked for a job yet.`);
        continue;
      }
      break;
    }
  }
}

/** Longer than this after its last job, with the app in use since, it isn't running any more. */
const DAY = 86_400_000;

/** Schedules that no longer ask for jobs, or never did, though the user goes on using the harness. */
export function stoppedSchedules(ctx: Ctx, cfg: Config): Array<{ harness: HarnessSpec; text: string }> {
  return chatRunners(ctx, cfg)
    .filter((r) => r.via === 'schedule')
    .flatMap(({ harness }) => {
      const s = appSchedule(ctx, harness.id);
      const last = s.asked ?? s.added;
      const used = lastChat(ctx, harness);
      if (!last || !used || Date.parse(used) - Date.parse(last) < DAY) return [];
      const app = appName(harness);
      return [{ harness, text: s.asked ? `${app} hasn't asked for a job since ${ago(ctx, s.asked)}, though you've used it since. Its scheduled task may be paused, turned off or waiting for your OK` : `${app} hasn't asked for a job yet, though you've used it. Its scheduled task may not be there, or waits for your OK` }];
    });
}
