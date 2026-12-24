import type { Call } from '../ui/args.js';
import { type Ctx, FridayError, pretty } from '../lib/context.js';
import type { Config } from '../home/config.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { brokenHarness, loadHarnesses } from '../harnesses/registry.js';
import { setAside } from '../background/curator.js';
import { openEditor } from '../ui/editor.js';
import { readText } from '../lib/fsx.js';
import { gitCommit } from '../lib/git.js';
import { closest } from '../ui/help.js';
import { pendingSync, syncAll } from '../install/install.js';
import { modelsFor } from '../harnesses/models.js';
import type { JobRunner } from '../background/runner.js';
import { applySchedule, scheduleProblem } from '../background/schedule.js';
import { confirm } from '../ui/prompts.js';
import { list, say } from '../ui/ui.js';

/** The harness a mistyped word was meant to be. Two words are held against names of two: "Qwen Code" isn't a slip for `opencode`. */
export function nearHarness(all: HarnessSpec[], typed: string): string | undefined {
  const t = typed.trim().toLowerCase();
  if (!/\s/.test(t)) return closest(t, all.map((a) => a.id));
  const name = closest(t, all.map((a) => a.name.toLowerCase()).filter((n) => n.includes(' ')));
  return all.find((a) => a.name.toLowerCase() === name)?.id;
}

/** A tool by its id or its name, with a hint for a typo. */
export function findTool(ctx: Ctx, typed: string): HarnessSpec {
  const all = loadHarnesses(ctx);
  const t = typed.toLowerCase();
  const hit = all.find((a) => a.id === t || a.name.toLowerCase() === t);
  if (hit) return hit;
  const broken = brokenHarness(ctx, t);
  if (broken) throw new FridayError(broken);
  const near = nearHarness(all, typed);
  throw new FridayError(`Friday doesn't know a harness called "${typed}".${near ? ` Did you mean ${near}?` : ''} It works with ${all.map((a) => a.id).join(', ')}.\nTo add another: \`friday harness prompt "${typed}"\``);
}

/**
 * `tool[/model[/setting]]` as a runner, or `tool/schedule` and `tool/chat` for one that works without a command. The setting is a routing profile when the model is a router (Copilot's
 * `fusion`), else an effort level.
 */
export function parseRunner(ctx: Ctx, cfg: Config, typed: string): JobRunner {
  const [tool, model, setting] = typed.trim().split('/');
  const harness = findTool(ctx, tool!);
  if (!setting && (model === 'schedule' || model === 'chat')) {
    if (model === 'schedule' && !harness.schedule) throw new FridayError(`${harness.name} can't start chats on this computer by itself, as far as I know. In a chat when you ask works: \`--with ${harness.id}/chat\``);
    return { tool: harness.id, via: model };
  }
  if (!harness.headless) throw new FridayError(`${harness.name} has no command Friday can run. It can work in a chat when you ask: \`--with ${harness.id}/chat\``);
  const r: JobRunner = { tool: harness.id, ...(model ? { model } : {}) };
  if (setting) {
    const m = modelsFor(ctx, cfg, harness).find((x) => x.id === model);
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
  if (s.manual) say(ctx, scheduleProblem(s));
  if (cfg.git && !ctx.dryRun) gitCommit(ctx, 'friday: settings');
}

/** `<thing> update <name>`: open its file, and bring the change to every harness when it is closed. */
export function editFile(c: Call, cfg: Config, file: string, what: string, after = 'New chats in every harness have it.'): number {
  const before = readText(file);
  if (c.ctx.dryRun) {
    c.say(`Would open ${pretty(file, c.ctx)}.`);
    return 0;
  }
  openEditor(c.ctx, file);
  if (readText(file) === before) {
    c.say('No changes.');
    return 0;
  }
  afterChange(c.ctx, cfg, `friday: edit ${what}`);
  c.say(`✓ Saved ${pretty(file, c.ctx)}. ${after}`);
  return 0;
}

/** `<thing> remove <name>`: ask, then move it to archived/. Nothing is deleted. */
export async function takeAway(c: Call, cfg: Config, item: { kind: string; name: string; path: string; what: string; after?: string }): Promise<number> {
  const { ctx } = c;
  if (ctx.interactive && !c.flag('yes') && !ctx.dryRun && !(await confirm(ctx, `Remove ${item.what}?`, false))) {
    c.say('Nothing was changed.');
    return 0;
  }
  const to = setAside(ctx, item, 'removed by the user');
  if (ctx.dryRun) return 0;
  afterChange(ctx, cfg, `friday: remove ${item.kind} ${item.name}`);
  c.say(`✓ Removed ${item.what}.${item.after ? ` ${item.after}` : ''}`);
  c.say(`  It's kept in ${pretty(to, ctx)}, and \`friday undo\` brings it back.`);
  return 0;
}

/** Something by its name, or a message that names the ones there are. */
export function named<T extends { name: string }>(all: T[], typed: string | undefined, thing: string): T {
  const hit = all.find((x) => x.name === typed || x.name === `friday-${typed}`);
  if (hit) return hit;
  const near = typed ? closest(typed, all.map((x) => x.name)) : undefined;
  throw new FridayError(`${typed ? `There's no ${thing} "${typed}".${near ? ` Did you mean ${near}?` : ''}` : `Name the ${thing}.`}${all.length ? ` There is ${list(all.map((x) => x.name), 12)}.` : ''}`);
}
