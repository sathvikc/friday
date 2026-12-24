import path from 'node:path';
import type { Handler } from '../ui/args.js';
import { type Ctx, FridayError } from '../lib/context.js';
import { loadConfig } from '../home/config.js';
import { factsFile, listFacts } from '../memory/facts.js';
import { exists, listDir, readText } from '../lib/fsx.js';
import { parseFrontMatter } from '../lib/frontmatter.js';
import { skillsSourceDir } from '../memory/memory.js';
import { projectInfo } from '../harnesses/source.js';
import { SKILLS } from '../install/templates.js';
import { readUsage } from '../background/usage.js';
import { ago, plural, style, title } from '../ui/ui.js';
import { memoryCommands } from './memory.js';
import { editFile, named, takeAway } from './shared.js';

/**
 * Skills, and what is known about a project.
 */

// ---------- skills ----------

interface Skill {
  name: string;
  dir: string;
  description: string;
  /** Comes with Friday. */
  shipped: boolean;
}

function skills(ctx: Ctx): Skill[] {
  const root = skillsSourceDir(ctx);
  return listDir(root)
    .filter((d) => exists(path.join(root, d, 'SKILL.md')))
    .map((d) => ({ name: d, dir: path.join(root, d), description: parseFrontMatter(readText(path.join(root, d, 'SKILL.md')) ?? '').opts.description ?? '', shipped: d in SKILLS }));
}

export const skill: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['list', 'show', 'add', 'update', 'remove'], 'list');
  const all = skills(ctx);
  if (part === 'list') {
    const mine = all.filter((s) => !s.shipped);
    const used = readUsage(ctx);
    c.say(title(ctx, 'Skills', 'steps every harness can follow'));
    if (!mine.length) c.say('  None of yours yet. Ask your AI to keep something you repeat as a skill, or: `friday skill add <name> --description "<when to use it>" "<steps>"`');
    for (const s of mine) {
      c.say(`  ${style(ctx, 'bold', s.name)}  ${s.description}`);
      c.say(`    ${style(ctx, 'dim', `last used ${ago(ctx, used[`skill:${s.name}`])}`)}`);
    }
    const shipped = all.filter((s) => s.shipped);
    if (shipped.length) c.say(`\n${style(ctx, 'dim', `And ${plural(shipped.length, 'skill')} of Friday's own${c.flag('all') ? ':' : ': `friday skill list --all`'}`)}`);
    if (c.flag('all')) for (const s of shipped) c.say(`  ${s.name}`);
    return 0;
  }
  if (part === 'add') {
    if (!c.pos[1]) return c.usage('Name the skill.');
    if (all.some((s) => s.name === c.pos[1] || s.name === `friday-${c.pos[1]}`)) throw new FridayError(`There already is a skill ${c.pos[1]}. Change it: \`friday skill update ${c.pos[1]}\``);
    c.args.flags.skill = c.pos[1];
    return memoryCommands.teach!(c.as('teach', ...c.pos.slice(2)));
  }
  const s = named(all, c.pos[1], 'skill');
  const file = path.join(s.dir, 'SKILL.md');
  if (part === 'show') {
    c.out((readText(file) ?? '').trimEnd());
    return 0;
  }
  if (part === 'update') return editFile(c, cfg, file, `skill ${s.name}`);
  return takeAway(c, cfg, { kind: 'skill', name: s.name, path: s.dir, what: `the skill ${s.name}`, after: 'Your harnesses no longer have it.' });
};

// ---------- projects ----------

export const project: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['list', 'show', 'update', 'remove'], 'list');
  const all = listFacts(ctx).filter((p) => !p.project.startsWith('(')).map((p) => ({ ...p, name: p.project }));
  if (part === 'list') {
    c.say(title(ctx, 'Projects', 'what Friday knows about each'));
    if (!all.length) c.say('  None yet. Background learning finds them in your chats, and `friday teach --project "<what>"` adds to the one you are in.');
    for (const { name, facts } of all) {
      const known = facts.preferences.length + facts.learned.filter((x) => x.state === 'confirmed').length + facts.counted.length;
      c.say(`  ${style(ctx, 'bold', name)}  ${style(ctx, 'dim', plural(known, 'thing known', 'things known'))}`);
      if (facts.summary[0]) c.say(`    ${facts.summary[0]}`);
    }
    if (all.length) c.say('\nAll of one: `friday project show <name>`');
    return 0;
  }
  const typed = c.pos[1] ?? projectInfo(ctx.cwd, ctx.home)?.name;
  // `acme/api` is kept as acme-api, and `api` is enough when only one project ends that way.
  const kept = typed && path.basename(factsFile(ctx, typed), '.md');
  const ends = all.filter((p) => p.name.endsWith(`-${typed}`));
  const p = all.find((x) => x.name === kept) ?? (ends.length === 1 ? ends[0]! : named(all, typed, 'project'));
  if (part === 'show') return memoryCommands.facts!(c.as('facts', 'list', p.name));
  const file = factsFile(ctx, p.name);
  if (part === 'update') return editFile(c, cfg, file, `project ${p.name}`, 'New chats there have it.');
  return takeAway(c, cfg, { kind: 'project', name: p.name, path: file, what: `what Friday knows about ${p.name}`, after: 'The project itself is untouched.' });
};
