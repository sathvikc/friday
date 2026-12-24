import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, FridayError, resolvePath } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { ensureDir, exists, listDir, readText, removePath } from '../lib/fsx.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { skillsSourceDir } from '../memory/memory.js';

/**
 * Backup sets: before install, uninstall, sync or restore touch files outside ~/.friday, Friday
 * snapshots every file and skill folder it may write into one set, so an upgrade can be rolled
 * back in one step. Sets where nothing ended up changing are dropped; the newest `keep` are kept.
 *
 * Memory itself (~/.friday) isn't in here: it has its own git history (`friday undo --list`, `undo`).
 */
export interface BackupEntry {
  /** Absolute path on this machine. */
  path: string;
  existed: boolean;
  kind: 'file' | 'dir';
  /** Where the copy lives inside the set (relative), when it existed. */
  stored?: string;
}

export interface BackupSet {
  id: string;
  created: string;
  reason: string;
  tools: string[];
  /** Tools Friday was installed into before the operation; restore puts friday.json back too. */
  harnesses: string[];
  /** MCP registrations before the operation. */
  mcp?: Record<string, string[]>;
  entries: BackupEntry[];
}

const MANIFEST = 'manifest.json';

export function backupsDir(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'backups');
}

/** Every path a harness's install, sync or uninstall can write. */
export function harnessPaths(ctx: Ctx, harness: HarnessSpec): string[] {
  const paths = [resolvePath(harness.instructions.path, ctx), ...(harness.instructions.preferExisting ?? []).map((p) => resolvePath(p, ctx))];
  if (harness.sandbox) paths.push(resolvePath(harness.sandbox.config, ctx));
  if (harness.hooks) paths.push(resolvePath(harness.hooks.file, ctx));
  if (harness.mcp && harness.mcp.backup !== false) paths.push(resolvePath(harness.mcp.config, ctx));
  if (harness.skills) {
    const dir = resolvePath(harness.skills.dir, ctx);
    const names = new Set(listDir(skillsSourceDir(ctx)));
    for (const name of listDir(dir)) if (exists(path.join(dir, name, '.friday-managed'))) names.add(name);
    for (const name of names) paths.push(path.join(dir, name));
  }
  return paths;
}

function copyTree(src: string, dest: string): void {
  fs.cpSync(src, dest, { recursive: true, force: true, errorOnExist: false });
}

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');
}

function snapshot(set: BackupSet, dir: string): void {
  const seen = new Set<string>();
  let n = 0;
  for (const entry of set.entries) {
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    if (!fs.existsSync(entry.path)) continue;
    entry.existed = true;
    entry.kind = fs.statSync(entry.path).isDirectory() ? 'dir' : 'file';
    entry.stored = `files/${n++}-${path.basename(entry.path)}`;
    copyTree(entry.path, path.join(dir, entry.stored));
  }
  set.entries = set.entries.filter((e, i, all) => all.findIndex((x) => x.path === e.path) === i);
  fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(set, null, 2) + '\n');
}

function sameTree(a: string, b: string): boolean {
  const sa = fs.statSync(a, { throwIfNoEntry: false });
  const sb = fs.statSync(b, { throwIfNoEntry: false });
  if (!sa || !sb) return !sa && !sb;
  if (sa.isDirectory() !== sb.isDirectory()) return false;
  if (!sa.isDirectory()) return sa.size === sb.size && fs.readFileSync(a).equals(fs.readFileSync(b));
  const na = listDir(a);
  const nb = listDir(b);
  return na.length === nb.length && na.every((n, i) => n === nb[i] && sameTree(path.join(a, n), path.join(b, n)));
}

function unchanged(dir: string, set: BackupSet): boolean {
  return set.entries.every((e) => (e.existed ? sameTree(path.join(dir, e.stored!), e.path) : !fs.existsSync(e.path)));
}

/** Newest first. */
export function listBackups(ctx: Ctx): BackupSet[] {
  const sets: BackupSet[] = [];
  for (const name of listDir(backupsDir(ctx))) {
    const raw = readText(path.join(backupsDir(ctx), name, MANIFEST));
    if (!raw) continue;
    try {
      sets.push(JSON.parse(raw) as BackupSet);
    } catch {
      /* not a set */
    }
  }
  return sets.sort((a, b) => (a.id < b.id ? 1 : -1));
}

export const removeBackup = (ctx: Ctx, b: BackupSet): void => fs.rmSync(path.join(backupsDir(ctx), b.id), { recursive: true, force: true });

function prune(ctx: Ctx, keep: number): void {
  for (const old of listBackups(ctx).slice(Math.max(1, keep))) removeBackup(ctx, old);
}

/**
 * Snapshot what `harnesses` may touch, run `op`, keep the set only if something changed.
 * Returns the op's result and the kept set's id.
 */
export function withBackup<T>(ctx: Ctx, cfg: Config, reason: string, harnesses: HarnessSpec[], op: () => T, opts: { always?: boolean } = {}): { result: T; backup?: string } {
  if (ctx.dryRun || !harnesses.length) return { result: op() };
  // <time>-<seq>-<reason>: sorts chronologically even when several land in the same second.
  const t = stamp(ctx.now());
  const seq = Math.max(0, ...listDir(backupsDir(ctx)).filter((n) => n.startsWith(`${t}-`)).map((n) => Number(n.slice(t.length + 1, t.length + 3)) || 0)) + 1;
  const id = `${t}-${String(seq).padStart(2, '0')}-${reason.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
  const dir = path.join(backupsDir(ctx), id);
  fs.mkdirSync(dir, { recursive: true });
  const set: BackupSet = {
    id,
    created: ctx.now().toISOString(),
    reason,
    tools: harnesses.map((a) => a.id),
    harnesses: [...cfg.harnesses],
    mcp: { ...(cfg.mcp ?? {}) },
    entries: harnesses.flatMap((a) => harnessPaths(ctx, a)).map((p) => ({ path: p, existed: false, kind: 'file' as const })),
  };
  snapshot(set, dir);
  let result: T;
  try {
    result = op();
  } finally {
    if (!opts.always && unchanged(dir, set)) fs.rmSync(dir, { recursive: true, force: true });
  }
  const kept = exists(dir);
  if (kept) prune(ctx, cfg.backups.keep);
  return { result, backup: kept ? id : undefined };
}

/** Put every path in a set back the way it was. Paths that didn't exist then are removed. */
export function restoreBackup(ctx: Ctx, set: BackupSet): string[] {
  const dir = path.join(backupsDir(ctx), set.id);
  const touched: string[] = [];
  for (const e of set.entries) {
    if (e.existed) {
      const src = path.join(dir, e.stored!);
      if (!fs.existsSync(src)) throw new FridayError(`Backup ${set.id} is missing ${e.stored}.`);
      if (sameTree(src, e.path)) continue;
      if (ctx.dryRun) {
        ctx.out(`  [dry-run] restore ${e.path}`);
      } else {
        fs.rmSync(e.path, { recursive: true, force: true });
        ensureDir(ctx, path.dirname(e.path));
        copyTree(src, e.path);
      }
      touched.push(e.path);
    } else if (removePath(ctx, e.path)) {
      touched.push(e.path);
    }
  }
  return touched;
}

export function findBackup(ctx: Ctx, id?: string): BackupSet {
  const sets = listBackups(ctx);
  if (!sets.length) throw new FridayError('No backups yet. Friday makes one whenever install, uninstall or sync changes files.');
  if (!id) return sets[0]!;
  const n = Number(id);
  const hit = Number.isInteger(n) && n >= 1 && n <= sets.length ? sets[n - 1] : sets.find((s) => s.id === id || s.id.startsWith(id));
  if (!hit) throw new FridayError(`No backup "${id}". Run \`friday backup list\`.`);
  return hit;
}
