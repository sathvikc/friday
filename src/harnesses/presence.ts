import fs from 'node:fs';
import path from 'node:path';
import type { HarnessSpec } from './types.js';
import { loadHarnesses } from './registry.js';
import { harnessPaths } from '../install/backup.js';
import { hasBlock, removeBlock } from '../lib/block.js';
import { removeWritableRoot } from '../install/codex-sandbox.js';
import type { Config } from '../home/config.js';
import { type Ctx, resolvePath } from '../lib/context.js';
import { exists, findBin, listDir, readText } from '../lib/fsx.js';
import { onlyOurHooks } from '../install/hooks.js';
import { isOurSubagent } from '../install/subagents.js';

/**
 * Whether a harness is on this computer. Its command or its own folder says so, but not what Friday put
 * there: a folder with nothing in it but Friday's files is Friday's, not the harness's.
 */
export function detectHarness(ctx: Ctx, a: HarnessSpec): { detected: boolean; via?: string } {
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
export function listed(ctx: Ctx, cfg?: Pick<Config, 'harnesses' | 'waiting'>): HarnessSpec[] {
  return loadHarnesses(ctx).filter((a) => !a.onlyIfHere || cfg?.harnesses.includes(a.id) || cfg?.waiting.includes(a.id) || detectHarness(ctx, a).detected);
}

/** Harnesses the user picked that weren't here then, and are now. */
export function arrived(ctx: Ctx, cfg: Config): HarnessSpec[] {
  return cfg.waiting.length ? loadHarnesses(ctx).filter((a) => cfg.waiting.includes(a.id) && detectHarness(ctx, a).detected) : [];
}

const inside = (dir: string, p: string) => p === dir || p.startsWith(dir + path.sep);

function onlyOurs(ctx: Ctx, dir: string): boolean {
  // Only a folder Friday writes in can be Friday's.
  const near = loadHarnesses(ctx).filter((a) => harnessPaths(ctx, a).some((p) => inside(dir, p)) || (a.agents && inside(dir, resolvePath(a.agents.dir, ctx))));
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
function ours(ctx: Ctx, a: HarnessSpec, file: string): boolean {
  if (a.agents && isOurSubagent(ctx, a, file)) return true;
  if (!harnessPaths(ctx, a).includes(file)) return false;
  const text = readText(file) ?? '';
  if (a.hooks && file === resolvePath(a.hooks.file, ctx)) return onlyOurHooks(ctx, a, text);
  if (a.sandbox && file === resolvePath(a.sandbox.config, ctx) && removeWritableRoot(text, ctx.fridayHome).trim() === '') return true;
  return hasBlock(text) && (a.instructions.mode === 'file' || removeBlock(text).trim() === '');
}
