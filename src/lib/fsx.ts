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

const FOLDERS = ['.cache', 'folders.json'];

/** Make a folder, and note the ones outside ~/.friday that weren't there, so taking Friday out can remove them again. */
function makeDir(ctx: Ctx, dir: string): void {
  const made: string[] = [];
  for (let at = path.resolve(dir); !exists(at) && path.dirname(at) !== at; at = path.dirname(at)) made.push(at);
  fs.mkdirSync(dir, { recursive: true });
  if (!made.length || !path.relative(ctx.fridayHome, dir).startsWith('..') || !exists(ctx.fridayHome)) return;
  const file = path.join(ctx.fridayHome, ...FOLDERS);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify([...new Set([...readJson<string[]>(file, []), ...made])])}\n`);
}

/** Remove the folders Friday made that are empty now. One with anything in it stays, and so does any it didn't make. */
export function removeMadeFolders(ctx: Ctx): void {
  const file = path.join(ctx.fridayHome, ...FOLDERS);
  if (ctx.dryRun || !exists(file)) return;
  const kept = readJson<string[]>(file, []).sort((a, b) => b.length - a.length).filter((dir) => {
    try {
      fs.rmdirSync(dir);
      return false;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  });
  fs.writeFileSync(file, `${JSON.stringify(kept)}\n`);
}

/** Atomic write. Returns true if the file changed (or would change in dry-run). */
export function writeText(ctx: Ctx, p: string, content: string): boolean {
  const prev = readText(p);
  if (prev === content) return false;
  if (ctx.changes) {
    // A dry run writes nothing, so a file shared by two tools (~/.agents/skills) would be "changed" twice.
    if (!ctx.changes.some((c) => c.path === p && c.after === content)) ctx.changes.push({ path: p, before: prev, after: content });
    if (ctx.dryRun) return true;
  } else if (ctx.dryRun) {
    ctx.out(`  [dry-run] ${prev === null ? 'create' : 'update'} ${pretty(p, ctx)}`);
    return true;
  }
  makeDir(ctx, path.dirname(p));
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
  makeDir(ctx, path.dirname(p));
  fs.appendFileSync(p, content);
}

export function removePath(ctx: Ctx, p: string): boolean {
  if (!fs.existsSync(p)) return false;
  if (ctx.changes) {
    if (!ctx.changes.some((c) => c.path === p && c.after === null)) {
      const dir = fs.statSync(p).isDirectory();
      ctx.changes.push({ path: p, before: dir ? null : readText(p), after: null, ...(dir ? { dir } : {}) });
    }
    if (ctx.dryRun) return true;
  } else if (ctx.dryRun) {
    ctx.out(`  [dry-run] remove ${pretty(p, ctx)}`);
    return true;
  }
  fs.rmSync(p, { recursive: true, force: true });
  return true;
}

export function ensureDir(ctx: Ctx, p: string): void {
  if (ctx.dryRun || fs.existsSync(p)) return;
  makeDir(ctx, p);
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

/** Expand `*` (within one path segment) and `**` (any depth) in an absolute pattern. Files only. */
export function expandGlob(pattern: string): string[] {
  const parts = pattern.split(/[\\/]/);
  const first = parts.findIndex((p) => p.includes('*'));
  if (first === -1) return fs.existsSync(pattern) && fs.statSync(pattern).isFile() ? [pattern] : [];
  const root = parts.slice(0, first).join(path.sep) || path.sep;
  const out: string[] = [];
  const segRe = (seg: string) => new RegExp(`^${seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  const walk = (dir: string, rest: string[], depth: number): void => {
    if (depth > 12) return;
    const [seg, ...tail] = rest;
    if (seg === undefined) return;
    let names: string[];
    try {
      names = fs.readdirSync(dir).sort();
    } catch {
      return;
    }
    if (seg === '**') {
      walk(dir, tail, depth + 1); // zero directories
      for (const n of names) {
        const p = path.join(dir, n);
        if (isDir(p)) walk(p, rest, depth + 1);
      }
      return;
    }
    const re = segRe(seg);
    for (const n of names) {
      if (!re.test(n)) continue;
      const p = path.join(dir, n);
      if (tail.length) {
        if (isDir(p)) walk(p, tail, depth + 1);
      } else if (isFile(p)) out.push(p);
    }
  };
  walk(root, parts.slice(first), 0);
  return [...new Set(out)];
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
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

/**
 * What a Windows `.cmd`/`.bat` shim really runs, so it can be started without a shell. Running a shim needs
 * cmd.exe, which takes arguments unquoted: a prompt's `&` or `|` runs as a command, a newline cuts the rest
 * off, and an empty argument (Claude's `--tools ""`) disappears. npm's shims end in
 * `"%dp0%\<target>" %*` (after `"%_prog%"` for a script run by node), which names the target outright.
 * Returns null for a shim of any other shape.
 */
export function resolveCmdShim(bin: string, nodeBin = process.execPath): { command: string; prefix: string[] } | null {
  let text: string;
  try {
    text = fs.readFileSync(bin, 'utf8');
  } catch {
    return null;
  }
  const m = /"%~?dp0%?\\?([^"%]+)"\s+%\*/.exec(text);
  if (!m) return null;
  const dir = path.dirname(bin);
  const target = path.join(dir, ...m[1]!.split(/[\\/]/).filter(Boolean));
  if (!fs.existsSync(target)) return null;
  if (/\.(c|m)?js$/i.test(target)) {
    const local = path.join(dir, 'node.exe');
    return { command: fs.existsSync(local) ? local : nodeBin, prefix: [target] };
  }
  if (/\.exe$/i.test(target)) return { command: target, prefix: [] };
  return null;
}

/**
 * What starts a command the user wrote beside a file of theirs: `./` is that file's folder, `node` the one Friday runs
 * on, anything else is looked up there and then on the PATH. Null when it isn't on this computer.
 */
export function localCommand(ctx: Ctx, dir: string, argv: string[]): [string | null, string[]] {
  const local = (a: string) => (a.startsWith('./') || a.startsWith('.\\') ? path.join(dir, a.slice(2)) : a);
  const [cmd = '', ...rest] = argv;
  const args = rest.map(local);
  if (cmd === 'node') return [process.execPath, args];
  const bin = path.isAbsolute(cmd) ? cmd : cmd.startsWith('.') ? local(cmd) : exists(path.join(dir, cmd)) ? path.join(dir, cmd) : findBin(cmd, ctx);
  const shim = bin && /\.(cmd|bat)$/i.test(bin) ? resolveCmdShim(bin) : null;
  return shim ? [shim.command, [...shim.prefix, ...args]] : [bin, args];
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

/** A JSON file's value, or `fallback` when it is missing or can't be read. */
export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readText(file) ?? '') as T;
  } catch {
    return fallback;
  }
}

/** A path in ~/.friday/.cache: Friday's own state, which ignores itself in git so it never reaches memory's history. */
export function cacheFile(ctx: Ctx, ...parts: string[]): string {
  const root = path.join(ctx.fridayHome, '.cache');
  // Only in a home that is there: looking something up before setup leaves no folder behind.
  if (exists(ctx.fridayHome) && !exists(path.join(root, '.gitignore'))) writeText(ctx, path.join(root, '.gitignore'), '*\n');
  return path.join(root, ...parts);
}
