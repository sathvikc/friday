import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError } from '../lib/context.js';
import { localCommand } from '../lib/fsx.js';
import type { HarnessSpec } from './types.js';

/**
 * A harness's own script (`script` in its file), for what the file can't describe: chats and hooks in a format Friday
 * doesn't know. It is run with one word and prints its answer:
 *
 *   chats        a JSON line per chat: {"id", "updated", "started"?, "folder"?}
 *   chat <id>    a JSON line per message: {"role": "user" | "assistant", "text"}
 *   hooks        stdin {"text", "hooks": [{"event", "command", "timeout", "match"?}]}: the whole hooks file with exactly
 *                those of Friday's in it; none takes them out
 *   event        stdin what the harness gave the hook: {"session", "folder", "prompt", "model"}, or nothing when Friday
 *                can read that as it is
 *   answer       stdin {"event", "context"}: what the harness wants back, or nothing when plain text will do
 *
 * It only reads and prints. Friday does the writing, so backups, dry runs and uninstall work as for any harness.
 */
export type ScriptWord = 'chats' | 'chat' | 'hooks' | 'event' | 'answer';

/** `event` and `answer` run while someone waits for their chat to start. */
const SECONDS: Record<ScriptWord, number> = { chats: 20, chat: 20, hooks: 5, event: 3, answer: 3 };

export function runScript(ctx: Ctx, a: HarnessSpec, word: ScriptWord, opts: { id?: string; input?: string } = {}): string {
  const fail = (why: string) => new FridayError(`${a.name}'s script, asked for \`${word}\`: ${why}`);
  if (!a.script || !a.file) throw fail('there is none');
  const dir = path.dirname(a.file);
  const [bin, args] = localCommand(ctx, dir, a.script);
  if (!bin) throw fail(`${a.script[0]} isn't on this computer`);
  const r = spawnSync(bin, [...args, word, ...(opts.id === undefined ? [] : [opts.id])], {
    cwd: dir,
    input: opts.input ?? '',
    encoding: 'utf8',
    timeout: SECONDS[word] * 1000,
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
    // A harness it starts itself runs none of Friday's hooks.
    env: { ...ctx.env, FRIDAY_INTERNAL: '1' },
    windowsHide: true,
  });
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') throw fail(`no answer in ${SECONDS[word]} seconds`);
  if (r.error) throw fail(r.error.message);
  if (r.status !== 0) throw fail(`it stopped with ${r.status ?? r.signal}${r.stderr.trim() ? `: ${lastError(r.stderr)}` : ''}`);
  return r.stdout;
}

/** The line of a stack trace that says what went wrong. */
function lastError(stderr: string): string {
  const lines = stderr.trim().split('\n').map((l) => l.trim());
  return (lines.find((l) => /^\w*(Error|Exception)\b.*:/.test(l)) ?? lines.at(-1)!).slice(0, 200);
}

/** What it printed, a JSON object per line. */
function objects(a: HarnessSpec, word: ScriptWord, printed: string): Array<Record<string, unknown>> {
  return printed.split('\n').flatMap((l, i) => {
    if (!l.trim()) return [];
    try {
      const v = JSON.parse(l) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) return [v as Record<string, unknown>];
    } catch {
      /* said below */
    }
    throw new FridayError(`${a.name}'s script, asked for \`${word}\`: line ${i + 1} isn't one JSON object`);
  });
}

export interface ScriptChat {
  id: string;
  updated: Date;
  started: Date;
  folder?: string;
}

export function scriptChats(ctx: Ctx, a: HarnessSpec): ScriptChat[] {
  return objects(a, 'chats', runScript(ctx, a, 'chats')).map((c, i) => {
    const at = (v: unknown) => new Date(typeof v === 'number' || typeof v === 'string' ? v : NaN);
    const updated = at(c.updated);
    const id = typeof c.id === 'number' ? String(c.id) : c.id;
    if (typeof id !== 'string' || !id || Number.isNaN(updated.getTime())) throw new FridayError(`${a.name}'s script, asked for \`chats\`: chat ${i + 1} needs an \`id\` and a time in \`updated\``);
    const started = at(c.started);
    return { id, updated, started: Number.isNaN(started.getTime()) ? updated : started, ...(typeof c.folder === 'string' && c.folder ? { folder: c.folder } : {}) };
  });
}

export function scriptMessages(ctx: Ctx, a: HarnessSpec, id: string): Array<{ role: 'user' | 'assistant'; text: string }> {
  return objects(a, 'chat', runScript(ctx, a, 'chat', { id })).flatMap((m) =>
    (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim() ? [{ role: m.role, text: m.text.trim() }] : []);
}
