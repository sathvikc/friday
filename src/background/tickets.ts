import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import type { Known } from './distill.js';
import { cacheFile, listDir, readJson, removePath, writeText } from '../lib/fsx.js';

/**
 * What handing jobs to a chat needs to remember between two commands: the jobs that are out, the questions a
 * background round left for a chat to answer, and when a schedule in an app last asked. All of it is run state in
 * ~/.friday/.cache; losing it costs a job done twice, nothing more.
 */

export type JobKind = 'review' | 'plan' | 'tool' | 'learn' | 'tidy';

/** A job a chat is working on. */
export interface Ticket {
  id: string;
  /** Printed at the end of the last part only, so an answer with it comes from someone who got that far. */
  code: string;
  kind: JobKind;
  /** What it is, for the chat: `learn from 2 chats in shop`. */
  label: string;
  /** Another chat gets it after this. */
  until: string;
  /** What no other chat gets meanwhile: files, a project, a name. */
  holds: string[];
  parts: string[];
  /** Parts handed out so far. */
  seen: number[];
  /** Answers that couldn't be read. */
  tries: number;
  /** Given up on: it only keeps its holds until then. */
  over?: true;
  /** A schedule asked, so nobody is there to say yes to anything. */
  scheduled?: true;
  // What saving the answer needs, by kind.
  files?: Array<{ file: string; mtime: number }>;
  project?: string;
  legacy?: string;
  known?: Known;
  maxChars?: number;
  /** The tool, question or answers it is about. */
  about?: string;
}

const dir = (ctx: Ctx) => path.join(ctx.fridayHome, '.cache', 'handed-out');
const ticketFile = (ctx: Ctx, id: string) => cacheFile(ctx, 'handed-out', `${id}.json`);

/** Every job that is out. One left halfway goes back in line when its time is up. */
export function tickets(ctx: Ctx): Ticket[] {
  const now = ctx.now().toISOString();
  return listDir(dir(ctx)).flatMap((f) => {
    const t = readJson<Ticket | null>(path.join(dir(ctx), f), null);
    if (t && t.until > now) return [t];
    removePath(ctx, path.join(dir(ctx), f));
    return [];
  });
}

export const saveTicket = (ctx: Ctx, t: Ticket): void => void writeText(ctx, ticketFile(ctx, t.id), `${JSON.stringify(t)}\n`);
export const dropTicket = (ctx: Ctx, t: Ticket): void => void removePath(ctx, ticketFile(ctx, t.id));
/** What chats are at work on, for a background round to leave alone. */
export const heldNow = (ctx: Ctx): Set<string> => new Set(tickets(ctx).flatMap((t) => t.holds));

// ---------- questions a round leaves behind ----------

/** A question that needs a model, from an agent of the user's, when only a chat can answer it. */
export interface Question {
  key: string;
  /** The agent it is for. */
  agent: string;
  label: string;
  prompt: string;
}

const questionsFile = (ctx: Ctx) => cacheFile(ctx, 'questions.json');
export const questions = (ctx: Ctx): Question[] => readJson<Question[]>(questionsFile(ctx), []);

/** The questions of one agent as they are now: what it no longer asks is gone. */
export function keepQuestions(ctx: Ctx, agent: string, now: Question[]): void {
  const all = questions(ctx);
  const next = [...all.filter((q) => q.agent !== agent), ...now];
  if (JSON.stringify(all) !== JSON.stringify(next)) writeText(ctx, questionsFile(ctx), `${JSON.stringify(next)}\n`);
}

// ---------- schedules in an app ----------

export interface AppSchedule {
  /** When the user said they'd add it. */
  added?: string;
  /** When a scheduled chat last asked for a job. */
  asked?: string;
}

const schedulesFile = (ctx: Ctx) => cacheFile(ctx, 'app-schedules.json');
export const appSchedule = (ctx: Ctx, tool: string): AppSchedule => readJson<Record<string, AppSchedule>>(schedulesFile(ctx), {})[tool] ?? {};

export function noteAppSchedule(ctx: Ctx, tool: string, what: AppSchedule): void {
  const all = readJson<Record<string, AppSchedule>>(schedulesFile(ctx), {});
  writeText(ctx, schedulesFile(ctx), `${JSON.stringify({ ...all, [tool]: { ...all[tool], ...what } })}\n`);
}
