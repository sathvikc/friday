import type { Call, Handler } from '../ui/args.js';
import { FridayError, pretty, resolvePath } from '../lib/context.js';
import { type Config, DEFAULT_CONFIG, loadConfig, tryConfig } from '../home/config.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { brokenHarness, brokenHarnesses, loadHarnesses } from '../harnesses/registry.js';
import { describeRunner } from '../harnesses/models.js';
import { detectHarness, listed } from '../harnesses/presence.js';
import { pickMany } from '../ui/prompts.js';
import { chatRunners, jobRunners } from '../background/runner.js';
import { list, rows, style, table, title } from '../ui/ui.js';
import { backgroundCommands } from './background.js';
import { buildCommands } from './build.js';
import { setupCommands } from './setup.js';
import { findTool, nearHarness } from './shared.js';

/**
 * `friday harness`: the AI apps Friday is in, with the same verbs as everything else. `install`, `uninstall` and
 * `sync` with a name do the same thing, and stay because people know them from other programs.
 */
const where = (c: Call, cfg: Config, a: HarnessSpec) =>
  cfg.harnesses.includes(a.id) ? style(c.ctx, 'green', 'added') : cfg.waiting.includes(a.id) ? 'waiting for it' : style(c.ctx, 'dim', 'not added');

function listHarnesses(c: Call, cfg: Config): void {
  const { ctx } = c;
  const all = listed(ctx, cfg);
  const more = loadHarnesses(ctx).filter((a) => !all.some((x) => x.id === a.id));
  const runners = [...jobRunners(ctx, cfg), ...chatRunners(ctx, cfg)];
  c.say(title(ctx, 'Harnesses', 'the AI apps Friday can be in'));
  c.say();
  for (const l of table(ctx, ['Name', 'Id', 'Friday', 'On this computer', 'Background work'], all.map((a) => {
    const r = runners.find((x) => x.tool === a.id);
    return [a.name, a.id, where(c, cfg, a), detectHarness(ctx, a).detected ? 'yes' : 'no', r ? describeRunner(r, '').replace(/^[\s,(]*|\)$/g, '') || 'yes' : '-'];
  }))) c.say(l);
  const left = all.filter((a) => !cfg.harnesses.includes(a.id));
  const out = left.find((a) => detectHarness(ctx, a).detected) ?? left[0];
  for (const l of brokenHarnesses(ctx)) c.say(`\n  ! ${l}`);
  if (more.length) c.say(`\nI also know ${list(more.map((a) => a.name), 20)}, and list one once it is on this computer.`);
  c.say(`${more.length ? '' : '\n'}${out ? `Add one: \`friday harness add ${out.id}\`. ` : ''}One that isn't here: \`friday harness add "<its name>"\` gives you a prompt your AI adds it from.`);
}

async function show(c: Call, cfg: Config, a: HarnessSpec): Promise<number> {
  const { ctx } = c;
  if (c.flag('instructions') || c.str('model')) return buildCommands.render!(c.as('render', a.id));
  c.say(title(ctx, a.name, cfg.harnesses.includes(a.id) ? 'Friday is in it' : cfg.waiting.includes(a.id) ? 'picked for when it is on this computer' : "Friday isn't in it"));
  for (const l of rows(ctx, [
    ['Instructions', `${pretty(resolvePath(a.instructions.path, ctx), ctx)}${a.instructions.mode === 'block' ? ', a marked part of the file' : ", a file of Friday's own"}`],
    ...(a.skills ? [['Skills', pretty(resolvePath(a.skills.dir, ctx), ctx)] as [string, string]] : []),
    ...(a.agents ? [['Subagents', pretty(resolvePath(a.agents.dir, ctx), ctx)] as [string, string]] : []),
    ...(a.hooks ? [['Hooks', pretty(resolvePath(a.hooks.file, ctx), ctx)] as [string, string]] : []),
    ['Can', list(Object.entries(a.capabilities).filter(([, v]) => v).map(([k]) => k), 20)],
  ])) c.say(l);
  c.say(`  What it is told, word for word: \`friday harness show ${a.id} --instructions\``);
  if (a.headless) {
    c.say(`\n${style(ctx, 'bold', 'Models for background work')}`);
    await backgroundCommands.models!(c.as('models', a.id));
  }
  return 0;
}

export const harness: Handler = async (c) => {
  const { ctx } = c;
  const part = c.part(['list', 'show', 'add', 'update', 'remove', 'models', 'import', 'prompt', 'guide', 'new', 'check'], 'list');
  const names = c.pos.slice(1);
  const one = <T extends string>(command: T, ...pos: string[]) => c.as(command, ...pos);
  switch (part) {
    case 'list':
      if (c.flag('json')) c.out(JSON.stringify(loadHarnesses(ctx).map(({ file: _file, ...a }) => a), null, 2));
      else listHarnesses(c, tryConfig(ctx) ?? DEFAULT_CONFIG);
      return 0;
    case 'show':
      if (!names[0]) return c.usage('Name the harness.');
      return show(c, tryConfig(ctx) ?? DEFAULT_CONFIG, findTool(ctx, names[0]));
    case 'models':
      return backgroundCommands.models!(one('models', ...names));
    case 'import':
      return setupCommands.import!(one('import', ...names));
    case 'prompt':
    case 'guide':
    case 'new':
    case 'check':
      return buildCommands.adapter!(one('adapter', part, ...names));
    case 'update':
      return setupCommands.sync!(one('sync', ...names));
    case 'remove':
      if (!names.length) return c.usage('Name the harness to take Friday out of. All of them: `friday uninstall`');
      return setupCommands.uninstall!(one('uninstall', ...names));
    default: {
      const all = loadHarnesses(ctx);
      if (names.length) {
        const known = (n: string) => all.some((a) => a.id === n.toLowerCase() || a.name.toLowerCase() === n.toLowerCase());
        const broken = names.map((n) => brokenHarness(ctx, n)).filter(Boolean);
        if (broken.length) throw new FridayError(broken.join('\n'));
        const unknown = names.filter((n) => !known(n));
        // A near miss is a typo; anything else is a harness Friday doesn't know yet.
        if (unknown.length && !unknown.some((n) => nearHarness(all, n))) {
          c.say(`Friday doesn't know ${list(unknown)} yet, but your AI can teach it.`);
          return buildCommands.adapter!(one('adapter', 'prompt', ...unknown));
        }
        return setupCommands.install!(one('install', ...names));
      }
      const cfg = loadConfig(ctx);
      const left = listed(ctx, cfg).filter((a) => !cfg.harnesses.includes(a.id));
      if (!left.length) {
        c.say('Friday is in every harness it knows. To add another: `friday harness add "<its name>"`');
        return 0;
      }
      if (!ctx.interactive) throw new FridayError(`Name the harness: ${left.map((a) => a.id).join(', ')}`);
      const picked = await pickMany(ctx, left.map((a) => ({ label: a.name, hint: detectHarness(ctx, a).detected ? 'on this computer' : 'not found here', value: a.id, on: detectHarness(ctx, a).detected })));
      return picked.length ? setupCommands.install!(one('install', ...picked)) : 0;
    }
  }
};

/** The older name for it: the list is this one's, the rest is the same. */
export const adapter: Handler = (c) => (!c.pos[0] || c.pos[0] === 'list' ? harness(c.as('harness', 'list')) : buildCommands.adapter!(c));
