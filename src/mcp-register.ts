import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { Ctx } from './context.js';
import { type Config, saveConfig } from './config.js';
import { findBin } from './fsx.js';
import { selfArgv } from './self.js';
import type { AdapterSpec } from './adapters/types.js';

export const MCP_NAME = 'friday';

export interface McpReport {
  id: string;
  name: string;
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
  const argv = [...selfArgv(ctx), 'mcp'];
  if (ctx.fridayHome !== path.join(ctx.home, '.friday')) argv.push('--home', ctx.fridayHome);
  return argv;
}

function expand(template: string[], command: string[], name = MCP_NAME): string[] {
  return template.flatMap((t) => (t === '{command}' ? command : [t.replace('{name}', name)]));
}

const shellQuote = (a: string) => (/^[\w./:=@-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`);

function exec(ctx: Ctx, argv: string[]): { ok: boolean; output: string } {
  const bin = findBin(argv[0]!, ctx);
  if (!bin) return { ok: false, output: `${argv[0]} not found on PATH` };
  // Windows npm shims are .cmd files, which only run through a shell.
  const viaShell = /\.(cmd|bat)$/i.test(bin);
  const r = viaShell
    ? spawnSync([bin, ...argv.slice(1)].map(shellQuote).join(' '), { env: ctx.env, encoding: 'utf8', timeout: 60_000, shell: true, windowsHide: true })
    : spawnSync(bin, argv.slice(1), { env: ctx.env, encoding: 'utf8', timeout: 60_000, windowsHide: true });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}`.trim() };
}

const display = (argv: string[]) => argv.map(shellQuote).join(' ');

/**
 * Known servers `friday server add <name>` can add without a command. Browser use is Microsoft's Playwright
 * MCP (npm @playwright/mcp): it drives a real browser through the accessibility tree, in every harness alike.
 */
export const SERVER_PRESETS: Record<string, { command: string[]; about: string }> = {
  browser: { command: ['npx', '-y', '@playwright/mcp@latest'], about: "browser use (Microsoft's Playwright MCP)" },
};

const recordKey = (adapter: AdapterSpec, name: string) => (name === MCP_NAME ? adapter.id : `${adapter.id}/${name}`);

/** Register (or re-register, if the command changed) one server with one harness. */
function registerOne(ctx: Ctx, cfg: Config, adapter: AdapterSpec, name: string, command: string[]): McpReport {
  const add = expand(adapter.mcp!.add, command, name);
  const k = recordKey(adapter, name);
  const recorded = cfg.mcp?.[k];
  if (recorded && recorded.join('\0') === command.join('\0')) return { id: adapter.id, name, status: 'current' };
  // A missing CLI is reported the same way in a dry run, so a preview matches what the sync would do.
  if (!findBin(add[0]!, ctx)) return { id: adapter.id, name, status: 'no-cli', manual: display(add) };
  if (ctx.dryRun) return { id: adapter.id, name, status: 'dry-run', manual: display(add) };
  exec(ctx, expand(adapter.mcp!.remove, command, name)); // replace any stale entry; fails harmlessly when none
  const r = exec(ctx, add);
  if (!r.ok) return { id: adapter.id, name, status: 'failed', manual: display(add), detail: r.output.split('\n').slice(-3).join(' ') };
  cfg.mcp = { ...(cfg.mcp ?? {}), [k]: command };
  saveConfig(ctx, cfg);
  return { id: adapter.id, name, status: 'registered' };
}

function unregisterOne(ctx: Ctx, cfg: Config, adapter: AdapterSpec, name: string): McpReport | undefined {
  const k = recordKey(adapter, name);
  if (!cfg.mcp?.[k]) return undefined;
  const remove = expand(adapter.mcp!.remove, cfg.mcp[k]!, name);
  if (ctx.dryRun) return { id: adapter.id, name, status: 'dry-run', manual: display(remove) };
  const r = exec(ctx, remove);
  const { [k]: _gone, ...rest } = cfg.mcp;
  cfg.mcp = rest;
  saveConfig(ctx, cfg);
  return r.ok ? { id: adapter.id, name, status: 'removed' } : { id: adapter.id, name, status: 'failed', manual: display(remove), detail: r.output.split('\n').slice(-3).join(' ') };
}

/**
 * Register Friday's own server and every server in `servers` (friday.json) with one harness, so each harness has
 * the same abilities (browser use, computer use, the company's own MCPs). Servers taken out of `servers`
 * are removed from the tool again; servers the user added to a tool by hand are never touched.
 */
export function registerMcp(ctx: Ctx, cfg: Config, adapter: AdapterSpec): McpReport[] {
  if (!adapter.mcp || !adapter.capabilities.mcp) return [];
  const out = [registerOne(ctx, cfg, adapter, MCP_NAME, serverCommand(ctx))];
  for (const [name, command] of Object.entries(cfg.servers ?? {})) out.push(registerOne(ctx, cfg, adapter, name, command));
  for (const k of Object.keys(cfg.mcp ?? {})) {
    const [id, name] = k.split('/');
    if (id === adapter.id && name && !(name in (cfg.servers ?? {}))) {
      const r = unregisterOne(ctx, cfg, adapter, name);
      if (r) out.push(r);
    }
  }
  return out;
}

export function unregisterMcp(ctx: Ctx, cfg: Config, adapter: AdapterSpec): McpReport[] {
  if (!adapter.mcp) return [];
  return Object.keys(cfg.mcp ?? {})
    .filter((k) => k === adapter.id || k.startsWith(`${adapter.id}/`))
    .flatMap((k) => unregisterOne(ctx, cfg, adapter, k.split('/')[1] ?? MCP_NAME) ?? []);
}

/** Put a harness's servers back as `then` had them, for a restore: only where its settings file isn't in the backup itself. */
export function restoreMcp(ctx: Ctx, cfg: Config, adapter: AdapterSpec, then: Record<string, string[]>): McpReport[] {
  if (!adapter.mcp || adapter.mcp.backup !== false) return [];
  const mine = (all: Record<string, string[]>) => Object.keys(all).filter((k) => k === adapter.id || k.startsWith(`${adapter.id}/`));
  const name = (k: string) => k.split('/')[1] ?? MCP_NAME;
  return [
    ...mine(cfg.mcp ?? {}).filter((k) => !then[k]).flatMap((k) => unregisterOne(ctx, cfg, adapter, name(k)) ?? []),
    ...mine(then).map((k) => registerOne(ctx, cfg, adapter, name(k), then[k]!)),
  ];
}

/** What changed, a line per server. */
export function mcpChanges(reports: McpReport[]): string[] {
  const did = { registered: 'added', removed: 'removed', 'dry-run': 'would run' } as const;
  return reports.flatMap((r) => (r.status === 'registered' || r.status === 'removed' ? [`${r.name} ${did[r.status]}`] : r.status === 'dry-run' ? [`would run: ${r.manual}`] : []));
}

/** Servers Friday couldn't add, with the command that does. A sync leaves out the ones already said at install. */
export function mcpWarnings(reports: McpReport[], opts: { sync?: boolean } = {}): string[] {
  return reports.flatMap((r) => {
    const what = r.name === MCP_NAME ? "Friday's MCP server" : `MCP server ${r.name}`;
    if (r.status === 'no-cli') return opts.sync ? [] : [`${what} wasn't added, because the \`${r.manual!.split(' ')[0]}\` command isn't on this computer. Your AI uses Friday from the terminal until it is, and then \`friday sync\` adds the server.`];
    if (r.status === 'failed') return [`${what} wasn't added: ${r.detail || 'the harness refused it'}. To try by hand: ${r.manual}`];
    return [];
  });
}
