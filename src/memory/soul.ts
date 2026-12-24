import { createHash } from 'node:crypto';
import type { Ctx } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { cacheFile, readText, writeText } from '../lib/fsx.js';
import { splitLearned } from './learned.js';
import { cleanForPrompt, curatedPath, readCurated } from './memory.js';
import { PURPOSE } from '../install/templates.js';

/**
 * Bringing what the AI is here for (PURPOSE) to a SOUL.md from before 0.9.0. A file that is still a starter gets it on
 * `friday sync`, which every update ends with. One the user changed is theirs: `friday review` asks. Either way it comes
 * up once, so lines the user takes out again stay out.
 */

/** The tone lines of every starter there has been (2026-12-07, 12-14, 12-22), without the name, as `print` gives them. */
const STARTERS = ['ad8876a45333f704c33dee5ac74a154f02bab54b', 'b5ff082123c09e707b8950046b52690685eb91a3', '0adcb0aca9593126d8187b81afd7ebcd5ecd446c'];

const VIBE = '- Vibe: sharp, warm, a little dry';

/** The user's own part, down to what tells a starter from a changed one: a name is picked at setup, a comment is no line. */
export function print(own: string): string {
  const lines = cleanForPrompt(own).split('\n').map((l) => l.trim());
  return createHash('sha1').update(lines.filter((l) => l && l !== VIBE && !/^-?\s*Name:/i.test(l)).join('\n')).digest('hex');
}

const doneFile = (ctx: Ctx) => cacheFile(ctx, 'purpose');
const file = (ctx: Ctx) => curatedPath(ctx, 'soul');

/** It is in the file, or the user said no: don't bring it up again. */
export function settlePurpose(ctx: Ctx): void {
  writeText(ctx, doneFile(ctx), 'settled\n');
}

/** What this home's SOUL.md needs: nothing, the lines, or a question to the user first. */
export function purposeState(ctx: Ctx): 'settled' | 'starter' | 'ask' {
  const raw = readText(file(ctx));
  if (raw === null || readText(doneFile(ctx)) !== null || raw.includes(PURPOSE.split('\n')[0]!)) return 'settled';
  return STARTERS.includes(print(splitLearned(raw).own)) ? 'starter' : 'ask';
}

/** Put the lines at the end of the user's own part, before what Friday learned. Nothing else in the file changes. */
export function addPurpose(ctx: Ctx): void {
  const raw = readText(file(ctx)) ?? '# Soul\n';
  const at = raw.search(/^## Learned from your chats\s*$/m);
  const [own, learned] = at === -1 ? [raw, ''] : [raw.slice(0, at), raw.slice(at)];
  writeText(ctx, file(ctx), `${own.trimEnd()}\n\n${PURPOSE}\n${learned ? `\n${learned}` : ''}`);
  settlePurpose(ctx);
}

/** On `friday sync`: a starter gets the lines. Returns what to tell the user. */
export function updateSoul(ctx: Ctx): string | undefined {
  const state = purposeState(ctx);
  if (state === 'settled') {
    if (readText(doneFile(ctx)) === null) settlePurpose(ctx);
    return undefined;
  }
  if (state === 'ask') return "SOUL.md can say what your AI is here for now. Yours has your own changes, so I left it: `friday review` shows the lines and asks";
  addPurpose(ctx);
  return 'SOUL.md now says what your AI is here for. `friday edit soul` changes it';
}

/** A line for when the file is over its cap, which only `doctor` would show otherwise. */
export function soulOverCap(ctx: Ctx, cfg: Config): string {
  const used = readCurated(ctx, 'soul').length;
  return used > cfg.caps.soul ? ` It is ${used} characters now, over its cap of ${cfg.caps.soul}: \`friday edit soul\` to shorten it` : '';
}
