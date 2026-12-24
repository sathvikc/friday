import { createHash } from 'node:crypto';
import { type Ctx, pretty } from '../lib/context.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { extractBlock } from '../lib/block.js';
import { cacheFile, readJson, writeText } from '../lib/fsx.js';
import { instructionTarget } from './instructions.js';
import { proposeRules } from '../background/job.js';

/**
 * Lines someone wrote into Friday's part of a harness's file, there instead of in ~/.friday. The next sync writes that
 * part again, so they would be lost without a word. They go to `friday review` instead: a yes makes one a rule in every
 * harness.
 *
 * What Friday wrote there before is remembered as hashes of its lines, kept long enough that a restored backup or an
 * older copy of the file isn't taken for the user's words.
 */

const KEEP = 3000;
const MOST = 10;
const hash = (line: string) => createHash('sha256').update(line).digest('base64url').slice(0, 11);
const linesOf = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
/** Kept per file, not per harness: two can share one. */
const file = (ctx: Ctx, a: HarnessSpec) => cacheFile(ctx, 'written', `${pretty(instructionTarget(ctx, a), ctx).replace(/[^\w.-]+/g, '_')}.json`);

/** The lines in `existing` that Friday never wrote there. None when it hasn't kept count yet. */
export function writtenThere(ctx: Ctx, a: HarnessSpec, existing: string | null, next = ''): string[] {
  const part = a.instructions.mode === 'file' ? existing : extractBlock(existing);
  const known = readJson<string[]>(file(ctx, a), []);
  if (!part || !known.length) return [];
  const ours = new Set([...known, ...linesOf(next).map(hash)]);
  return linesOf(part)
    .filter((l) => !ours.has(hash(l)) && !/^(#|<!--|```|---|- \d{4}-\d{2}-\d{2} )/.test(l))
    .map((l) => l.replace(/^(?:[-*+]|\d+[.)])\s+/, ''))
    .filter((l) => l.length >= 8 && l.length <= 400)
    .slice(0, MOST);
}

/** Keep what was written there for review, and remember what Friday writes now. Returns the lines kept. */
export function pullBack(ctx: Ctx, a: HarnessSpec, existing: string | null, next: string): string[] {
  const found = writtenThere(ctx, a, existing, next);
  const kept = found.length ? proposeRules(ctx, found.map((text) => ({ text })), a.id) : [];
  const now = linesOf(a.instructions.mode === 'file' ? next : (extractBlock(next) ?? '')).map(hash);
  const before = readJson<string[]>(file(ctx, a), []);
  const all = [...new Set([...now, ...before])].slice(0, KEEP);
  if (all.length !== before.length || all.some((h, i) => h !== before[i])) writeText(ctx, file(ctx, a), `${JSON.stringify(all)}\n`);
  return kept;
}

/** What to say after a sync that found some. */
export const pulledWords = (n: number, name: string): string =>
  `You wrote ${n === 1 ? 'a line' : `${n} lines`} into my part of ${name}'s file. I write that part, so ${n === 1 ? 'it is' : 'they are'} in \`friday review\` now: a yes keeps ${n === 1 ? 'it' : 'one'} for every harness`;

