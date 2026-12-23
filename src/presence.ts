import fs from 'node:fs';
import path from 'node:path';
import type { AdapterSpec } from './adapters/types.js';
import { loadAdapters } from './adapters/registry.js';
import { adapterPaths } from './backup.js';
import { hasBlock, removeBlock } from './block.js';
import { removeWritableRoot } from './codex-sandbox.js';
import type { Config } from './config.js';
import { type Ctx, resolvePath } from './context.js';
import { exists, findBin, listDir, readText } from './fsx.js';
import { onlyOurHooks } from './hooks.js';
import { isOurSubagent } from './subagents.js';

/**
 * Whether a harness is on this computer. Its command or its own folder says so, but not what Friday put
 * there: a folder with nothing in it but Friday's files is Friday's, not the harness's.
 */
export function detectAdapter(ctx: Ctx, a: AdapterSpec): { detected: boolean; via?: string } {
  for (const p of a.detect.paths ?? []) {
    const full = resolvePath(p, ctx);
    if (exists(full) && !onlyOurs(ctx, full)) return { detected: true, via: full };
  }
  for (const b of a.detect.bins ?? []) {
    const found = findBin(b, ctx);
    if (found) return { detected: true, via: found };
  }
  return { detected: false };
}

/** The harnesses to show in a list: the usual ones, and of the others those that are here or picked. */
export function listed(ctx: Ctx, cfg?: Pick<Config, 'harnesses' | 'waiting'>): AdapterSpec[] {
  return loadAdapters(ctx).filter((a) => !a.onlyIfHere || cfg?.harnesses.includes(a.id) || cfg?.waiting.includes(a.id) || detectAdapter(ctx, a).detected);
}

/** Harnesses the user picked that weren't here then, and are now. */
export function arrived(ctx: Ctx, cfg: Config): AdapterSpec[] {
  return cfg.waiting.length ? loadAdapters(ctx).filter((a) => cfg.waiting.includes(a.id) && detectAdapter(ctx, a).detected) : [];
}

const inside = (dir: string, p: string) => p === dir || p.startsWith(dir + path.sep);

function onlyOurs(ctx: Ctx, dir: string): boolean {
  // Only a folder Friday writes in can be Friday's.
  const near = loadAdapters(ctx).filter((a) => adapterPaths(ctx, a).some((p) => inside(dir, p)) || (a.agents && inside(dir, resolvePath(a.agents.dir, ctx))));
  if (!near.length) return false;
  if (fs.statSync(dir).isFile()) return near.some((a) => ours(ctx, a, dir));
  const queue = [dir];
  // Files before folders: a harness that is here has a file of its own near the top, so this ends at once.
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    if (exists(path.join(at, '.friday-managed'))) continue;
    for (const name of listDir(at)) {
      const p = path.join(at, name);
      if (fs.lstatSync(p).isDirectory()) queue.push(p);
      else if (!near.some((a) => ours(ctx, a, p))) return false;
    }
  }
  return true;
}

/** A file that would be gone if Friday took its own part out of it. */
function ours(ctx: Ctx, a: AdapterSpec, file: string): boolean {
  if (a.agents && isOurSubagent(ctx, a, file)) return true;
  if (!adapterPaths(ctx, a).includes(file)) return false;
  const text = readText(file) ?? '';
  if (a.hooks && file === resolvePath(a.hooks.file, ctx)) return onlyOurHooks(ctx, a, text);
  if (a.sandbox && file === resolvePath(a.sandbox.config, ctx) && removeWritableRoot(text, ctx.fridayHome).trim() === '') return true;
  return hasBlock(text) && (a.instructions.mode === 'file' || removeBlock(text).trim() === '');
}
