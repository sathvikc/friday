#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Call, type Handler, parseArgs, unknownCommand } from './ui/args.js';
import { backgroundCommands } from './commands/background.js';
import { buildCommands } from './commands/build.js';
import { agent, program } from './commands/agent.js';
import { adapter, harness } from './commands/harness.js';
import { hook } from './commands/hook.js';
import { memoryCommands } from './commands/memory.js';
import { setupCommands } from './commands/setup.js';
import { project, skill } from './commands/things.js';
import { editedByHand, loadConfig, tryConfig } from './home/config.js';
import { Cancelled, createCtx, type Ctx, FridayError, pretty } from './lib/context.js';
import { isWriteDenied } from './lib/fsx.js';
import { gitCommit } from './lib/git.js';
import { findCommand, nowCalled, overview, page } from './ui/help.js';
import { serve } from './app/mcp.js';
import { updateNotice } from './app/notice.js';
import { buildInfo, buildOrigin, versionLine } from './app/self.js';
import { addArrived } from './app/setup.js';
import { lookFor, paint, say, style } from './ui/ui.js';
import { upgradeHome } from './home/upgrade.js';

/** Started by the tools themselves. stdout is the protocol, so anything Friday says goes to stderr. */
const mcp: Handler = async (c) => {
  loadConfig(c.ctx);
  await serve({ ...c.ctx, out: (l) => process.stderr.write(`${l}\n`) }, run, versionLine());
  return 0;
};

/** What each command in help.ts does. */
export const HANDLERS: Record<string, Handler> = { ...setupCommands, ...memoryCommands, ...backgroundCommands, ...buildCommands, harness, adapter, agent, program, skill, project, hook, mcp };

/** Commands a tool runs: their output is the tool's, so Friday adds no word of its own. */
const FOR_TOOLS = new Set(['hook', 'mcp']);

/** Commands that decide themselves which harnesses Friday is in. */
const SETS_UP = new Set(['install', 'uninstall', 'sync', 'update', 'config', 'init']);

/** What follows `tool run <name>`, or the `--` of `server add`, belongs to that tool or server, options included. */
function splitRest(argv: string[]): { own: string[]; rest: string[] } {
  if (/^tools?$/.test(argv[0] ?? '') && argv[1] === 'run' && argv.length > 3) return { own: argv.slice(0, 3), rest: argv.slice(argv[3] === '--' ? 4 : 3) };
  const at = argv.indexOf('--');
  if (/^servers?$/.test(argv[0] ?? '') && /^(add|update)$/.test(argv[1] ?? '') && at > 2) return { own: argv.slice(0, at), rest: argv.slice(at + 1) };
  return { own: argv, rest: [] };
}

export async function run(argv: string[], ctx: Ctx = createCtx()): Promise<number> {
  const { own, rest } = splitRest(argv);
  const args = parseArgs(own);
  const { flags } = args;
  ctx = {
    ...ctx,
    dryRun: !!flags['dry-run'],
    ...(flags['no-color'] ? { look: { ...ctx.look, color: false } } : {}),
    ...(typeof flags.home === 'string' ? { fridayHome: path.resolve(ctx.cwd, flags.home) } : {}),
  };
  if (flags.version) args.cmd = 'version';

  // `friday`, `friday --help`, `friday help [command]`, `friday <command> --help`: all the same help.
  if (!args.cmd || args.cmd === 'help' || flags.help) {
    const name = args.cmd === 'help' ? args.pos[0] : args.cmd;
    const command = name ? (findCommand(name) ?? unknownCommand(name)) : undefined;
    const b = buildInfo();
    for (const l of command ? page(ctx, command) : overview(ctx, `${b.version}${buildOrigin(b) ? `, ${buildOrigin(b)}` : ''}`)) say(ctx, l);
    return 0;
  }

  const command = findCommand(args.cmd) ?? unknownCommand(args.cmd);
  const typed = args.cmd;
  args.cmd = command.name;
  const call = new Call(ctx, args, rest);
  const upgraded = upgradeHome(ctx);
  if (FOR_TOOLS.has(command.name)) return HANDLERS[command.name]!(call);

  for (const l of upgraded) say(ctx, `· ${l}`);
  // A harness that was picked before it was here: added now that someone is at the terminal to see it. An agent's
  // command or a background one leaves it, since it may run in a sandbox or with nobody looking.
  if (ctx.look.width && !ctx.dryRun && !SETS_UP.has(command.name)) {
    const cfg = tryConfig(ctx);
    const added = cfg ? addArrived(ctx, cfg) : [];
    if (added.length && cfg!.git) gitCommit(ctx, `friday: install ${added.map((a) => a.id).join(', ')}`);
  }
  const code = await HANDLERS[command.name]!(call);
  if (ctx.dryRun && command.name !== 'install') say(ctx, '\nA dry run: nothing was changed.');
  // Beside the answer, not in it: on stderr, and only for a person.
  if (ctx.look.width) {
    if (editedByHand(ctx)) ctx.note(paint(ctx, '\nfriday.json was edited. `friday sync` brings your harnesses in line with it.'));
    const now = nowCalled(typed, args.pos);
    if (now) ctx.note(paint(ctx, `\nThis is \`friday ${now}\` now. The old name keeps working.`));
    if (command.name !== 'update') updateNotice(ctx, tryConfig(ctx));
  }
  return code;
}

/** A tool's sandbox refused a write to ~/.friday: say which setting lets it. */
export function explainWriteDenied(ctx: Ctx, e: NodeJS.ErrnoException): string {
  const lines = [`${e.path ? pretty(e.path, ctx) : 'A file'} can't be written (${e.code}). The tool running this command probably keeps it in a sandbox.`];
  if (e.path && !path.relative(ctx.fridayHome, e.path).startsWith('..')) {
    const home = pretty(ctx.fridayHome, ctx);
    lines.push(
      `Codex: \`friday install codex\` adds ${home} to [sandbox_workspace_write].writable_roots in ~/.codex/config.toml.`,
      `  With permission profiles, add \`"${ctx.fridayHome.split('\\').join('/')}" = "write"\` under [permissions.<profile>.filesystem] instead.`,
      `Devin, with --sandbox: add a Write(...) scope for ${home} to permissions.allow in ~/.config/devin/config.json.`,
    );
  }
  return lines.join('\n');
}

/** Run as a command: what went wrong in plain words on stderr, and an exit code scripts can read. */
async function main(): Promise<number> {
  const ctx = createCtx();
  const plain = process.argv.includes('--no-color');
  const err: Ctx = { ...ctx, look: { ...lookFor(ctx.env, process.stderr), ...(plain ? { color: false } : {}) } };
  const fail = (message: string, code: number) => {
    ctx.note(paint(err, `${style(err, 'red', 'error:')} ${message}`));
    return code;
  };
  try {
    return await run(process.argv.slice(2), ctx);
  } catch (e) {
    if (e instanceof Cancelled) {
      ctx.note('\nCancelled.');
      return 130;
    }
    if (e instanceof FridayError) return fail(e.message, 2);
    if (isWriteDenied(e)) return fail(explainWriteDenied(ctx, e as NodeJS.ErrnoException), 3);
    // A bug, not a mistake of the user's: the trace is what a report needs.
    fail(`Friday ran into a problem of its own: ${(e as Error).message}`, 1);
    ctx.note((e as Error).stack ?? '');
    return 1;
  }
}

const isMain = (() => {
  try {
    return fs.realpathSync(process.argv[1] ?? '') === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) process.exit(await main());
