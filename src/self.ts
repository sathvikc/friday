import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type Ctx, FridayError, pretty } from './context.js';
import { exists, readText, writeText } from './fsx.js';

/**
 * Friday's own install: which build is running, a launcher outside any Node version manager, and
 * `friday update`. Kept apart from the tools' config, which install.ts owns.
 */

/** The folder Friday runs from (holds package.json and dist/). */
export const sourceRoot = (): string => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const cliPath = (): string => fileURLToPath(new URL('./cli.js', import.meta.url));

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

/** `0.2.0 (feat/x @ 899c9fa)`, with a note when the checkout moved since the build. */
export function versionLine(root = sourceRoot()): string {
  const b = buildInfo(root);
  const at = b.commit ? ` (${b.branch && b.branch !== 'HEAD' ? `${b.branch} @ ` : ''}${b.commit}${b.dirty ? ', local changes' : ''})` : '';
  const now = checkoutCommit(root);
  const stale = b.commit && now && now !== b.commit ? `. The source is at ${now} but this build is from ${b.commit}: run \`friday update\` or \`npm run build\` in ${root}` : '';
  return `friday ${b.version}${at}${stale}`;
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
  /** The launcher's folder isn't on PATH: the line to add to the shell profile. */
  pathHint?: string;
}

/** Write or refresh the launcher. A file there that Friday didn't write is left alone. */
export function ensureLauncher(ctx: Ctx): LauncherReport {
  const file = launcherPath(ctx);
  const prev = readText(file);
  if (prev !== null && !prev.includes(LAUNCHER_MARK)) return { path: file, status: 'foreign' };
  const changed = writeText(ctx, file, launcherText(ctx));
  if (changed && !ctx.dryRun && ctx.platform !== 'win32') fs.chmodSync(file, 0o755);
  const dir = path.dirname(file);
  const onPath = (ctx.env.PATH ?? ctx.env.Path ?? '').split(path.delimiter).some((d) => path.resolve(d) === dir);
  const pathHint = onPath ? undefined : ctx.platform === 'win32' ? `setx PATH "%PATH%;${dir}"` : `export PATH="${dir.replace(ctx.home, '$HOME')}:$PATH"`;
  return { path: file, status: changed ? 'written' : 'current', ...(pathHint ? { pathHint } : {}) };
}

/**
 * How tools start Friday (hooks, the MCP server, the scheduled job): the launcher where Friday wrote one, so a
 * Node version going away doesn't break them; else this Node and this script.
 */
export function selfArgv(ctx: Ctx): string[] {
  if (ctx.platform !== 'win32' && isOurLauncher(ctx)) return [launcherPath(ctx)];
  return [process.execPath, cliPath()];
}

// ---------- update ----------

export type Exec = (cmd: string, args: string[], cwd: string) => { ok: boolean; output: string };

const realExec: Exec = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' && cmd === 'npm' });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}`.trim() };
};

/**
 * `friday update`: in the clone Friday runs from, pull the current branch (fast-forward only), install and build.
 * The caller then runs `sync` with the new build. Throws with what to do when it isn't a clone it can update.
 */
export function updateSelf(ctx: Ctx, root = sourceRoot(), exec: Exec = realExec): { before?: string; after?: string; steps: string[] } {
  if (!exists(path.join(root, '.git'))) {
    throw new FridayError(`${pretty(root, ctx)} isn't a git clone, so Friday can't update itself there. Reinstall it the way you installed it.`);
  }
  const before = buildInfo(root).commit;
  const steps: string[] = [];
  // Pull what the branch tracks (a local `main` can track another branch), else the branch of the same name on
  // origin: a clone made with --single-branch, or a branch checked out without an upstream, has no upstream.
  const head = exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], root);
  const local = head.ok ? head.output.trim().split('\n').pop()! : '';
  if (!local || local === 'HEAD') throw new FridayError(`${pretty(root, ctx)} isn't on a branch, so there is nothing to pull. Check out the branch you want first.`);
  const up = exec('git', ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], root);
  const tracked = up.ok ? up.output.trim().split('\n').pop()! : '';
  const slash = tracked.indexOf('/');
  const [remote, branch] = slash > 0 ? [tracked.slice(0, slash), tracked.slice(slash + 1)] : ['origin', local];
  // `npm ci` installs exactly what package-lock.json says and never rewrites it, so the clone stays clean for the next pull.
  for (const [cmd, args] of [
    ['git', ['pull', '--ff-only', remote, branch]],
    ['npm', ['ci', '--no-audit', '--no-fund']],
    ['npm', ['run', 'build']],
  ] as Array<[string, string[]]>) {
    const line = `${cmd} ${args.join(' ')}`;
    if (ctx.dryRun) {
      steps.push(`[dry-run] ${line}`);
      continue;
    }
    const r = exec(cmd, args, root);
    if (!r.ok) throw new FridayError(`\`${line}\` failed in ${pretty(root, ctx)}: ${r.output.split('\n').slice(-3).join(' ')}`);
    steps.push(line);
  }
  return { before, after: ctx.dryRun ? before : buildInfo(root).commit, steps };
}
