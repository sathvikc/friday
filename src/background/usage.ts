import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import { readText, writeText } from '../lib/fsx.js';

/**
 * When each skill, tool and topic was last used, for the curator (curator.ts). Keys are `<kind>:<name>`,
 * values ISO times. Kept in .cache (out of git): it changes on every recall and means nothing elsewhere.
 */
export type UsageKind = 'skill' | 'tool' | 'topic';

export const usagePath = (ctx: Ctx) => path.join(ctx.fridayHome, '.cache', 'usage.json');

export function readUsage(ctx: Ctx): Record<string, string> {
  try {
    return JSON.parse(readText(usagePath(ctx)) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/** Mark items used at `when` (default now). Never moves a date backwards. */
export function noteUse(ctx: Ctx, items: Array<{ kind: UsageKind; name: string }>, when: Date = ctx.now()): void {
  if (!items.length || ctx.dryRun) return;
  const all = readUsage(ctx);
  const iso = when.toISOString();
  let changed = false;
  for (const i of items) {
    const k = `${i.kind}:${i.name}`;
    if (!all[k] || all[k]! < iso) {
      all[k] = iso;
      changed = true;
    }
  }
  if (!changed) return;
  const dir = path.dirname(usagePath(ctx));
  if (readText(path.join(dir, '.gitignore')) === null) writeText(ctx, path.join(dir, '.gitignore'), '*\n');
  writeText(ctx, usagePath(ctx), `${JSON.stringify(all)}\n`);
}
