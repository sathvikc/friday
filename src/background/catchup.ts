import { createHash, randomBytes } from 'node:crypto';
import type { Ctx } from '../lib/context.js';
import { cacheFile, readJson, writeText } from '../lib/fsx.js';

/**
 * Keeping a catch-up out of what Friday learns and saves. A job handed out in a chat holds text from other chats, and
 * what the AI says about it is Friday's own work, so none of it may come back as something the user did or said.
 *
 * Nobody has to say that a chat is one: everything `friday job next` and `friday job done` print starts with a stamp,
 * and every harness keeps what a command printed in its own copy of the chat. A part of the chat with a stamp in it,
 * from one message of the user's to the next, is a catch-up and is left out. The rest of the chat counts as always.
 *
 * Where a harness keeps no output, three smaller signs stand in: when the chat's commands asked for a job (the
 * harness gives them the chat's id), the words of the request, and the command itself (see each reader).
 */

const sum = (id: string) => createHash('sha256').update(`friday-job:${id}`).digest('hex').slice(0, 4);
/** `[Friday job 3f9a1c2e77b0`: eight random digits and four that follow from them, so no other text passes for one. */
const STAMP = /\[Friday job ([0-9a-f]{8})([0-9a-f]{4})\b/g;

/** A new one for every answer Friday gives, so a copy of an earlier one (a summary, a resumed chat) is known as a copy. */
export function newStamp(about = ''): string {
  const id = randomBytes(4).toString('hex');
  return `[Friday job ${id}${sum(id)}${about ? `, ${about}` : ''}]`;
}

export function stampsIn(text: string): string[] {
  return [...text.matchAll(STAMP)].filter((m) => sum(m[1]!) === m[2]).map((m) => m[1]!);
}

const COMMAND = /\bfriday\b[^\n]{0,200}\bjob\W{1,6}(next|done)\b|\bcli\.js\b[^\n]{0,80}\bjob\W{1,6}(next|done)\b/i;
/** A command that fetches or returns a job. */
export const isJobCommand = (command: string): boolean => COMMAND.test(command);

/** The same in what VS Code keeps of its tools: the command line, or the name of Friday's own tool. */
export const hasJobCall = (json: string): boolean =>
  /"(?:tool(?:Id|Name)?|name)":"[^"]*(?:next|finish)_job"/.test(json) || [...json.matchAll(/"(?:commandLine|command|original)":\s*"((?:[^"\\]|\\.)*)"/g)].some((m) => isJobCommand(m[1]!));

const wordsIn = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
/** Longer than this, a message asks for more than a catch-up. */
const REQUEST_WORDS = 12;

/** What a user types to start one, in so many words. Other words for it are known by the stamp that follows. */
export function isCatchUpRequest(text: string): boolean {
  return wordsIn(text) <= 2 * REQUEST_WORDS && (/\bfriday-catch-up\b/.test(text) || (wordsIn(text) <= REQUEST_WORDS && /\bcatch(?:ing)?[ -]?up with friday\b(?!['’]s)/i.test(text)));
}

/** One line of a harness's copy of a chat, as far as this needs it. */
export interface Row<T> {
  turn?: T;
  /** The user started something here that isn't shown as a message: a skill by its name, a scheduled run. */
  start?: boolean;
  /** Typed while the AI was at work, so what follows can still belong to the message before. */
  meanwhile?: boolean;
  /** Stamps on the line that aren't in the message itself. */
  stamps?: string[];
  /** A job was asked for here, known some other way. */
  job?: boolean;
  at?: number;
}

/**
 * The turns of a chat without its catch-ups. A short message that led to one goes, with everything up to the next
 * message. A longer one asks for something else too, so it stays, with what the AI said before the first job.
 * `asked`: when this chat's commands asked for jobs, for a harness that keeps no output.
 */
export function withoutCatchUps<T extends { role: string; text: string }>(rows: Array<Row<T>>, asked: number[] = []): { turns: T[]; left: boolean } {
  const parts: Array<Array<Row<T>>> = [[]];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.start || r.turn?.role === 'user') parts.push([]);
    // A stamp counts where it comes first. Later it is a copy: a summary, or the chat written out again.
    const fresh = (r.stamps ?? []).filter((s) => !seen.has(s) && !!seen.add(s));
    parts.at(-1)!.push(fresh.length || r.job ? { ...r, job: true } : r);
  }
  if (asked.length && !seen.size) byTime(parts, asked);
  const turns: T[] = [];
  let left = false;
  let first: boolean | undefined;
  for (const part of parts) {
    const typed = part[0]?.turn?.role === 'user' ? part[0].turn : undefined;
    const job = part.findIndex((r) => r.job);
    const request = !!typed && isCatchUpRequest(typed.text);
    const out = job !== -1 || request;
    if (typed || out) first ??= out; // a setting changed with a command of the harness's own doesn't count
    if (!out) turns.push(...part.flatMap((r) => r.turn ?? []));
    else {
      left = true;
      if (!typed || request) continue;
      if (wordsIn(typed.text) > REQUEST_WORDS) turns.push(...part.slice(0, job + 1).flatMap((r) => r.turn ?? []));
      else if (part[0]!.meanwhile) turns.push(typed);
    }
  }
  // Opened to catch up, and after it only a "thanks" or a "no": nothing of the user's is in it.
  if (first && turns.filter((t) => t.role === 'user').every((t) => wordsIn(t.text) <= 3)) return { turns: [], left };
  return { turns, left };
}

/** Mark the part of a chat each job was asked for in. Without times to go by, any part of it may be the one. */
function byTime<T>(parts: Array<Array<Row<T>>>, asked: number[]): void {
  const starts = parts.map((p) => p.find((r) => r.at !== undefined)?.at);
  if (starts.every((s) => s === undefined)) {
    // Its own words say which one it was, so the others are left alone.
    if (parts.some((p) => isCatchUpRequest((p[0]?.turn as { text?: string } | undefined)?.text ?? ''))) return;
    for (const p of parts) if (p[0]) p[0] = { ...p[0], job: true };
    return;
  }
  for (const at of asked) {
    let i = -1;
    starts.forEach((s, n) => {
      if (s !== undefined && s <= at) i = n;
    });
    if (parts[i]?.[0]) parts[i]![0] = { ...parts[i]![0]!, job: true };
  }
}

// ---------- which chat asked ----------

const askedFile = (ctx: Ctx) => cacheFile(ctx, 'catch-ups.json');
/** Chats remembered, and jobs of each. */
const KEEP = 500;

/** Remember when a chat's command asked for a job. Only some harnesses tell a command which chat it is in. */
export function noteAsked(ctx: Ctx, chat: string): void {
  const all = readJson<Record<string, number[]>>(askedFile(ctx), {});
  const times = [...(all[chat] ?? []), ctx.now().getTime()].slice(-50);
  delete all[chat];
  writeText(ctx, askedFile(ctx), `${JSON.stringify(Object.fromEntries([...Object.entries(all), [chat, times]].slice(-KEEP)))}\n`);
}

export function askedIn(ctx: Ctx, chat: string): number[] {
  return readJson<Record<string, number[]>>(askedFile(ctx), {})[chat] ?? [];
}
