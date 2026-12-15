import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, pretty } from './context.js';

/** Write refused by the OS or a tool's sandbox (Codex: EROFS; macOS seatbelt: EPERM; plain permissions: EACCES). */
export function isWriteDenied(e: unknown): e is NodeJS.ErrnoException {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === 'EROFS' || code === 'EACCES' || code === 'EPERM';
}

export function readText(p: string): string | null {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export function exists(p: string): boolean {
  return fs.existsSync(p);
}

/** Atomic write. Returns true if the file changed (or would change in dry-run). */
export function writeText(ctx: Ctx, p: string, content: string): boolean {
  const prev = readText(p);
  if (prev === content) return false;
  if (ctx.dryRun) {
    ctx.out(`  [dry-run] ${prev === null ? 'create' : 'update'} ${pretty(p, ctx)}`);
    return true;
  }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.friday-tmp-${process.pid}`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, p);
  return true;
}

export function appendText(ctx: Ctx, p: string, content: string): void {
  if (ctx.dryRun) {
    ctx.out(`  [dry-run] append to ${pretty(p, ctx)}`);
    return;
  }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.appendFileSync(p, content);
}

export function removePath(ctx: Ctx, p: string): boolean {
  if (!fs.existsSync(p)) return false;
  if (ctx.dryRun) {
    ctx.out(`  [dry-run] remove ${pretty(p, ctx)}`);
    return true;
  }
  fs.rmSync(p, { recursive: true, force: true });
  return true;
}

export function ensureDir(ctx: Ctx, p: string): void {
  if (ctx.dryRun || fs.existsSync(p)) return;
  fs.mkdirSync(p, { recursive: true });
}

export function listDir(p: string): string[] {
  try {
    return fs.readdirSync(p).sort();
  } catch {
    return [];
  }
}

export function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Find an executable on PATH (cross-platform). */
export function findBin(name: string, ctx: Ctx): string | null {
  const PATH = ctx.env.PATH ?? ctx.env.Path ?? '';
  const exts = ctx.platform === 'win32' ? (ctx.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').concat(['']) : [''];
  for (const dir of PATH.split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const full = path.join(dir, name + ext.toLowerCase());
      const fullUpper = path.join(dir, name + ext);
      for (const f of [full, fullUpper]) {
        try {
          if (fs.statSync(f).isFile()) return f;
        } catch {
          /* keep looking */
        }
      }
    }
  }
  return null;
}

/** Move a file or folder, creating the destination's parent. */
export function movePath(ctx: Ctx, from: string, to: string): void {
  if (ctx.dryRun) {
    ctx.out(`  [dry-run] move ${pretty(from, ctx)} to ${pretty(to, ctx)}`);
    return;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
}
