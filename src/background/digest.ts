/**
 * `inbox/digest.md`: one line for each thing an agent found, until the user ticks it or it is solved. No model.
 */

import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import { readText, writeText } from '../lib/fsx.js';
import { dayKey } from '../memory/memory.js';

const DAY = 86_400_000;

export function digestPath(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'inbox', 'digest.md');
}

// ---------- the digest ----------

export const KEY_RE = /<!-- k:(.+?) -->/;

export function readDigest(ctx: Ctx): string[] {
  return (readText(digestPath(ctx)) ?? '# Digest\n').split('\n');
}

/** Rewrite the digest: today's section first, sections older than 14 days dropped. */
export function writeDigest(ctx: Ctx, lines: string[]): void {
  const now = ctx.now();
  const min = dayKey(new Date(now.getTime() - 14 * DAY));
  const sections = new Map<string, string[]>();
  let cur: string | null = null;
  for (const l of lines) {
    const h = /^## (\d{4}-\d{2}-\d{2})$/.exec(l);
    if (h) {
      cur = h[1]!;
      if (!sections.has(cur)) sections.set(cur, []);
    } else if (cur && l.startsWith('- ')) sections.get(cur)!.push(l);
  }
  const days = [...sections.keys()].filter((d) => d >= min && sections.get(d)!.length).sort().reverse();
  const out = ['# Digest', '<!-- What your background agents found. Tick a line ([x]) or run `friday review` when it is handled; ticked items are not raised again unless they change. -->', ''];
  for (const d of days) out.push(`## ${d}`, ...sections.get(d)!, '');
  writeText(ctx, digestPath(ctx), out.join('\n'));
}

/** Add one line to today's digest for something outside a program (a drafted tool), replacing its older unticked line. */
export function addDigestLine(ctx: Ctx, source: string, text: string, key: string): void {
  const lines = readDigest(ctx);
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i]!.startsWith('- [ ]') && KEY_RE.exec(lines[i]!)?.[1] === key) lines.splice(i, 1);
  const heading = `## ${dayKey(ctx.now())}`;
  let at = lines.indexOf(heading);
  if (at === -1) {
    lines.push(heading);
    at = lines.length - 1;
  }
  let end = at + 1;
  while (end < lines.length && lines[end]!.startsWith('- ')) end++;
  lines.splice(end, 0, `- [ ] ${source}: ${text.replace(/\s+/g, ' ')} <!-- k:${key} -->`);
  writeDigest(ctx, lines);
}

export interface DigestLine {
  n: number;
  day: string;
  done: boolean;
  text: string;
  key?: string;
}

export function digestLines(ctx: Ctx): DigestLine[] {
  const out: DigestLine[] = [];
  let day = '';
  for (const l of readDigest(ctx)) {
    const h = /^## (\d{4}-\d{2}-\d{2})$/.exec(l);
    if (h) day = h[1]!;
    const m = /^- \[( |x)\] (.*)$/.exec(l);
    if (m && day) out.push({ n: out.length + 1, day, done: m[1] === 'x', text: m[2]!.replace(KEY_RE, '').trim(), key: KEY_RE.exec(l)?.[1] });
  }
  return out;
}

/** Tick digest lines by number (as `friday review` lists them). */
export function markDone(ctx: Ctx, numbers: number[]): string[] {
  const want = new Set(numbers);
  let n = 0;
  const done: string[] = [];
  const lines = readDigest(ctx).map((l) => {
    if (!/^- \[( |x)\] /.test(l)) return l;
    n++;
    if (!want.has(n) || l.startsWith('- [x]')) return l;
    done.push(l.slice(6).replace(KEY_RE, '').trim());
    return l.replace('- [ ]', '- [x]');
  });
  writeDigest(ctx, lines);
  return done;
}

/**
 * For the session start hook: digest items not shown yet today, a few at a time, so a nudge reaches the
 * user in the tool they're working in without repeating in every session.
 */
export function digestForSession(ctx: Ctx, max = 3): string[] {
  const open = digestLines(ctx).filter((l) => !l.done);
  if (!open.length) return [];
  const file = path.join(ctx.fridayHome, '.cache', 'digest-shown.json');
  let shown: Record<string, string> = {};
  try {
    shown = JSON.parse(readText(file) ?? '') as Record<string, string>;
  } catch {
    /* first time */
  }
  const today = dayKey(ctx.now());
  const fresh = open.filter((l) => shown[l.key ?? l.text] !== today);
  if (!fresh.length) return [];
  const pick = fresh.slice(0, max);
  for (const l of pick) shown[l.key ?? l.text] = today;
  for (const [k, d] of Object.entries(shown)) if (d < dayKey(new Date(ctx.now().getTime() - 7 * DAY))) delete shown[k];
  writeText(ctx, file, `${JSON.stringify(shown)}\n`);
  return [...pick.map((l) => `- ${l.text}`), ...(open.length > pick.length ? [`- …and ${open.length - pick.length} more: \`friday review\``] : [])];
}
