import path from 'node:path';
import type { Handler } from '../ui/args.js';
import { FridayError, pretty } from '../lib/context.js';
import { DEFAULT_CONFIG, loadConfig, saveConfig, tryConfig } from '../home/config.js';
import { checkHarness, harnessGuide, harnessPrompt, newHarness } from '../harnesses/check.js';
import { harnessName, loadHarnesses } from '../harnesses/registry.js';
import { readText, writeText } from '../lib/fsx.js';
import { gitCommit } from '../lib/git.js';
import { IDEA_KINDS, markIdeas, readIdeas, suggest } from '../memory/ideas.js';
import { footprint } from '../install/install.js';
import { modelInstructions, renderInstructions } from '../install/instructions.js';
import { mcpWarnings, registerMcp, SERVER_PRESETS } from '../install/mcp-register.js';
import { BASE_TEMPLATE } from '../install/templates.js';
import { approveTool, describeQueue, readQueue, rejectTool, wantTool } from '../tools/toolqueue.js';
import { describeTools, getTool, runTool, scaffoldTool } from '../tools/tools.js';
import { list, plural, rows, style, table, title } from '../ui/ui.js';
import { afterChange, editFile, findTool, takeAway } from './shared.js';

/**
 * Things the user's AI builds for them: tools and what waits to be written, hooks, subagents and servers.
 */

const tool: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const typed = c.part(['list', 'show', 'add', 'update', 'remove', 'run', 'new', 'queue', 'approve', 'reject', 'want'], 'list');
  const part = typed === 'new' ? 'add' : typed;
  if (part === 'list') {
    c.say(title(ctx, 'Tools', pretty(path.join(ctx.fridayHome, 'tools'), ctx)));
    const lines = describeTools(ctx);
    if (!lines.length) c.say('  None yet. When your AI asks one of your systems the same thing twice, it can keep a small script for it here.');
    for (const l of lines) c.say(l);
    const waiting = readQueue(ctx).filter((q) => q.status === 'proposed' || q.status === 'drafted' || q.status === 'blocked');
    if (waiting.length) c.say(`\n${plural(waiting.length, 'idea or draft', 'ideas or drafts')} waiting: \`friday tool queue\``);
    return 0;
  }
  if (part === 'queue') {
    c.say(title(ctx, 'Tool ideas and drafts'));
    const lines = describeQueue(ctx);
    if (!lines.length) c.say('  None.');
    for (const l of lines) c.say(l);
    if (readQueue(ctx).some((q) => q.status === 'drafted')) c.say('\nKeep one: `friday tool approve <name>`. Drop it: `friday tool reject <name>`');
    return 0;
  }
  const name = c.pos[1];
  if (!name) return c.usage('Name the tool.');
  switch (part) {
    case 'run': {
      const r = runTool(ctx, getTool(ctx, name), c.rest);
      if (r.output) c.out(r.output);
      if (r.cut) c.out(`[cut: ${r.cut} more characters. Narrow the question, or make the tool print less.]`);
      if (r.error) throw new FridayError(`${name}: ${r.error}`);
      return 0;
    }
    case 'show': {
      const t = getTool(ctx, name);
      c.say(title(ctx, t.name, t.status === 'draft' ? 'a draft, waiting in `friday review`' : t.system));
      if (t.description) c.say(`  ${t.description}`);
      for (const l of rows(ctx, [
        ['Runs', t.run.join(' ')],
        ['Signs in', t.auth === 'none' ? 'no need to' : `with a ${t.auth === 'cli' ? 'command of its own' : t.auth}${t.secretEnv ? ` from ${t.secretEnv} in ~/.friday/.env` : ''}`],
        ['Changes things', t.writes ? 'yes, so agents never run it on their own' : 'no'],
        ['Folder', pretty(t.dir, ctx)],
      ])) c.say(l);
      if (t.notes) c.say(`\n${t.notes}`);
      return 0;
    }
    case 'update': {
      const t = getTool(ctx, name);
      const script = t.run.slice(1).map((a) => path.join(t.dir, a)).find((f) => readText(f) !== null);
      return editFile(c, cfg, script ?? path.join(t.dir, 'TOOL.md'), `tool ${name}`, `Try it: \`friday tool run ${name}\``);
    }
    case 'remove': {
      const t = getTool(ctx, name);
      return takeAway(c, cfg, { kind: 'tool', name, path: t.dir, what: `the tool ${name}` });
    }
    case 'add': {
      const dir = scaffoldTool(ctx, name, { description: c.str('description'), system: c.str('system'), auth: c.str('auth'), secretEnv: c.str('secret-env') });
      c.say(`✓ Started ${name} in ${pretty(dir, ctx)}`);
      c.say(`  Fill in TOOL.md and ${name}.mjs, then try it: \`friday tool run ${name}\``);
      return 0;
    }
    case 'want': {
      const r = wantTool(ctx, name, c.pos.slice(2).join(' '));
      c.say(`✓ ${r.message}`);
      if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: tool idea ${name}`);
      return 0;
    }
    case 'approve':
      approveTool(ctx, name);
      afterChange(ctx, cfg, `friday: approve tool ${name}`);
      c.say(`✓ Kept ${name}. Every one of your harnesses can use it now.`);
      return 0;
    default: {
      const draft = rejectTool(ctx, name);
      if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: reject tool ${name}`);
      c.say(`✓ ${draft ? `Dropped the draft of ${name}` : `Dropped ${name}`}. It won't come up again.`);
      return 0;
    }
  }
};

const server: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['list', 'show', 'add', 'update', 'remove'], 'list');
  if (part === 'list') {
    const servers = Object.entries(cfg.servers ?? {});
    c.say(title(ctx, 'MCP servers', "in every harness, beside Friday's own"));
    if (servers.length) for (const l of table(ctx, ['Name', 'Command'], servers.map(([n, command]) => [n, command.join(' ')]))) c.say(l);
    else c.say('  None yet.');
    const ready = Object.entries(SERVER_PRESETS).filter(([n]) => !cfg.servers?.[n]);
    if (ready.length) c.say('\nReady to add:');
    for (const l of rows(ctx, ready.map(([n, p]) => [`friday server add ${n}`, p.about]))) c.say(l);
    c.say(`${ready.length ? '' : '\n'}Any other: \`friday server add <name> -- <command>...\``);
    return 0;
  }
  const name = c.pos[1];
  if (!name) return c.usage('Name the server.');
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(name) || name === 'friday') throw new FridayError(`"${name}" can't be a server's name: use small letters, digits, - and _, and not "friday".`);
  if (part === 'show' || part === 'update') {
    const now = cfg.servers?.[name];
    if (!now) throw new FridayError(`There's no server "${name}". \`friday server\` lists them.`);
    if (part === 'show') {
      c.say(title(ctx, name, 'an MCP server in every harness'));
      for (const l of rows(ctx, [['Command', now.join(' ')], ['In', list(cfg.harnesses.map((id) => harnessName(ctx, id))) || 'no harness yet']])) c.say(l);
      return 0;
    }
    if (!c.rest.length) return c.usage(`Say what starts it now: \`friday server update ${name} -- <command>...\``);
  }
  if (part !== 'remove') {
    const command = c.rest.length ? c.rest : SERVER_PRESETS[name]?.command;
    if (!command) return c.usage(`Say what starts it: \`friday server add ${name} -- <command>...\``);
    cfg.servers = { ...(cfg.servers ?? {}), [name]: command };
  } else {
    if (!cfg.servers?.[name]) throw new FridayError(`There's no server "${name}". \`friday server\` lists them.`);
    const { [name]: _gone, ...others } = cfg.servers;
    cfg.servers = others;
  }
  saveConfig(ctx, cfg);
  const tools = loadHarnesses(ctx).filter((a) => cfg.harnesses.includes(a.id));
  const warnings = tools.flatMap((a) => mcpWarnings(registerMcp(ctx, cfg, a)).map((w) => `${a.name}: ${w}`));
  if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: server ${part} ${name}`);
  c.say(part !== 'remove' ? `✓ ${part === 'add' ? 'Added' : 'Changed'} ${name} ${part === 'add' ? 'to' : 'in'} ${list(tools.map((a) => a.name)) || 'Friday'}. Open chats need a restart to see it.` : `✓ Took ${name} out of ${list(tools.map((a) => a.name)) || 'Friday'}`);
  for (const w of warnings) c.say(`! ${w}`);
  return 0;
};

const ideas: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['list', 'done', 'reject'], 'list');
  if (part === 'list') {
    const all = readIdeas(ctx).filter((i) => c.flag('all') || i.state === 'open' || i.state === 'wanted');
    c.say(title(ctx, 'Ideas', 'things that could save you work'));
    if (!all.length) c.say('  None. Your harnesses add one when they see you repeat something.');
    const state = { open: '', wanted: ', you said yes', done: ', made', declined: ', rejected' } as const;
    for (const i of all) {
      c.say(`  ${String(i.n).padStart(2)}. ${style(ctx, 'bold', i.name)}  ${style(ctx, 'dim', `${i.kind}, ${i.day}${state[i.state]}`)}`);
      c.say(`     ${i.why}`);
    }
    if (all.some((i) => i.state === 'open')) c.say('\nLike one? Ask any of your harnesses to make it. Not for you: `friday ideas reject <n>`');
    return 0;
  }
  const ns = c.numbers(1);
  if (!ns.length) return c.usage('Give the numbers `friday ideas` shows.');
  const hit = markIdeas(ctx, ns, part === 'done' ? 'done' : 'declined');
  c.say(hit.length ? `✓ ${part === 'done' ? 'Made' : 'Rejected, and not suggested again'}: ${list(hit.map((i) => i.name))}` : 'No open idea has that number.');
  if (hit.length && cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: ideas ${part}`);
  return 0;
};

const suggestIdea: Handler = (c) => {
  const cfg = loadConfig(c.ctx);
  const [kind, name, ...why] = c.pos;
  if (!kind || !name) return c.usage(`Say what kind (${IDEA_KINDS.join(', ')}), its name, and why.`);
  const r = suggest(c.ctx, kind, name, why.join(' '));
  c.say(`${r.added ? '✓ ' : ''}${r.message}`);
  if (r.added && cfg.git && !c.ctx.dryRun) gitCommit(c.ctx, `friday: idea ${kind} ${name}`);
  return 0;
};

const adapter: Handler = (c) => {
  const { ctx } = c;
  const part = c.part(['new', 'check', 'prompt', 'guide'], 'guide');
  if (part === 'prompt') {
    c.say('Paste this into the harness you want to add, or into any AI that can run commands:\n');
    c.say(`      ${harnessPrompt(ctx, c.pos.slice(1).join(' '))}`);
    c.say('\nNo AI here that runs commands? `friday harness guide` has the same steps, to follow yourself.');
    return 0;
  }
  if (part === 'guide') {
    c.out(harnessGuide(ctx, tryConfig(ctx) ?? DEFAULT_CONFIG));
    return 0;
  }
  const id = c.pos[1];
  if (!id) return c.usage('Name the harness.');
  if (part === 'new') {
    const file = newHarness(ctx, id, { name: c.str('name'), like: c.str('like') });
    c.say(`✓ Started ${pretty(file, ctx)}`);
    c.say(`  Fill it in from its docs, then: \`friday harness check ${id}\``);
    return 0;
  }
  const r = checkHarness(ctx, loadConfig(ctx), id);
  for (const l of r.lines) c.say(l);
  c.say(r.problems ? `\n${plural(r.problems, 'thing')} to fix before it can be installed.` : `\n✓ Ready: \`friday harness add ${r.id}\`${r.warnings ? `. ${plural(r.warnings, 'thing')} to look at first.` : ''}`);
  return r.problems ? 1 : 0;
};

const render: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  if (!c.pos[0]) return c.usage('Name the harness.');
  const a = findTool(ctx, c.pos[0]);
  c.out(renderInstructions(ctx, cfg, a).trimEnd());
  const model = c.str('model');
  if (model) {
    const m = modelInstructions(ctx, a.id, model);
    c.say(`\n---\nAdded when a chat starts with ${m.key ?? model}${m.files.length ? ` (${m.files.map((f) => pretty(f, ctx)).join(', ')})` : ''}:`);
    c.out(m.text || `Nothing: no file in instructions/model/ or instructions/harness/${a.id}/model/ is for it.`);
  }
  return 0;
};

const template: Handler = (c) => {
  const { ctx } = c;
  const own = path.join(ctx.fridayHome, 'instructions', 'base.md');
  if (!c.flag('eject')) {
    c.out((readText(own) ?? BASE_TEMPLATE).trimEnd());
    return 0;
  }
  if (readText(own) !== null) throw new FridayError(`You already have your own copy: ${pretty(own, ctx)}`);
  writeText(ctx, own, BASE_TEMPLATE);
  c.say(`✓ Your copy is ${pretty(own, ctx)}. Edit it, then \`friday sync\`.`);
  c.say("  Updates no longer change it. Delete the file to go back to Friday's.");
  return 0;
};

const files: Handler = (c) => {
  const { ctx } = c;
  const all = footprint(ctx, loadConfig(ctx));
  c.say(title(ctx, 'Files Friday wrote', `outside ${pretty(ctx.fridayHome, ctx)}`));
  if (!all.length) {
    c.say('  None.');
    return 0;
  }
  // A folder of skills is one line.
  const body: string[][] = [];
  const skills = new Map<string, string[]>();
  for (const f of all) {
    const dir = f.kind === 'skill' ? path.dirname(f.path) : undefined;
    const group = dir && skills.get(dir);
    if (group) group[1] = `${Number(group[1]!.split(' ')[0]) + 1} skills`;
    else {
      const row = [f.tool, dir ? '1 skill' : f.kind, pretty(dir ? path.join(dir, 'friday-*') : f.path, ctx)];
      if (dir) skills.set(dir, row);
      body.push(row);
    }
  }
  for (const l of table(ctx, ['For', 'What', 'Where'], body)) c.say(l);
  c.say('\n`friday uninstall` takes all of it out. Your own text in shared files stays.');
  return 0;
};

export { files as filesWritten };
export const buildCommands: Record<string, Handler> = { tool, server, ideas, suggest: suggestIdea, adapter, render, template, files };
