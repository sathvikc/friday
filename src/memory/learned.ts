import { type Ctx } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { cacheFile, readJson, readText, writeText } from '../lib/fsx.js';
import { CURATED, cleanForPrompt, curatedPath, dayKey } from './memory.js';

/**
 * What Friday learned about the user from their chats, in USER.md, MEMORY.md and SOUL.md. It has a part of its
 * own at the end of each file, so what the user wrote and what Friday picked up never mix:
 * - what the user wrote comes first and is never changed, repeated or contradicted;
 * - a learned line the user edits becomes theirs, and one they delete isn't learned again;
 * - learned lines only use the room the user's own leave under the file's cap, oldest out first.
 * RULES.md isn't learned: how the AI must work waits for the user's yes (`friday review`).
 */
export const LEARNABLE = ['user', 'memory', 'soul'] as const;
export type Learnable = (typeof LEARNABLE)[number];

const HEADING = '## Learned from your chats';
const INTRO = '<!-- Friday adds to this part in the background. What you write above it always comes first.\n     Change a line and it is yours; delete one and it stays gone. -->';

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A file as the user's own part and the learned lines. Anything else the user wrote among those is theirs too. */
export function splitLearned(raw: string): { own: string; learned: string[] } {
  const at = raw.search(/^## Learned from your chats\s*$/m);
  if (at === -1) return { own: raw, learned: [] };
  const [, ...lines] = raw.slice(at).replace(INTRO, '').split('\n');
  const next = lines.findIndex((l) => /^#{1,2} /.test(l));
  const section = next === -1 ? lines : lines.slice(0, next);
  const theirs = [...section.filter((l) => l.trim() && !/^- \S/.test(l)), ...(next === -1 ? [] : lines.slice(next))];
  return {
    own: raw.slice(0, at) + (theirs.length ? `${theirs.join('\n')}\n` : ''),
    learned: section.filter((l) => /^- \S/.test(l)).map((l) => l.slice(2).trim()),
  };
}

/** The learned lines there is room for beside the user's own, oldest out first. */
export function fitLearned(own: string, learned: string[], cap: number): string[] {
  const out = [...learned];
  while (out.length && cleanForPrompt(own).length + out.reduce((n, t) => n + t.length + 3, 0) > cap) out.shift();
  return out;
}

/** Every line Friday wrote, by file: when, so it knows its own lines and the ones the user took out. */
type Written = Partial<Record<Learnable, Record<string, string>>>;
const stateFile = (ctx: Ctx) => cacheFile(ctx, 'learned.json');

export interface ProfileLine {
  file: Learnable;
  text: string;
  /** Friday wrote it, so a newer chat may correct it. */
  learned: boolean;
}

/** What the files say now, the user's lines first, for the model to build on. */
export function profileLines(ctx: Ctx): ProfileLine[] {
  const written = readJson<Written>(stateFile(ctx), {});
  return LEARNABLE.flatMap((file) => {
    const { own, learned } = splitLearned(readText(curatedPath(ctx, file)) ?? '');
    const theirs = cleanForPrompt(own).split('\n').map((l) => l.replace(/^- /, '').trim()).filter(Boolean);
    return [...theirs.map((text) => ({ file, text, learned: false })), ...learned.map((text) => ({ file, text, learned: !!written[file]?.[text] }))];
  });
}

export interface NewLine {
  file: Learnable;
  text: string;
  /** The learned line this one corrects. */
  replaces?: string;
}

/** Add what a chat showed. Returns the lines that were new. */
export function learnProfile(ctx: Ctx, cfg: Config, lines: NewLine[]): NewLine[] {
  const written = readJson<Written>(stateFile(ctx), {});
  const today = dayKey(ctx.now());
  const added: NewLine[] = [];
  for (const file of LEARNABLE) {
    const raw = readText(curatedPath(ctx, file)) ?? `# ${CURATED[file].replace('.md', '')}\n`;
    const { own, learned } = splitLearned(raw);
    const mine = (written[file] ??= {});
    const has = new Set([...own.split('\n').map((l) => norm(l.replace(/^- /, ''))), ...learned.map(norm)]);
    const gone = new Set(Object.keys(mine).filter((t) => !learned.includes(t)).map(norm));
    const next = [...learned];
    for (const l of lines.filter((x) => x.file === file)) {
      const text = l.text.replace(/\s+/g, ' ').trim();
      if (!text || has.has(norm(text)) || gone.has(norm(text))) continue;
      const old = l.replaces && mine[l.replaces] ? next.indexOf(l.replaces) : -1;
      if (old !== -1) {
        delete mine[l.replaces!];
        next.splice(old, 1);
      }
      next.push(text);
      has.add(norm(text));
      mine[text] = today;
      added.push({ ...l, text });
    }
    if (!added.some((a) => a.file === file)) continue;
    const fit = fitLearned(own, next, cfg.caps[file]);
    for (const out of next.slice(0, next.length - fit.length)) delete mine[out];
    const kept = added.filter((a) => a.file !== file || fit.includes(a.text));
    added.splice(0, added.length, ...kept);
    writeText(ctx, curatedPath(ctx, file), joinLearned(own, fit));
  }
  if (added.length) writeText(ctx, stateFile(ctx), `${JSON.stringify(written)}\n`);
  return added;
}

export function joinLearned(own: string, learned: string[]): string {
  const top = own.replace(/\s*$/, '\n');
  return learned.length ? `${top}\n${HEADING}\n${INTRO}\n${learned.map((l) => `- ${l}`).join('\n')}\n` : top;
}

/** What was learned since a day, newest first, for `friday status`. */
export function recentlyLearned(ctx: Ctx, since: string): Array<{ file: Learnable; text: string }> {
  const written = readJson<Written>(stateFile(ctx), {});
  return LEARNABLE.flatMap((file) => {
    const { learned } = splitLearned(readText(curatedPath(ctx, file)) ?? '');
    return learned.filter((t) => (written[file]?.[t] ?? '') >= since).map((text) => ({ file, text, day: written[file]![text]! }));
  })
    .sort((a, b) => b.day.localeCompare(a.day))
    .map(({ file, text }) => ({ file, text }));
}

