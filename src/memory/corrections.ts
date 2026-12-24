import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import { cacheFile, readText, writeText } from '../lib/fsx.js';
import { memoryDir } from '../home/layout.js';
import { sameWords } from './memory.js';
import { scrubSecrets } from '../lib/scrub.js';

/**
 * Times the user had to put the AI right without saying it as a rule, and rules they already have but had to say again,
 * in ~/.friday/memory/corrections.md:
 *
 *   ## Give prices with tax
 *   - 2026-12-01 (claude) "with tax, please"
 *   - 2026-12-06 (codex) "you left the tax out again"
 *
 * Once can be about that one task. The second chat makes it a rule for `friday review`, with both quotes as the reason
 * (`PROPOSE_AT`). A rule said again in three chats isn't working as words, so a hook that checks it is suggested
 * (`CHECK_AT`). Nothing here changes what an AI does until the user says yes. Delete a line, or a heading with its lines,
 * and Friday forgets it.
 */

export const PROPOSE_AT = 2;
export const CHECK_AT = 3;
/** Most headings kept; the ones seen longest ago go first. */
const KEEP = 60;

export interface Correction {
  rule: string;
  seen: Array<{ day: string; tool: string; said: string }>;
}

export const correctionsPath = (ctx: Ctx) => path.join(memoryDir(ctx), 'corrections.md');
const HEADER = ['# Corrections', '<!-- What you had to put right, and how often. The second chat makes it a rule for you to review. Delete what is wrong. -->'];
const SEEN_RE = /^- (\d{4}-\d{2}-\d{2}) \(([\w-]+)\) "(.*)"$/;

export function readCorrections(ctx: Ctx): Correction[] {
  const out: Correction[] = [];
  for (const l of (readText(correctionsPath(ctx)) ?? '').split('\n')) {
    const head = /^## (.+)$/.exec(l.trim());
    const seen = SEEN_RE.exec(l.trim());
    if (head) out.push({ rule: head[1]!, seen: [] });
    else if (seen) out.at(-1)?.seen.push({ day: seen[1]!, tool: seen[2]!, said: seen[3]! });
  }
  return out;
}

const plain = (t: string) => scrubSecrets(t).text.replace(/["\s]+/g, ' ').trim();

/** Add what one chat showed, once per chat, and give back how it stands now. The same quote again is the same chat read twice. */
export function noteCorrection(ctx: Ctx, rule: string, at: { day: string; tool: string; said: string }): Correction | undefined {
  const text = plain(rule).slice(0, 300);
  const said = plain(at.said).slice(0, 200);
  if (!text || !said) return undefined;
  const all = readCorrections(ctx);
  let c = all.find((x) => sameWords(x.rule, text));
  if (!c) all.push((c = { rule: text, seen: [] }));
  if (c.seen.some((s) => s.said === said && s.tool === at.tool)) return undefined;
  c.seen.push({ day: at.day, tool: at.tool, said });
  const kept = all.length > KEEP ? [...all].sort((a, b) => (b.seen.at(-1)?.day ?? '').localeCompare(a.seen.at(-1)?.day ?? '')).slice(0, KEEP) : all;
  writeText(ctx, correctionsPath(ctx), `${[...HEADER, ...kept.flatMap((x) => ['', `## ${x.rule}`, ...x.seen.map((s) => `- ${s.day} (${s.tool}) "${s.said}"`)])].join('\n')}\n`);
  return c;
}

// ---------- ideas seen in one chat ----------

type SeenIdeas = Record<string, { why: string; chats: string[] }>;
const seenFile = (ctx: Ctx) => cacheFile(ctx, 'ideas-seen.json');

function readSeen(ctx: Ctx): SeenIdeas {
  try {
    return JSON.parse(readText(seenFile(ctx)) ?? '') as SeenIdeas;
  } catch {
    return {};
  }
}

/** Ideas one chat gave rise to, so the next chat that shows the same one can say so. */
export const ideasSeenOnce = (ctx: Ctx): string[] => Object.entries(readSeen(ctx)).map(([k, v]) => `${k}: ${v.why}`);

/** True once a second chat showed the same idea: work done by hand in one chat isn't yet work that repeats. */
export function ideaRepeats(ctx: Ctx, kind: string, name: string, why: string, chats: string[]): boolean {
  const all = readSeen(ctx);
  const key = `${kind} ${name}`;
  const seen = [...new Set([...(all[key]?.chats ?? []), ...chats])];
  delete all[key];
  const repeats = seen.length >= PROPOSE_AT;
  if (!repeats) all[key] = { why: scrubSecrets(why).text.slice(0, 200), chats: seen };
  writeText(ctx, seenFile(ctx), `${JSON.stringify(Object.fromEntries(Object.entries(all).slice(-40)))}\n`);
  return repeats;
}
