import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, pretty, resolvePath } from './context.js';
import type { HarnessSpec } from './harnesses/types.js';
import { exists, findBin } from './fsx.js';
import { type Choice, pickOne } from './prompts.js';
import { say } from './ui.js';

/**
 * Background work runs a tool's own terminal command (`claude`, `copilot`), and having the app or the editor
 * extension doesn't mean having that. This finds the command, and when it's missing says how to install it and
 * waits: Friday looks again every moment while the screen is open, so the person installs it in another
 * terminal and setup goes on by itself.
 */

export const command = (a: HarnessSpec): string => a.headless!.argv[0]!;

/** The folders on the PATH a new terminal gets. An install just now changed the shell's startup files, not this process. */
function newTerminalPath(ctx: Ctx): string[] {
  const shell = ctx.env.SHELL;
  const argv =
    ctx.platform === 'win32'
      ? ['powershell', '-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"]
      : shell
        ? [shell, '-lic', 'printf "\\nPATH:%s\\n" "$PATH"']
        : undefined;
  if (!argv || (ctx.platform === 'win32' && !findBin('powershell', ctx))) return [];
  // Detached: an interactive shell would otherwise take the terminal over from this process.
  const opts = { env: ctx.env, encoding: 'utf8' as const, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: ctx.platform !== 'win32' };
  const r = spawnSync(argv[0]!, argv.slice(1), opts);
  const line = ctx.platform === 'win32' ? r.stdout : /^PATH:(.*)$/m.exec(r.stdout ?? '')?.[1];
  return (line ?? '').trim().split(path.delimiter).filter(Boolean);
}

/** Where the tools' own installers put their command, whether or not that is on the PATH. */
const INSTALLED_TO = { unix: ['~/.local/bin'], win32: ['${USERPROFILE:-~}/.local/bin', '${LOCALAPPDATA:-~/AppData/Local}/Microsoft/WinGet/Links', '${APPDATA:-~/AppData/Roaming}/npm'] };

/**
 * The tool's command on this computer. One found outside this process's PATH is added to it, so everything after,
 * the scheduler included, finds it too. `thorough` also asks the shell what a new terminal would find.
 */
export function findCli(ctx: Ctx, a: HarnessSpec, thorough = false): string | null {
  const cmd = command(a);
  if (path.isAbsolute(cmd)) return exists(cmd) ? cmd : null;
  const here = findBin(cmd, ctx);
  if (here) return here;
  const dirs = [...(ctx.platform === 'win32' ? INSTALLED_TO.win32 : INSTALLED_TO.unix).map((d) => resolvePath(d, ctx)), ...(thorough ? newTerminalPath(ctx) : [])];
  const found = findBin(cmd, { ...ctx, env: { ...ctx.env, PATH: dirs.join(path.delimiter), Path: undefined } });
  if (!found) return null;
  ctx.startPath ??= ctx.env.PATH ?? ctx.env.Path ?? '';
  const key = ctx.env.PATH === undefined && ctx.env.Path !== undefined ? 'Path' : 'PATH';
  ctx.env[key] = [path.dirname(found), ctx.env[key]].filter(Boolean).join(path.delimiter);
  return found;
}

/** Whether the tool is signed in, where it can say so without a model call; undefined where it can't. */
export function signedIn(ctx: Ctx, a: HarnessSpec): boolean | undefined {
  const check = a.headless?.cli?.signedIn;
  const bin = findCli(ctx, a);
  if (!check || !bin) return undefined;
  const r = spawnSync(bin, check, { env: ctx.env, stdio: 'ignore', timeout: 10_000, shell: /\.(cmd|bat)$/i.test(bin), windowsHide: true });
  return r.error ? undefined : r.status === 0;
}

export const installCommand = (ctx: Ctx, a: HarnessSpec): string | undefined => {
  const how = a.headless?.cli?.install;
  return typeof how === 'string' ? how : how?.[ctx.platform === 'win32' ? 'win32' : 'default'];
};

/** How to get a missing command, in a line or two for an error or a warning. */
export function howToInstall(ctx: Ctx, a: HarnessSpec): string {
  const how = installCommand(ctx, a);
  return `${a.name} needs its terminal command, \`${command(a)}\`, for background work, and it isn't on this computer.${how ? ` Install it with:\n      ${how}` : ''}`;
}

/**
 * Wait for the tool's command while the person installs it, and for them to sign in where that can be checked.
 * `other` offers going back to pick another harness.
 */
export async function waitForCli(ctx: Ctx, a: HarnessSpec, other: boolean): Promise<'ready' | 'other' | 'skip'> {
  const cmd = command(a);
  const cli = a.headless!.cli;
  const elsewhere: Array<Choice<'other' | 'skip'>> = [
    ...(other ? [{ label: 'Pick another harness', value: 'other' as const }] : []),
    { label: 'Skip for now', hint: 'set it up later with friday agent on learning', value: 'skip' },
  ];
  if (!findCli(ctx, a, true)) {
    const how = installCommand(ctx, a);
    say(ctx, `\n  Background work uses ${a.name}'s terminal command, \`${cmd}\`, and it isn't installed yet. The app or editor extension alone doesn't include it.`);
    if (how) say(ctx, `\n  To install it, run this in another ${ctx.platform === 'win32' ? 'PowerShell window' : 'terminal'}:\n      ${how}`);
    if (cli?.note) say(ctx, `  ${cli.note}`);
    if (cli?.docs) say(ctx, `\n  Other ways to install it:\n      ${cli.docs}`);
    say(ctx, ctx.keys ? '\n  This goes on by itself once it is installed.' : '');
    for (;;) {
      const next = await pickOne<'check' | 'other' | 'skip'>(ctx, [{ label: 'Check now', value: 'check', on: true }, ...elsewhere], () => (findCli(ctx, a) ? 'check' : undefined));
      if (next !== 'check') return next;
      if (findCli(ctx, a, true)) break;
      say(ctx, `  ! \`${cmd}\` isn't there yet.`);
    }
    say(ctx, `\n  ✓ Found \`${cmd}\` in ${pretty(path.dirname(findCli(ctx, a)!), ctx)}`);
    if (cli?.signIn && !cli.signedIn) say(ctx, `  If you haven't signed in to it yet, run \`${cli.signIn}\` in the other terminal.`);
  }
  while (signedIn(ctx, a) === false) {
    say(ctx, `\n  \`${cmd}\` isn't signed in yet. In another terminal, run:\n      ${cli!.signIn}`);
    const next = await pickOne<'check' | 'later' | 'other' | 'skip'>(ctx, [{ label: 'Check now', value: 'check', on: true }, { label: 'Go on', hint: "sign in later; it can't learn until then", value: 'later' }, ...elsewhere]);
    if (next === 'later') break;
    if (next !== 'check') return next;
  }
  return 'ready';
}
