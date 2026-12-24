import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type Ctx, FridayError, pretty } from '../lib/context.js';
import { exists, findBin, readText, writeText } from '../lib/fsx.js';
import { closest } from '../ui/help.js';

/**
 * Friday's own install: which build is running, a launcher outside any Node version manager, and
 * `friday update`. Kept apart from the tools' config, which install.ts owns.
 */

/** The folder Friday runs from (holds package.json and dist/). */
export const sourceRoot = (): string => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const cliPath = (): string => fileURLToPath(new URL('../cli.js', import.meta.url));

export interface BuildInfo {
  version: string;
  commit?: string;
  branch?: string;
  dirty?: boolean;
  built?: string;
}

/** What this build was made from (dist/src/build.json, written by `npm run build`), else package.json's version. */
export function buildInfo(root = sourceRoot()): BuildInfo {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'dist', 'src', 'build.json'), 'utf8')) as BuildInfo;
  } catch {
    try {
      return { version: (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version };
    } catch {
      return { version: 'unknown' };
    }
  }
}

/** The commit the source folder is at now, read from .git without running git (worktrees and packed refs too). */
export function checkoutCommit(root = sourceRoot()): string | undefined {
  let gitDir = path.join(root, '.git');
  try {
    if (fs.statSync(gitDir).isFile()) gitDir = path.resolve(root, fs.readFileSync(gitDir, 'utf8').replace(/^gitdir:\s*/, '').trim());
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return head.slice(0, 7);
    const ref = head.slice(4).trim();
    const common = exists(path.join(gitDir, 'commondir')) ? path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()) : gitDir;
    for (const dir of [gitDir, common]) {
      const loose = readText(path.join(dir, ref));
      if (loose) return loose.trim().slice(0, 7);
    }
    const packed = readText(path.join(common, 'packed-refs')) ?? '';
    const line = packed.split('\n').find((l) => l.endsWith(` ${ref}`));
    return line?.slice(0, 7);
  } catch {
    return undefined;
  }
}

/** Where a build came from: `main @ 899c9fa`, or only the commit for a release. */
export function buildOrigin(b = buildInfo()): string {
  return b.commit ? `${b.branch && b.branch !== 'HEAD' ? `${b.branch} @ ` : ''}${b.commit}${b.dirty ? ', local changes' : ''}` : '';
}

/** `friday 0.4.0 (main @ 899c9fa)`. */
export function versionLine(root = sourceRoot()): string {
  const b = buildInfo(root);
  const from = buildOrigin(b);
  return `friday ${b.version}${from ? ` (${from})` : ''}`;
}

/** The source folder moved on since this build, so what runs isn't what's there: how to fix it. */
export function staleBuild(ctx: Ctx, root = sourceRoot()): string | undefined {
  const built = buildInfo(root).commit;
  const now = checkoutCommit(root);
  return built && now && !built.startsWith(now) ? `This build is from ${built}, but ${pretty(root, ctx)} is at ${now} now. \`friday update\` builds it.` : undefined;
}

// ---------- launcher ----------

const LAUNCHER_MARK = 'friday launcher';

/** Where the launcher goes: ~/.local/bin/friday (macOS, Linux), %LOCALAPPDATA%\friday\bin\friday.cmd (Windows). */
export function launcherPath(ctx: Ctx): string {
  if (ctx.platform === 'win32') return path.join(ctx.env.LOCALAPPDATA ?? path.join(ctx.home, 'AppData', 'Local'), 'friday', 'bin', 'friday.cmd');
  return path.join(ctx.home, '.local', 'bin', 'friday');
}

/**
 * A launcher that keeps working when the Node it was set up with goes away (nvm switching or removing a version):
 * it uses that Node if it's still there, else whatever `node` is on PATH.
 */
export function launcherText(ctx: Ctx, node = process.execPath, cli = cliPath()): string {
  if (ctx.platform === 'win32') {
    return `@echo off\r\nrem ${LAUNCHER_MARK}: written by friday install, rewritten by friday sync\r\nif exist "${node}" (\r\n  "${node}" "${cli}" %*\r\n) else (\r\n  node "${cli}" %*\r\n)\r\n`;
  }
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return `#!/bin/sh\n# ${LAUNCHER_MARK}: written by friday install, rewritten by friday sync\nNODE=${q(node)}\n[ -x "$NODE" ] || NODE=node\nexec "$NODE" ${q(cli)} "$@"\n`;
}

/** True when the launcher there is Friday's. */
export function isOurLauncher(ctx: Ctx): boolean {
  return (readText(launcherPath(ctx)) ?? '').includes(LAUNCHER_MARK);
}

export interface LauncherReport {
  path: string;
  status: 'written' | 'current' | 'foreign';
}

/** Write or refresh the launcher. A file there that Friday didn't write is left alone. */
export function ensureLauncher(ctx: Ctx): LauncherReport {
  const file = launcherPath(ctx);
  const prev = readText(file);
  if (prev !== null && !prev.includes(LAUNCHER_MARK)) return { path: file, status: 'foreign' };
  const changed = writeText(ctx, file, launcherText(ctx));
  if (changed && !ctx.dryRun && ctx.platform !== 'win32') fs.chmodSync(file, 0o755);
  return { path: file, status: changed ? 'written' : 'current' };
}

/**
 * How tools start Friday (hooks, the MCP server, the scheduled job): the launcher where Friday wrote one, so a
 * Node version going away doesn't break them; else this Node and this script.
 */
export function selfArgv(ctx: Ctx): string[] {
  if (ctx.platform !== 'win32' && isOurLauncher(ctx)) return [launcherPath(ctx)];
  return [process.execPath, cliPath()];
}

// ---------- the PATH ----------

const PATH_START = '# friday:start';
const PATH_END = '# friday:end';

/** The shell startup file Friday can add its folder to, for the shells whose file and syntax it knows. */
export function shellProfile(ctx: Ctx): string | undefined {
  if (ctx.platform === 'win32') return undefined;
  const shell = path.basename(ctx.env.SHELL ?? '');
  if (shell === 'zsh') return path.join(ctx.env.ZDOTDIR || ctx.home, '.zshrc');
  if (shell === 'bash') return path.join(ctx.home, ctx.platform === 'darwin' ? '.bash_profile' : '.bashrc');
  return undefined;
}

/** The program `friday` starts in the terminal this was started from. */
const named = (ctx: Ctx) => findBin('friday', ctx.startPath === undefined ? ctx : { ...ctx, env: { ...ctx.env, PATH: ctx.startPath } });

/** Whether a program is this Friday: its launcher, or npm's link or shim to it. Other programs have the same name. */
function isFriday(file: string): boolean {
  const text = (readText(file) ?? '').slice(0, 4000);
  if (text.includes(LAUNCHER_MARK) || /dist[\\/]src[\\/]cli\.js/.test(text)) return true;
  try {
    const real = fs.realpathSync(file);
    return path.basename(real) === 'cli.js' && ['harnesses', 'adapters'].some((d) => fs.existsSync(path.join(path.dirname(real), d, 'builtin.js')));
  } catch {
    return false;
  }
}

export const fridayOnPath = (ctx: Ctx): boolean => {
  const found = named(ctx);
  return !!found && isFriday(found);
};

/** Another program called `friday`: the one its name starts, or one where Friday's launcher would go. */
export function otherFriday(ctx: Ctx): string | undefined {
  return [named(ctx), launcherPath(ctx)].find((f): f is string => !!f && readText(f) !== null && !isFriday(f));
}

/** What a person has to know when another program has the name. */
export function otherNote(ctx: Ctx): string | undefined {
  const other = otherFriday(ctx);
  return other && `Another program here is called friday too: ${pretty(other, ctx)}. I left it alone, and that name starts it, not me.\n    Wherever I say \`friday\`, type this instead: ${ownCommand(ctx)}`;
}

/** What starts this Friday whatever else is called that. */
export function ownCommand(ctx: Ctx): string {
  if (!isOurLauncher(ctx)) return `node "${cliPath()}"`;
  const file = pretty(launcherPath(ctx), ctx);
  return /\s/.test(file) ? `"${launcherPath(ctx)}"` : file;
}

/** What to run so `friday` works in any terminal, when it doesn't yet. */
export function pathCommand(ctx: Ctx): string | undefined {
  if (fridayOnPath(ctx)) return undefined;
  const dir = path.dirname(launcherPath(ctx));
  // `setx PATH "%PATH%;…"` would write the system's PATH into the user's and cut it at 1,024 characters.
  if (ctx.platform === 'win32') return `[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path', 'User') + ';${dir}', 'User')`;
  if (path.basename(ctx.env.SHELL ?? '') === 'fish') return `fish_add_path ${dir}`;
  return `export PATH="${dir.replace(ctx.home, '$HOME')}:$PATH"`;
}

const pathBlock = new RegExp(`\\n?${PATH_START}\\n[\\s\\S]*?${PATH_END}\\n?`);

/** Add the launcher's folder to PATH in the user's shell startup file, between Friday's marks. */
export function addToPath(ctx: Ctx, file: string): boolean {
  const text = readText(file) ?? '';
  const line = pathCommand(ctx);
  if (!line || pathBlock.test(text)) return false;
  return writeText(ctx, file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}\n${PATH_START}\n${line}\n${PATH_END}\n`);
}

/** The startup files that have Friday's PATH lines. */
export function pathFiles(ctx: Ctx): string[] {
  return ['.zshrc', '.bashrc', '.bash_profile'].map((f) => path.join(f === '.zshrc' ? ctx.env.ZDOTDIR || ctx.home : ctx.home, f)).filter((f) => pathBlock.test(readText(f) ?? ''));
}

export function removeFromPath(ctx: Ctx): string[] {
  const files = pathFiles(ctx);
  for (const f of files) writeText(ctx, f, readText(f)!.replace(pathBlock, ''));
  return files;
}

// ---------- update ----------

export type Exec = (cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv) => { ok: boolean; output: string };

const realExec: Exec = (cmd, args, cwd, env) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' && cmd === 'npm', env: { ...process.env, ...env } });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}`.trim() };
};

/** `1.2.3` as numbers, or null for anything else (pre-release tags aren't releases). */
export function parseVersion(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a) ?? [0, 0, 0];
  const y = parseVersion(b) ?? [0, 0, 0];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

/** What `friday update` follows: releases, or one branch the user is trying out. */
export interface Follow {
  channel: 'release' | 'branch';
  branch?: string;
}

export interface UpdateResult {
  /** What it moved to or would move to: a release (`v0.4.0`) or a branch name. */
  target: string;
  /** The target is a release, not a branch. */
  release: boolean;
  /** There is something to move to or build. */
  newer: boolean;
  /** Commits the build doesn't have yet, when following a branch. */
  commits?: number;
  /** The version there. */
  version?: string;
}

/** Shows a step while it runs; the caller decides how. */
type Step = <T>(label: string, work: () => T, done?: string) => T;

/** Branches on origin, the most recently changed first. */
export function remoteBranches(root = sourceRoot(), exec: Exec = realExec): string[] {
  const r = exec('git', ['for-each-ref', '--sort=-committerdate', '--format=%(refname:lstrip=3)', 'refs/remotes/origin'], root);
  return r.ok ? r.output.split('\n').map((l) => l.trim()).filter((l) => l && l !== 'HEAD') : [];
}

/** Bring what origin has (every branch and release) into the clone, without changing the files. */
export function fetchOrigin(ctx: Ctx, root = sourceRoot(), exec: Exec = realExec): void {
  if (!exists(path.join(root, '.git'))) throw new FridayError(`${pretty(root, ctx)} isn't a git clone, so Friday can't update itself there. Install it again the way you did the first time.`);
  // Named outright: a clone made with --single-branch only knows its own branch.
  const r = exec('git', ['fetch', '--quiet', '--tags', '--force', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*'], root);
  if (!r.ok) throw new FridayError(`Couldn't reach Friday's repository: ${lastLines(r, 2)}`);
}

/** The end of what a command said, without npm's pointer to its own log. */
const lastLines = (r: { output: string }, n: number) => r.output.trim().split('\n').filter((l) => l.trim() && !/complete log of this run/.test(l)).slice(-n).join(' ');

/**
 * `friday update`, in the clone Friday runs from. It follows releases (the newest `vX.Y.Z` tag; `main` while
 * there is none) or the branch the user picked. `switching` moves there even when it is older, because the user
 * asked for it by name; without it, an update only ever goes forward. If a step fails the clone goes back to
 * where it was, and the build in use is only replaced by one that compiled.
 */
export function updateSelf(ctx: Ctx, follow: Follow, opts: { switching?: boolean; check?: boolean; step?: Step; root?: string; exec?: Exec } = {}): UpdateResult {
  const { root = sourceRoot(), exec = realExec, step = (_label, work) => work() } = opts;
  const git = (...args: string[]) => exec('git', args, root);
  const one = (...args: string[]) => {
    const r = git(...args);
    return r.ok ? r.output.trim().split('\n')[0]!.trim() : '';
  };
  step('Looking for updates', () => fetchOrigin(ctx, root, exec), 'Looked for updates');

  const releases = one('tag', '--list', 'v*') ? git('tag', '--list', 'v*').output.split('\n').map((t) => t.trim()).filter((t) => parseVersion(t)) : [];
  releases.sort((a, b) => compareVersions(b, a));
  const release = follow.channel === 'release' && releases.length > 0;
  let target: string;
  if (release) target = releases[0]!;
  else if (follow.channel === 'branch') target = follow.branch ?? (one('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}').replace(/^origin\//, '') || 'main');
  else target = one('symbolic-ref', '--short', 'refs/remotes/origin/HEAD').replace(/^origin\//, '') || 'main';
  const ref = release ? `refs/tags/${target}` : `refs/remotes/origin/${target}`;

  const wanted = one('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  if (!wanted) {
    const near = closest(target, remoteBranches(root, exec));
    throw new FridayError(`There's no branch "${target}" in Friday's repository.${near ? ` Did you mean \`${near}\`?` : ''} \`friday update --branch\` lists them.`);
  }
  const head = one('rev-parse', 'HEAD');
  const build = buildInfo(root);
  const commits = Number(one('rev-list', '--count', `HEAD..${ref}`) || 0);
  const move = opts.switching ? head !== wanted : release ? compareVersions(target, build.version) > 0 : commits > 0;
  // Someone pulled without building: nothing to move, but the build in use is behind the files.
  const unbuilt = !!build.commit && !head.startsWith(build.commit);
  const version = release ? target.slice(1) : /"version":\s*"([^"]+)"/.exec(git('show', `${ref}:package.json`).output)?.[1];
  const result: UpdateResult = { target, release, newer: move || unbuilt, ...(version ? { version } : {}), ...(release ? {} : { commits }) };
  if (opts.check || ctx.dryRun || !result.newer) return result;

  const dirty = git('status', '--porcelain', '--untracked-files=no').output.trim();
  if (dirty) {
    throw new FridayError(`${pretty(root, ctx)} has changes of its own in ${dirty.split('\n').length} file(s), so Friday won't move it. Commit or discard them, then try again:\n  git -C ${pretty(root, ctx)} status`);
  }
  const local = one('symbolic-ref', '--short', '-q', 'HEAD');
  // A branch that already follows the target moves along with it; anything else is left alone and the files are
  // checked out beside it, so a branch of the user's own never changes.
  const along = !!local && one('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}') === `origin/${target}` && git('merge-base', '--is-ancestor', 'HEAD', ref).ok;
  const run = (label: string, done: string, cmd: string, args: string[], env?: NodeJS.ProcessEnv) =>
    step(
      label,
      () => {
        const r = exec(cmd, args, root, env);
        if (!r.ok) throw new FridayError(`\`${cmd} ${args.join(' ')}\` failed: ${lastLines(r, 3)}`);
      },
      done,
    );
  try {
    if (move) {
      const where = release ? target.slice(1) : target;
      run(`Getting ${where}`, `Got ${where}`, 'git', along ? ['merge', '--quiet', '--ff-only', ref] : ['checkout', '--quiet', '--detach', ref]);
    }
    // `npm ci` installs exactly what package-lock.json says and never rewrites it, so the clone stays clean.
    run('Installing packages', 'Installed packages', 'npm', ['ci', '--no-audit', '--no-fund']);
    run('Building', 'Built', 'npm', ['run', 'build'], { FRIDAY_REF: release ? '' : target });
  } catch (e) {
    if (move) along ? git('reset', '--quiet', '--keep', head) : git('checkout', '--quiet', ...(local ? [local] : ['--detach', head]));
    throw new FridayError(`${(e as Error).message}\nNothing changed: Friday still runs ${build.version}.`);
  }
  return result;
}
