import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError } from '../lib/context.js';

/** Open a file in the user's editor and wait for them to close it. */
export function openEditor(ctx: Ctx, file: string): void {
  const editor = ctx.env.VISUAL || ctx.env.EDITOR || (ctx.platform === 'win32' ? 'notepad' : ctx.platform === 'darwin' ? 'open -W -t' : 'vi');
  const r = spawnSync(`${editor} "${file}"`, { stdio: 'inherit', shell: true });
  if (r.status !== 0) throw new FridayError(`The editor (${editor}) stopped with an error. Set EDITOR to the one you like, or open ${file} yourself and run \`friday sync\`.`);
}
