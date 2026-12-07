import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Ctx } from './context.js';
import { type Config, saveConfig } from './config.js';
import { findBin } from './fsx.js';
import type { AdapterSpec } from './adapters/types.js';

export const MCP_NAME = 'friday';

export interface McpReport {
  id: string;
  status: 'registered' | 'current' | 'removed' | 'no-cli' | 'failed' | 'dry-run';
  /** The command to run by hand when Friday couldn't. */
  manual?: string;
  detail?: string;
}

/**
 * The server command tools launch. Absolute node + script: GUI apps (VS Code, the Copilot app,
 * Devin Local) often start without the user's shell PATH, so `friday` or `node` alone may not resolve.
 */
export function serverCommand(ctx: Ctx): string[] {
  const cli = fileURLToPath(new URL('./cli.js', import.meta.url));
  const argv = [process.execPath, cli, 'mcp'];
  if (ctx.fridayHome !== path.join(ctx.home, '.friday')) argv.push('--home', ctx.fridayHome);
  return argv;
}

function expand(template: string[], command: string[]): string[] {
  return template.flatMap((t) => (t === '{command}' ? command : [t.replace('{name}', MCP_NAME)]));
}

const shellQuote = (a: string) => (/^[\w./:=@-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`);

function exec(ctx: Ctx, argv: string[]): { ok: boolean; output: string } {
  const bin = findBin(argv[0]!, ctx);
  if (!bin) return { ok: false, output: `${argv[0]} not found on PATH` };
  // Windows npm shims are .cmd files, which only run through a shell.
  const viaShell = /\.(cmd|bat)$/i.test(bin);
  const r = viaShell
    ? spawnSync([bin, ...argv.slice(1)].map(shellQuote).join(' '), { env: ctx.env, encoding: 'utf8', timeout: 60_000, shell: true })
    : spawnSync(bin, argv.slice(1), { env: ctx.env, encoding: 'utf8', timeout: 60_000 });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}`.trim() };
}

const display = (argv: string[]) => argv.map(shellQuote).join(' ');

/** Register (or re-register, if the command changed) Friday's MCP server with one tool. */
export function registerMcp(ctx: Ctx, cfg: Config, adapter: AdapterSpec): McpReport | undefined {
  if (!adapter.mcp || !adapter.capabilities.mcp) return undefined;
  const command = serverCommand(ctx);
  const add = expand(adapter.mcp.add, command);
  const recorded = cfg.mcp?.[adapter.id];
  if (recorded && recorded.join('\0') === command.join('\0')) return { id: adapter.id, status: 'current' };
  if (ctx.dryRun) return { id: adapter.id, status: 'dry-run', manual: display(add) };
  if (!findBin(add[0]!, ctx)) return { id: adapter.id, status: 'no-cli', manual: display(add) };
  exec(ctx, expand(adapter.mcp.remove, command)); // replace any stale entry; fails harmlessly when none
  const r = exec(ctx, add);
  if (!r.ok) return { id: adapter.id, status: 'failed', manual: display(add), detail: r.output.split('\n').slice(-3).join(' ') };
  cfg.mcp = { ...(cfg.mcp ?? {}), [adapter.id]: command };
  saveConfig(ctx, cfg);
  return { id: adapter.id, status: 'registered' };
}

export function unregisterMcp(ctx: Ctx, cfg: Config, adapter: AdapterSpec): McpReport | undefined {
  if (!adapter.mcp || !cfg.mcp?.[adapter.id]) return undefined;
  const remove = expand(adapter.mcp.remove, serverCommand(ctx));
  if (ctx.dryRun) return { id: adapter.id, status: 'dry-run', manual: display(remove) };
  const r = exec(ctx, remove);
  const { [adapter.id]: _gone, ...rest } = cfg.mcp;
  cfg.mcp = rest;
  saveConfig(ctx, cfg);
  return r.ok ? { id: adapter.id, status: 'removed' } : { id: adapter.id, status: 'failed', manual: display(remove), detail: r.output.split('\n').slice(-3).join(' ') };
}

export function describeMcp(r: McpReport | undefined): string[] {
  if (!r) return [];
  switch (r.status) {
    case 'registered':
      return ['  mcp        registered "friday" (tools: recall, remember, teach, save_conversation)'];
    case 'removed':
      return ['  mcp        removed "friday"'];
    case 'current':
      return [];
    case 'dry-run':
      return [`  [dry-run] ${r.manual}`];
    case 'no-cli':
      return [`  mcp        skipped: its CLI isn't on PATH. To add Friday's MCP server later, run: ${r.manual}`];
    case 'failed':
      return [`  ! mcp      ${r.detail || 'failed'}. Run by hand: ${r.manual}`];
  }
}
