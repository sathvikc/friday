import { spawn } from 'node:child_process';
import type { Ctx } from './context.js';
import type { Config } from './config.js';
import { cacheFile, readJson, writeText } from './fsx.js';
import { buildInfo, cliPath, compareVersions, type UpdateResult } from './self.js';
import { paint, plural } from './ui.js';

/**
 * "Update available", like npm's. Friday looks once a day, in a process of its own, so no command waits for the
 * network; the next command says what it found. Only for a person at a terminal: never in a pipe, a script, CI,
 * a hook or the MCP server. `friday config update.check off` or NO_UPDATE_NOTIFIER=1 turns it off.
 */
interface Found {
  at: number;
  /** The build it was found for, so an old answer isn't shown after an update. */
  build?: string;
  /** What to say, when there is something newer. */
  text?: string;
}

const DAY = 86_400_000;
const file = (ctx: Ctx) => cacheFile(ctx, 'update.json');

/** What there is to get, in a few words: the versions when they differ, and how many changes a branch has. */
export function newer(from: string, r: UpdateResult): string | undefined {
  const changes = r.commits ? `${plural(r.commits, 'new change')} on ${r.target}` : undefined;
  // A clone that is ahead, or pulled and not built yet, has nothing newer to offer.
  if (!changes && !(r.release && r.version && compareVersions(r.version, from) > 0)) return undefined;
  return r.version && r.version !== from ? `${from} → ${r.version}${changes ? ` (${changes})` : ''}` : changes;
}

/** Keep what a check found. */
export function noteUpdate(ctx: Ctx, r: UpdateResult | undefined): void {
  const build = buildInfo();
  const what = r?.newer && newer(build.version, r);
  const text = what ? `Update available: ${what}` : undefined;
  writeText(ctx, file(ctx), `${JSON.stringify({ at: ctx.now().getTime(), build: build.commit, ...(text ? { text } : {}) } satisfies Found)}\n`);
}

/** After a command: say what the last look found, and look again when that was a day ago. */
export function updateNotice(ctx: Ctx, cfg: Config | undefined): void {
  if (!cfg?.update.check || !ctx.look.width || !process.stderr.isTTY || ctx.env.CI || ctx.env.NO_UPDATE_NOTIFIER) return;
  const found = readJson<Found>(file(ctx), { at: 0 });
  const build = buildInfo().commit;
  if (found.text && found.build === build) ctx.note(paint(ctx, `\n${found.text}\nRun \`friday update\` to get it.`));
  if (ctx.now().getTime() - found.at < DAY) return;
  // Marked first, so a computer without a network tries once a day, not on every command.
  writeText(ctx, file(ctx), `${JSON.stringify({ ...found, at: ctx.now().getTime() })}\n`);
  spawn(process.execPath, [cliPath(), 'update', '--check', '--home', ctx.fridayHome], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    // Never wait for a password nobody will type.
    env: { ...ctx.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' },
  })
    .on('error', () => {})
    .unref();
}
