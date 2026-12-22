import { type Ctx, FridayError } from '../context.js';
import type { Config } from '../config.js';
import type { AdapterSpec } from '../adapters/types.js';
import { loadAdapters } from '../adapters/registry.js';
import { gitCommit } from '../git.js';
import { closest } from '../help.js';
import { pendingSync, syncAll } from '../install.js';
import { modelsFor } from '../models.js';
import type { JobRunner } from '../runner.js';
import { applySchedule } from '../schedule.js';
import { list, say } from '../ui.js';

/** A tool by its id or its name, with a hint for a typo. */
export function findTool(ctx: Ctx, typed: string): AdapterSpec {
  const all = loadAdapters(ctx);
  const t = typed.toLowerCase();
  const hit = all.find((a) => a.id === t || a.name.toLowerCase() === t);
  if (hit) return hit;
  const near = closest(t, all.map((a) => a.id));
  throw new FridayError(`Friday doesn't know a harness called "${typed}".${near ? ` Did you mean ${near}?` : ''} It works with ${all.map((a) => a.id).join(', ')}.\nTo add another: \`friday adapter --help\``);
}

/**
 * `tool[/model[/setting]]` as a runner. The setting is a routing profile when the model is a router (Copilot's
 * `fusion`), else an effort level.
 */
export function parseRunner(ctx: Ctx, cfg: Config, typed: string): JobRunner {
  const [tool, model, setting] = typed.trim().split('/');
  const adapter = findTool(ctx, tool!);
  if (!adapter.headless) throw new FridayError(`${adapter.name} has no command Friday can run, so it can't work in the background.`);
  const r: JobRunner = { tool: adapter.id, ...(model ? { model } : {}) };
  if (setting) {
    const m = modelsFor(ctx, cfg, adapter).find((x) => x.id === model);
    if (m?.router || m?.tiers?.includes(setting)) r.tier = setting;
    else r.effort = setting;
  }
  return r;
}

/** After any change to memory: every harness gets it, so the next chat anywhere knows. */
export function afterChange(ctx: Ctx, cfg: Config, message: string): void {
  syncAll(ctx, cfg, { tolerateDenied: true });
  if (cfg.git && !ctx.dryRun) gitCommit(ctx, message);
  const pending = pendingSync(ctx);
  if (pending.length) say(ctx, `! ${list(pending)} can't be updated from inside this harness's sandbox. \`friday sync\` in a terminal brings them up to date.`);
}

/** After one setting changed: tools and scheduler follow, quietly. */
export function settle(ctx: Ctx, cfg: Config): void {
  const silent: Ctx = { ...ctx, changes: ctx.dryRun ? undefined : [] };
  if (cfg.harnesses.length) syncAll(silent, cfg, { tolerateDenied: true });
  const s = applySchedule(ctx, cfg);
  if (s.manual) say(ctx, `! Your computer's scheduler couldn't be set up. To start background learning yourself:\n      ${s.manual}`);
  if (cfg.git && !ctx.dryRun) gitCommit(ctx, 'friday: settings');
}
