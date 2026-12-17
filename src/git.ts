import { execFileSync } from 'node:child_process';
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

/** ~/.friday is a local git repo so every memory change has history and can be undone. */
function git(ctx: Ctx, args: string[]): string | null {
  // The repo is named outright as well, so nothing in the environment or a parent folder can choose another.
  const where = [`--git-dir=${path.join(ctx.fridayHome, '.git')}`, `--work-tree=${ctx.fridayHome}`];
  try {
    return execFileSync('git', [...where, '-c', 'user.name=friday', '-c', 'user.email=friday@localhost', ...args], {
      cwd: ctx.fridayHome,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      env: gitEnv(process.env),
    });
  } catch {
    return null;
  }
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

export function gitCommit(ctx: Ctx, message: string): void {
  if (ctx.dryRun || !isRepo(ctx)) return;
  git(ctx, ['add', '-A']);
  git(ctx, ['commit', '-q', '-m', message]);
}

export function gitLog(ctx: Ctx, n: number): string {
  if (!isRepo(ctx)) return '';
  return git(ctx, ['log', `-${n}`, '--date=format:%Y-%m-%d %H:%M', '--pretty=format:%h  %ad  %s']) ?? '';
}

export function gitUndo(ctx: Ctx): string | null {
  if (!isRepo(ctx)) return null;
  const count = Number((git(ctx, ['rev-list', '--count', 'HEAD']) ?? '0').trim());
  if (count < 2) return null;
  const subject = (git(ctx, ['log', '-1', '--pretty=%s']) ?? '').trim();
  if (ctx.dryRun) return subject;
  return git(ctx, ['revert', '--no-edit', 'HEAD']) === null ? null : subject;
}
