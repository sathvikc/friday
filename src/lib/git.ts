import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import type { Ctx } from './context.js';

/**
 * The environment for Friday's own git calls. Git sets GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and the like
 * for hooks, `rebase --exec` and `!` aliases; inherited, they point every command at the user's work repo
 * instead of ~/.friday. So none is passed on.
 */
export function gitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!/^GIT_/i.test(k)) clean[k] = v;
  return { ...clean, GIT_TERMINAL_PROMPT: '0' };
}

const gitDir = (ctx: Ctx) => path.join(ctx.fridayHome, '.git');
/** Why the last commit failed, kept inside .git so it is never itself committed. */
const errorFile = (ctx: Ctx) => path.join(gitDir(ctx), 'friday-last-error');

/** Run git on ~/.friday. `ok` is false when git exits non-zero; `err` is its last stderr line. */
function gitRun(ctx: Ctx, args: string[]): { ok: boolean; out: string; err: string } {
  // The repo is named outright as well, so nothing in the environment or a parent folder can choose another.
  // The user's global signing and hooks are for their own commits: a gpg prompt or a failing pre-commit
  // hook would stop every Friday commit with no one there to see it.
  const r = spawnSync(
    'git',
    [
      `--git-dir=${gitDir(ctx)}`,
      `--work-tree=${ctx.fridayHome}`,
      '-c', 'user.name=friday',
      '-c', 'user.email=friday@localhost',
      '-c', 'commit.gpgsign=false',
      '-c', `core.hooksPath=${path.join(gitDir(ctx), 'friday-no-hooks')}`,
      ...args,
    ],
    { cwd: ctx.fridayHome, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: gitEnv(process.env), windowsHide: true },
  );
  const err = `${r.stderr ?? ''}${r.error?.message ?? ''}`.trim().split('\n').filter(Boolean).pop() ?? '';
  return { ok: r.status === 0, out: r.stdout ?? '', err };
}

/** ~/.friday is a local git repo so every memory change has history and can be undone. */
function git(ctx: Ctx, args: string[]): string | null {
  const r = gitRun(ctx, args);
  return r.ok ? r.out : null;
}

export function gitAvailable(ctx: Ctx): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore', cwd: ctx.home });
    return true;
  } catch {
    return false;
  }
}

export function isRepo(ctx: Ctx): boolean {
  return fs.existsSync(path.join(ctx.fridayHome, '.git'));
}

export function gitInit(ctx: Ctx): boolean {
  if (ctx.dryRun || isRepo(ctx) || !gitAvailable(ctx)) return isRepo(ctx);
  return git(ctx, ['init', '-q']) !== null;
}

/** Commit everything that changed. A failure is kept for `friday doctor` rather than lost. */
export function gitCommit(ctx: Ctx, message: string): boolean {
  if (ctx.dryRun || !isRepo(ctx)) return false;
  const add = gitRun(ctx, ['add', '-A']);
  // Nothing staged: not a failure, nothing to record.
  const commit = add.ok ? (gitRun(ctx, ['diff', '--cached', '--quiet']).ok ? null : gitRun(ctx, ['commit', '-q', '-m', message])) : add;
  try {
    if (commit && !commit.ok) fs.writeFileSync(errorFile(ctx), `${ctx.now().toISOString()} ${message}: ${commit.err || 'git failed'}\n`);
    else fs.rmSync(errorFile(ctx), { force: true });
  } catch {
    /* .git unreadable: nothing more to do */
  }
  return !commit || commit.ok;
}

/** The last commit that failed and why, or null when history is being kept. */
export function gitLastError(ctx: Ctx): string | null {
  try {
    return fs.readFileSync(errorFile(ctx), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

export function gitLog(ctx: Ctx, n: number): string {
  if (!isRepo(ctx)) return '';
  return git(ctx, ['log', `-${n}`, '--date=format:%Y-%m-%d %H:%M', '--pretty=format:%ad  %s'])?.replace(/^(.{16}  )friday: /gm, '$1') ?? '';
}

/** How many changes the history holds to each file under a folder, uncommitted ones included. */
export function gitChanges(ctx: Ctx, folder: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!isRepo(ctx)) return out;
  const files = [
    ...(git(ctx, ['log', '--format=', '--name-only', '--', folder]) ?? '').split('\n'),
    ...(git(ctx, ['status', '--porcelain', '--', folder]) ?? '').split('\n').map((l) => l.slice(3)),
  ];
  for (const f of files) if (f.trim()) out.set(f.trim(), (out.get(f.trim()) ?? 0) + 1);
  return out;
}

export function gitUndo(ctx: Ctx): string | null {
  if (!isRepo(ctx)) return null;
  const count = Number((git(ctx, ['rev-list', '--count', 'HEAD']) ?? '0').trim());
  if (count < 2) return null;
  const subject = (git(ctx, ['log', '-1', '--pretty=%s']) ?? '').trim();
  if (ctx.dryRun) return subject;
  return git(ctx, ['revert', '--no-edit', 'HEAD']) === null ? null : subject;
}
