import fs from 'node:fs';
import { type Handler } from '../ui/args.js';
import { FridayError } from '../lib/context.js';
import { configPath, loadConfig } from '../home/config.js';
import type { HookEvent } from '../harnesses/types.js';
import { HOOK_EVENTS } from '../install/hooks.js';
import { type HookInput, logHookError, runHook } from '../install/run-hook.js';
import { answersInJson, runUserHook } from '../install/user-hooks.js';

/**
 * A hook's input from stdin. Read as a stream, not with readFileSync(0): a tool that hands over a non-blocking pipe
 * makes that throw EAGAIN (seen from VS Code on a Mac), and the hook then ran with no input. A tool that never
 * closes stdin gets `ms` to send it.
 */
export function readHookInput(ms = 3000, stdin: NodeJS.ReadStream = process.stdin): Promise<string> {
  if (stdin.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    let data = '';
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stdin.removeAllListeners('data');
      stdin.destroy();
      resolve(data);
    };
    const timer = setTimeout(done, ms);
    stdin.setEncoding('utf8');
    stdin.on('data', (c: string) => (data += c));
    stdin.once('end', done);
    stdin.once('error', done);
  });
}

/**
 * Run by the tools when a chat starts, ends or is compacted, with the event as JSON on stdin. It never fails the
 * chat: errors go to ~/.friday/.cache/hooks.log and the exit code is 0. A hook of the user's own is different: its
 * output and exit code are its answer to the tool, so they pass through.
 */
export const hook: Handler = async (c) => {
  const { ctx } = c;
  const tool = c.str('tool') ?? 'cli';
  try {
    const event = c.pos[0];
    if (event !== 'run' && !HOOK_EVENTS.includes(event as HookEvent)) throw new FridayError(`There's no hook event "${event ?? ''}".`);
    if (!fs.existsSync(configPath(ctx))) return 0;
    const raw = await readHookInput();
    if (event === 'run') {
      const r = runUserHook(ctx, c.pos[1] ?? '', tool, raw);
      if (r.stdout) process.stdout.write(r.stdout);
      if (r.stderr) process.stderr.write(r.stderr);
      return r.code;
    }
    let input: HookInput = {};
    try {
      input = raw.trim() ? (JSON.parse(raw) as HookInput) : {};
    } catch {
      // Not JSON: go by what the environment says.
    }
    const printed = runHook(ctx, loadConfig(ctx), event as HookEvent, tool, input, c.str('on'), raw);
    if (printed || answersInJson(ctx, tool)) process.stdout.write(`${printed || '{}'}\n`);
  } catch (e) {
    logHookError(ctx, e);
  }
  return 0;
};
