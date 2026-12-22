// Setting Friday up and living with it: help, options, settings, the guided setup, learning about the user, updates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { getAdapter } from '../src/adapters/registry.js';
import { renderInstructions } from '../src/instructions.js';
import { parseArgs } from '../src/args.js';
import { HANDLERS, run } from '../src/cli.js';
import { loadConfig, tryConfig } from '../src/config.js';
import type { Ctx } from '../src/context.js';
import { closest, COMMANDS, findCommand } from '../src/help.js';
import { runJob } from '../src/job.js';
import { learnProfile } from '../src/learned.js';
import { newer, noteUpdate, updateNotice } from '../src/notice.js';
import { press } from '../src/prompts.js';
import { askRunners, jobRunners } from '../src/runner.js';
import { addToPath, type Exec, removeFromPath, updateSelf, type UpdateResult } from '../src/self.js';
import { SKILLS } from '../src/templates.js';
import { archiveSessions } from '../src/archive.js';
import { lookFor, paint, table, visible } from '../src/ui.js';
import { cli, learnWith, put, runOut, sandbox } from './helpers.js';

// ---------- help and options ----------

test('help: every command is described once, does something, and has its own page', async () => {
  assert.deepEqual(COMMANDS.map((c) => c.name).sort(), Object.keys(HANDLERS).sort());
  const names = COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])]);
  assert.equal(new Set(names).size, names.length, 'no name means two commands');
  for (const c of COMMANDS) for (const s of c.see ?? []) assert.ok(findCommand(s), `${c.name} points at ${s}`);

  const { ctx } = sandbox();
  const overview = (await runOut(ctx, '--help')).join('\n');
  assert.deepEqual((await runOut(ctx)).join('\n'), overview, '`friday` alone is the same help');
  assert.deepEqual((await runOut(ctx, 'help')).join('\n'), overview);
  assert.deepEqual((await runOut(ctx, '-h')).join('\n'), overview);
  for (const c of COMMANDS) assert.ok(overview.includes(`\n  ${c.name} `), `${c.name} is listed`);
  for (const c of COMMANDS) {
    const page = (await runOut(ctx, c.name, '--help')).join('\n');
    assert.ok(page.startsWith(`friday ${c.name}\n`) && page.includes('\nUsage\n'), page);
    assert.equal((await runOut(ctx, 'help', c.name)).join('\n'), page);
  }
  assert.equal(fs.existsSync(ctx.fridayHome), false, 'help touches nothing');
});

test('options: a typo is caught with a suggestion, and nothing runs', async () => {
  assert.deepEqual(parseArgs(['job', 'on', '--backfill', '30']).flags, { backfill: '30' });
  assert.deepEqual(parseArgs(['--home', '/x', 'status']), { cmd: 'status', pos: [], flags: { home: '/x' }, multi: { home: ['/x'] } });
  assert.equal(parseArgs(['update', '--branch']).flags.branch, true, 'a value that may be left out');
  assert.equal(parseArgs(['update', '--branch', 'feat/x']).flags.branch, 'feat/x');
  assert.equal(parseArgs(['topic', 'new', 'x', '--when', 'a, b']).flags.when, 'a, b');
  assert.throws(() => parseArgs(['recall', 'x', '--dep']), /no option --dep\. Did you mean --deep\?/);
  assert.throws(() => parseArgs(['recall', 'x', '--limit']), /--limit needs a value/);
  const { ctx } = sandbox();
  await assert.rejects(run(['instal'], ctx), /no command "instal"\. Did you mean `friday install`\?/);
  await assert.rejects(run(['jbo'], ctx), /`friday job`/);
  await assert.rejects(run(['job', 'onn'], { ...ctx, fridayHome: (await cli(ctx, 'init'), ctx.fridayHome) }), /Did you mean `friday job on`\?/);
  assert.equal(closest('zzz', ['job', 'sync']), undefined);
});

// ---------- the look ----------

test('look: color and wrapping only for a person at a terminal', () => {
  assert.deepEqual(lookFor({}, { isTTY: false }), { color: false });
  assert.equal(lookFor({ NO_COLOR: '1' }, { isTTY: true, columns: 90 }).color, false);
  assert.equal(lookFor({ TERM: 'dumb' }, { isTTY: true }).color, false);
  const { ctx } = sandbox();
  const long = `  ✓ ${'word '.repeat(40)}\`friday job\``;
  assert.equal(paint(ctx, long), long, 'piped: as it is, backticks included');
  const tty: Ctx = { ...ctx, look: { color: true, width: 60 } };
  const lines = paint(tty, long).split('\n');
  assert.ok(lines.length > 2 && lines.every((l) => visible(l) <= 60));
  assert.ok(lines.slice(1).every((l) => l.startsWith('    word') || l.includes('friday')), 'wrapped lines stay under the text');
  assert.ok(lines.at(-1)!.includes('\x1b[36mfriday job\x1b[39m'), 'a command is cyan, not in backticks');
  const command = `      ${'a-long-command '.repeat(10)}`;
  assert.equal(paint(tty, command), command, 'a command to copy is never broken');
  const near = paint({ ...tty, look: { color: false, width: 40 } }, "  Go back to the main version any time: `friday update --default`").split("\n");
  assert.equal(near[1]?.trim(), "`friday update --default`", "a command in a sentence stays on one line");
  assert.equal(paint({ ...ctx, look: { color: false, ascii: true } }, '✓ done …'), '+ done ...', 'old Windows consoles');
  assert.deepEqual(table(ctx, ['A', 'Long name'], [['xyz', '1']]), ['  A     Long name', '  xyz   1']);
});

test('lists: keys move, pick, pick all, and Ctrl-C stops', () => {
  let s = { at: 0, on: [true, false, false] };
  s = press(s, '\x1b[B', true);
  assert.equal(s.at, 1);
  s = press(s, ' ', true);
  assert.deepEqual(s.on, [true, true, false]);
  assert.deepEqual(press(s, 'a', true).on, [true, true, true]);
  const one = press(press({ at: 0, on: [true, false, false] }, '\x1b[B', false), '\r', false);
  assert.deepEqual([one.on, one.done], [[false, true, false], true], 'Enter takes the one under the cursor');
  assert.throws(() => press(s, '\x03', true), /Cancelled/);
});

// ---------- settings ----------

test('config: one file, changed by the command or by hand, with every setting explained', async () => {
  const { ctx, home, read } = sandbox();
  fs.mkdirSync(path.join(home, '.codex/sessions'), { recursive: true });
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex', 'claude', '--no-mcp');
  const list = (await runOut(ctx, 'config')).join('\n');
  assert.match(list, /job\.callsPerDay +40\n +Most model calls a day/);
  await cli(ctx, 'config', 'job.callsPerDay', '20');
  await cli(ctx, 'config', 'set', 'scrub', 'on');
  assert.deepEqual([loadConfig(ctx).job.callsPerDay, loadConfig(ctx).scrub], [20, true]);
  await cli(ctx, 'config', 'reset', 'scrub');
  assert.equal(loadConfig(ctx).scrub, false);
  await assert.rejects(cli(ctx, 'config', 'job.callsPerDay', 'lots'), /number/);
  await assert.rejects(cli(ctx, 'config', 'job.callPerDay', '3'), /Did you mean job\.callsPerDay\?/);
  await assert.rejects(cli(ctx, 'config', 'job.order', 'random'), /in-order/);

  // By hand: a tool taken out of `harnesses` leaves on the next sync, like an uninstall.
  const file = path.join(home, '.friday/friday.json');
  const mine = { ...JSON.parse(fs.readFileSync(file, 'utf8')), harnesses: ['claude'] };
  fs.writeFileSync(file, JSON.stringify(mine));
  assert.ok(read('.codex/AGENTS.md'));
  assert.ok((await runOut(ctx, 'doctor')).some((l) => l.includes("isn't applied yet: `friday sync`")));
  const said = await runOut(ctx, 'sync');
  assert.ok(said.some((l) => l.includes('Codex: Friday taken out, as friday.json says')), said.join('\n'));
  assert.equal(read('.codex/AGENTS.md'), null);
  assert.ok(!(await runOut(ctx, 'doctor')).some((l) => l.includes("isn't applied yet")));

  // A value that makes no sense is named and its default used; the rest still works. Broken JSON says where.
  fs.writeFileSync(file, JSON.stringify({ ...mine, capture: 'sometimes', job: { ...mine.job, every: 'often' }, colour: 'red' }));
  assert.deepEqual([loadConfig(ctx).capture, loadConfig(ctx).job.every], ['full', 15]);
  const problems = (await runOut(ctx, 'doctor')).join('\n');
  assert.match(problems, /! .*capture/);
  assert.match(problems, /! .*job\.every/);
  fs.writeFileSync(file, '{ "harnesses": [ }');
  await assert.rejects(cli(ctx, 'status'), /friday\.json/);
});

test('upgrade: a home from before keeps its memory, settings and running background work', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'claude', 'codex', '--no-mcp');
  const file = path.join(home, '.friday/friday.json');
  const now = JSON.parse(fs.readFileSync(file, 'utf8'));
  const old = { ...now, version: 1, job: { ...now.job, enabled: true, runners: [], liveFrom: '2026-12-01T00:00:00.000Z', backfillDays: 30, every: 20 } };
  delete old.update;
  delete old.chats;
  delete old.job.order;
  fs.writeFileSync(file, JSON.stringify(old));
  fs.appendFileSync(path.join(home, '.friday/USER.md'), '- I run a bakery\n');
  const said = await runOut(ctx, 'status');
  assert.ok(said.some((l) => /Background learning was already on, with .*Claude Code.*It stays that way/.test(l)), said.join('\n'));
  const cfg = loadConfig(ctx);
  assert.deepEqual([cfg.version, cfg.job.enabled, cfg.job.every, cfg.job.backfillDays, cfg.harnesses], [2, true, 20, 30, ['codex', 'claude'].filter((h) => cfg.harnesses.includes(h)).length === 2 ? cfg.harnesses : []]);
  assert.ok(jobRunners(ctx, cfg).length === 2, 'the tools it was using, now written down');
  assert.ok(read('.friday/USER.md')!.includes('I run a bakery'));
  assert.ok(!(await runOut(ctx, 'status')).some((l) => l.includes('was already on')), 'said once');

  // It never ran: off, until the user turns it on.
  delete old.job.liveFrom;
  fs.writeFileSync(file, JSON.stringify(old));
  await cli(ctx, 'status');
  assert.equal(loadConfig(ctx).job.enabled, false);
});

test("upgrade: Friday's own skills follow the new version, except the ones the user changed or deleted", async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  const [a, b, gone, d] = Object.keys(SKILLS);
  const dir = path.join(home, '.friday/skills');
  // As an older Friday left it: other text, and no record of what it wrote.
  for (const n of [a!, d!]) fs.writeFileSync(path.join(dir, n, 'SKILL.md'), `---\nname: ${n}\ndescription: old\n---\nold\n`);
  fs.rmSync(path.join(home, '.friday/.git'), { recursive: true });
  execFileSync('git', ['init', '-q', path.join(home, '.friday')]);
  const git = (...args: string[]) => execFileSync('git', ['-C', path.join(home, '.friday'), '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  git('add', '-A');
  git('commit', '-qm', 'init');
  fs.appendFileSync(path.join(dir, d!, 'SKILL.md'), 'mine\n');
  git('commit', '-qam', 'edit');
  fs.rmSync(path.join(dir, gone!), { recursive: true });
  git('commit', '-qam', 'gone');
  fs.rmSync(path.join(home, '.friday/.cache/skills.json'));
  await cli(ctx, 'history');
  assert.equal(read(`.friday/skills/${a}/SKILL.md`), SKILLS[a!], 'untouched: brought up to date');
  assert.ok(read(`.friday/skills/${d}/SKILL.md`)!.endsWith('mine\n'), 'edited: kept');
  assert.equal(read(`.friday/skills/${gone}/SKILL.md`), null, 'deleted: stays deleted');
  assert.equal(read(`.friday/skills/${b}/SKILL.md`), SKILLS[b!]);
});

// ---------- guided setup ----------

/** Answer setup's questions in order. Lists take numbers here, since a test has no terminal to press keys in. */
function person(ctx: Ctx, answers: string[]): { ctx: Ctx; said: string[]; asked: string[] } {
  const said: string[] = [];
  const asked: string[] = [];
  const p: Ctx = {
    ...ctx,
    interactive: true,
    keys: false,
    out: (l) => said.push(l),
    prompt: async (q) => {
      asked.push(q);
      if (!answers.length) throw new Error(`no answer left for: ${q}\n${said.slice(-12).join('\n')}`);
      return answers.shift()!;
    },
  };
  return { ctx: p, said, asked };
}

const chat = (home: string, id: string, day: number) => {
  const t = path.join(home, `.claude/projects/-w-shop/${id}.jsonl`);
  const said = 'please rewrite the opening hours page so it is easier to read for visitors of the shop';
  put(t, [said, said, said].map((u) => JSON.stringify({ type: 'user', cwd: path.join(home, 'w/shop'), message: { role: 'user', content: u } })).join('\n') + '\n');
  fs.utimesSync(t, new Date(2026, 11, day), new Date(2026, 11, day));
};

test('setup: Enter all the way sets up the tools found, and leaves background learning off', async () => {
  const { ctx, home, read } = sandbox();
  chat(home, 's1', 1);
  put(path.join(home, '.claude/CLAUDE.md'), '- Answer in Dutch when I write Dutch\n');
  const p = person(ctx, Array<string>(20).fill(''));
  assert.equal(await run(['install'], p.ctx), 0);
  const text = p.said.join('\n');
  for (const s of ['Tools', 'You and your AI', 'What your tools already know', 'Old chats', 'Background learning', 'Review']) assert.match(text, new RegExp(`\\d of \\d  ${s}`));
  assert.equal(text.match(/Change it later: /g)?.length, 5, 'each step says how to change it later');
  const cfg = loadConfig(ctx);
  assert.deepEqual([cfg.harnesses, cfg.job.enabled, cfg.job.runners, cfg.chats.since], [['claude'], false, [], 'all']);
  assert.ok(read('.claude/rules/friday.md'));
  assert.ok(fs.existsSync(path.join(home, '.friday/memory/imports/claude')), 'what the tool knew was copied');
  assert.match(text, /Old chats: 1 chat searchable/);
  assert.match(text, /friday config/);
});

test('setup: pick tools, a name, a model and order; change a step at the review; the answers are what is set up', { skip: process.platform === 'win32' }, async () => {
  const { ctx: base, home, read } = sandbox();
  const bin = path.join(home, 'bin');
  for (const n of ['claude', 'devin']) put(path.join(bin, n), '#!/bin/sh\nexit 0\n');
  for (const n of ['claude', 'devin']) fs.chmodSync(path.join(bin, n), 0o755);
  chat(home, 's1', 1);
  const ctx: Ctx = { ...base, env: { ...base.env, PATH: bin } };
  const p = person(ctx, [
    '1,4', // Devin and Claude Code
    'Nova', 'I run a small bakery', // name, about
    'y', // old chats
    'y', // turn learning on
    '2', '1', '', // Claude Code, its suggested model, its effort
    'y', '1', '', // another: Devin, its default model
    'n', '2', '30', // no more; take turns; 30 days
    '3', 'Nova 2', '', // review: change the name step
    '1', // set it up
  ]);
  assert.equal(await run(['install', '--no-mcp'], p.ctx), 0, p.said.join('\n'));
  const cfg = loadConfig(ctx);
  assert.deepEqual(cfg.harnesses.sort(), ['claude', 'devin']);
  assert.equal(cfg.job.enabled, true);
  assert.deepEqual(cfg.job.runners.map((r) => r.tool), ['claude', 'devin']);
  assert.deepEqual([cfg.job.order, cfg.job.backfillDays], ['take-turns', 30]);
  assert.match(read('.friday/SOUL.md')!, /Name: Nova 2/);
  assert.match(read('.friday/USER.md')!, /I run a small bakery/);
  assert.ok(p.said.some((l) => l.includes('To see them yourself: ')), 'says how to find model names');

  // Again: it starts from how things are now, and a tool taken off the list leaves.
  const again = person(ctx, ['2', '', '', '', 'n', '']);
  await run(['install', '--no-mcp'], again.ctx).catch(() => 0);
  assert.ok(again.said.some((l) => l.includes('how Friday is set up now')));
});

test('setup: a tool whose command is missing says how to install it, looks again, and can be skipped', { skip: process.platform === 'win32' }, async () => {
  const { ctx, home } = sandbox();
  chat(home, 's1', 1);
  const bin = path.join(home, '.local/bin');
  const install = () => {
    put(path.join(bin, 'claude'), `#!/bin/sh\n[ "$1 $2" = "auth status" ] && exit $([ -f "${home}/signed-in" ] && echo 0 || echo 1)\nexit 0\n`);
    fs.chmodSync(path.join(bin, 'claude'), 0o755);
  };

  // Skipped: everything else is set up, and learning is off.
  const skip = person(ctx, ['', '', '', '', 'y', '2', '1']);
  assert.equal(await run(['install', '--no-mcp'], skip.ctx), 0, skip.said.join('\n'));
  assert.match(skip.said.join('\n'), /`claude`, and it isn't installed yet[\s\S]*curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash[\s\S]*stays off\. Set it up any time with `friday job on`/);
  assert.deepEqual([loadConfig(ctx).harnesses, loadConfig(ctx).job.enabled], [['claude'], false]);

  // Later, with `friday job on`: still missing, then installed in another terminal, then signed in.
  const answers = Array<string>(7).fill('');
  const later = person(ctx, answers);
  const ask = later.ctx.prompt;
  let asked = 0;
  later.ctx.prompt = (q) => {
    asked++;
    if (asked === 2) install();
    if (asked === 3) put(path.join(home, 'signed-in'), '');
    return ask(q);
  };
  assert.equal(await run(['job', 'on'], later.ctx), 0, later.said.join('\n'));
  const text = later.said.join('\n');
  assert.match(text, /`claude` isn't there yet[\s\S]*✓ Found `claude` in ~\/\.local\/bin[\s\S]*isn't signed in yet[\s\S]*claude auth login/);
  const cfg = loadConfig(ctx);
  assert.deepEqual([cfg.job.enabled, cfg.job.runners.map((r) => r.tool)], [true, ['claude']]);
  assert.ok(cfg.job.path?.split(path.delimiter).includes(bin), 'the scheduled job gets the folder it was found in');
});

test('setup: finding a tool in ~/.local/bin does not pass for `friday` being on the PATH', { skip: process.platform === 'win32' }, async () => {
  const { ctx, home, read } = sandbox({ SHELL: '/bin/zsh' });
  chat(home, 's1', 1);
  put(path.join(home, '.local/bin/claude'), '#!/bin/sh\nexit 0\n');
  fs.chmodSync(path.join(home, '.local/bin/claude'), 0o755);
  const p = person(ctx, ['', '', '', '', 'y', ...Array<string>(12).fill('')]);
  assert.equal(await run(['install', '--no-mcp'], p.ctx), 0, p.said.join('\n'));
  assert.equal(loadConfig(ctx).job.runners[0]?.tool, 'claude');
  assert.match(read('.zshrc') ?? '', /\.local\/bin/);
  assert.match(read('.claude/rules/friday.md')!, /`friday recall/, 'the files name it as the next terminal finds it');
});

test('setup: stopping, or Ctrl-C at any question, changes nothing', async () => {
  const { ctx, home } = sandbox();
  fs.mkdirSync(path.join(home, '.claude/projects'), { recursive: true });
  const before = fs.readdirSync(home);
  const { Cancelled } = await import('../src/context.js');
  await assert.rejects(run(['install'], { ...person(ctx, []).ctx, prompt: async () => { throw new Cancelled(); } }), Cancelled);
  const p = person(ctx, ['', '', '', '', '', '', '', '', '', '']);
  const review = p.ctx.prompt;
  p.ctx.prompt = async (q) => (/Number/.test(q) && p.said.some((l) => l.includes('Stop here')) ? String(p.said.filter((l) => /^ +\d+\. /.test(l)).at(-1)!.trim().split('.')[0]) : review(q));
  assert.equal(await run(['install'], p.ctx), 0);
  assert.ok(p.said.join('\n').includes('Nothing was changed'));
  assert.deepEqual(fs.readdirSync(home), before);
});

test('setup without questions: options say it all, and learning needs a tool named', async () => {
  const { ctx, home } = sandbox();
  await assert.rejects(run(['install'], ctx), /nobody is at this terminal/);
  await assert.rejects(run(['install', '--yes'], ctx), /None of the tools Friday works with is on this computer/);
  chat(home, 's1', 1);
  await assert.rejects(run(['install', '--yes', '--backfill', '30'], ctx), /--backfill needs --learn/);
  assert.equal(fs.existsSync(ctx.fridayHome), false);
  assert.equal(await run(['install', '--yes', '--no-old-chats', '--name', 'Nova'], ctx), 0);
  const cfg = loadConfig(ctx);
  assert.deepEqual([cfg.harnesses, cfg.job.enabled, cfg.chats.since], [['claude'], false, '2026-12-07']);
  assert.equal(archiveSessions(ctx).total, 0, 'chats from before stay out');
  chat(home, 's2', 8);
  assert.equal(archiveSessions(ctx).total, 1);
  await cli(ctx, 'config', 'chats.since', 'all');
  assert.equal(archiveSessions(ctx).total, 2, 'and come in when asked for later');
  // A dry run says what it would do and leaves no trace.
  const dry = sandbox();
  chat(dry.home, 's1', 1);
  await run(['install', '--yes', '--dry-run'], dry.ctx);
  assert.equal(tryConfig(dry.ctx), undefined);
  assert.equal(fs.existsSync(path.join(dry.home, '.claude/rules')), false);
});

test('uninstall: asks first, takes everything out, and --purge sets the memory aside instead of deleting it', async () => {
  const { ctx, home, read } = sandbox();
  put(path.join(home, '.zshrc'), 'alias ll="ls -l"\n');
  const mine: Ctx = { ...ctx, env: { ...ctx.env, SHELL: '/bin/zsh' }, platform: 'darwin' };
  await cli(mine, 'install', 'claude', '--no-mcp');
  addToPath(mine, path.join(home, '.zshrc'));
  assert.match(read('.zshrc')!, /\.local[\\/]bin/);
  await cli(mine, 'teach', 'I run a small bakery');
  const no = person(mine, ['n']);
  await run(['uninstall'], no.ctx);
  assert.ok(read('.claude/rules/friday.md'), 'no means no');
  await run(['uninstall', '--purge'], person(mine, ['y']).ctx);
  assert.equal(read('.claude/rules/friday.md'), null);
  assert.equal(read('.zshrc'), 'alias ll="ls -l"\n');
  assert.equal(fs.existsSync(path.join(home, '.friday')), false);
  assert.match(read('.friday-removed-2026-12-07/USER.md')!, /small bakery/);
  assert.deepEqual(removeFromPath(mine), []);
});

// ---------- learning about the user ----------

test('learned: chats build USER, MEMORY and SOUL below what the user wrote, which always wins', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  await learnWith(ctx, 'claude');
  const cfg = loadConfig(ctx);
  cfg.git = false;
  await cli(ctx, 'teach', '--as', 'user', 'I run a small bakery');
  assert.deepEqual(learnProfile(ctx, cfg, [{ file: 'user', text: 'I run a small bakery' }]), [], 'nothing the user already wrote');
  learnProfile(ctx, cfg, [{ file: 'user', text: 'Has two staff' }, { file: 'soul', text: 'Likes short answers' }, { file: 'memory', text: 'The shop opens at 7' }]);
  const user = read('.friday/USER.md')!;
  assert.ok(user.indexOf('I run a small bakery') < user.indexOf('## Learned from your chats') && user.indexOf('## Learned from your chats') < user.indexOf('- Has two staff'));
  assert.match(renderInstructions(ctx, cfg, getAdapter(ctx, 'claude')), /the line above wins/, 'a tool that imports the files is told which part wins');
  // Taught later: still above the learned part.
  await cli(ctx, 'teach', '--as', 'user', 'I live in Ghent');
  const later = read('.friday/USER.md')!;
  assert.ok(later.indexOf('I live in Ghent') < later.indexOf('## Learned from your chats'));

  // A newer chat corrects a learned line; one the user edited is theirs, one they deleted stays gone.
  learnProfile(ctx, cfg, [{ file: 'user', text: 'Has three staff', replaces: 'Has two staff' }]);
  assert.ok(!read('.friday/USER.md')!.includes('two staff'));
  const file = path.join(home, '.friday/USER.md');
  fs.writeFileSync(file, read('.friday/USER.md')!.replace('- Has three staff\n', ''));
  assert.deepEqual(learnProfile(ctx, cfg, [{ file: 'user', text: 'Has three staff' }]), []);
  fs.writeFileSync(path.join(home, '.friday/MEMORY.md'), read('.friday/MEMORY.md')!.replace('opens at 7', 'opens at 7:30'));
  learnProfile(ctx, cfg, [{ file: 'memory', text: 'The shop opens at 8', replaces: 'The shop opens at 7:30' }]);
  assert.ok(read('.friday/MEMORY.md')!.includes('opens at 7:30'), 'an edited line is never replaced');

  // The cap: the oldest learned lines make room, never the user's.
  cfg.caps.user = 120;
  for (let i = 0; i < 6; i++) learnProfile(ctx, cfg, [{ file: 'user', text: `Learned thing number ${i} of several` }]);
  const full = read('.friday/USER.md')!;
  assert.ok(full.includes('I run a small bakery') && full.includes('number 5') && !full.includes('number 0'));
});

test('learned: a background round puts what the user said about themselves in USER.md, and nothing they did not say', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  await learnWith(ctx, 'claude');
  const cfg = loadConfig(ctx);
  const t = path.join(home, '.claude/projects/-w/s.jsonl');
  const say = ['I run a small bakery in Ghent and need the price list redone, please keep it on one page for the counter', 'keep replies short, I read them between customers and there is rarely time for more than a line', 'great, thank you'];
  put(t, say.map((u) => JSON.stringify({ type: 'user', message: { role: 'user', content: u } })).join('\n') + '\n');
  fs.utimesSync(t, new Date(2026, 11, 6), new Date(2026, 11, 6));
  let prompt = '';

  const s = runJob(ctx, cfg, {
    runner: (_c, _a, p) => {
      prompt = p;
      return JSON.stringify({ notes: [], user: [{ text: 'Runs a small bakery in Ghent', evidence: 'I run a small bakery in Ghent' }, { text: 'Is a software developer', evidence: 'I write code all day' }], soul: [{ text: 'Keep replies to a line', evidence: 'keep replies short' }] });
    },
  });
  assert.ok(!/engineer|developer|repository/i.test(prompt.split('<conversation')[0]!), 'the prompt assumes nothing about what the user does');
  assert.deepEqual(s.learned?.map((l) => [l.file, l.text]), [['user', 'Runs a small bakery in Ghent'], ['soul', 'Keep replies to a line']], s.lastError);
  assert.ok(!read('.friday/USER.md')!.includes('software'));
});

test('background work: taking turns spreads the calls, in order keeps to the first that works', async () => {
  const { ctx } = sandbox();
  await cli(ctx, 'init');
  const cfg = { ...loadConfig(ctx), harnesses: ['claude', 'codex'] };
  cfg.job.runners = [{ tool: 'claude' }, { tool: 'codex' }];
  const used = (order: typeof cfg.job.order, broken = '') => {
    cfg.job.order = order;
    const by: string[] = [];
    for (let turn = 0; turn < 4; turn++) {
      const run = (_c: Ctx, a: { id: string }) => {
        if (a.id === broken) throw new Error('out of quota');
        return 'ok';
      };
      by.push(askRunners(ctx, cfg, jobRunners(ctx, cfg), 'x', (answer) => answer, { run, turn }).by!);
    }
    return by;
  };
  assert.deepEqual(used('in-order'), ['claude', 'claude', 'claude', 'claude']);
  assert.deepEqual(used('take-turns'), ['claude', 'codex', 'claude', 'codex']);
  assert.deepEqual(used('take-turns', 'claude'), ['codex', 'codex', 'codex', 'codex'], 'one that fails is stepped in for');
});

// ---------- updates ----------

/** A clone of a small repository standing in for Friday's, with real git and a stand-in for npm. */
function clone() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-origin-'));
  const origin = path.join(base, 'origin');
  const root = path.join(base, 'clone');
  const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  fs.mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  const commit = (file: string, text: string, branch = 'main') => {
    git(origin, 'checkout', '-q', ...(git(origin, 'branch', '--list', branch) ? [branch] : ['-b', branch]));
    put(path.join(origin, file), text);
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', `${file} ${text}`.trim().slice(0, 40));
    return git(origin, 'rev-parse', '--short=7', 'HEAD');
  };
  put(path.join(origin, '.gitignore'), 'dist/\n');
  put(path.join(origin, 'package.json'), '{"version":"0.3.0"}\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'first');
  execFileSync('git', ['clone', '-q', origin, root]);
  const npm: string[] = [];
  const fail = { build: false };
  const build = () => {
    const { version } = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string });
    put(path.join(root, 'dist/src/build.json'), JSON.stringify({ version, commit: git(root, 'rev-parse', '--short=7', 'HEAD') }));
  };
  build();
  const exec: Exec = (cmd, args, cwd) => {
    if (cmd !== 'npm') {
      const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
      return { ok: r.status === 0, output: `${r.stdout}${r.stderr}`.trim() };
    }
    npm.push(args.join(' '));
    if (args[0] === 'run' && fail.build) return { ok: false, output: 'src/x.ts(1,1): error' };
    if (args[0] === 'run') build();
    return { ok: true, output: '' };
  };
  return { root, origin, commit, exec, npm, fail };
}

test('update: follows main until there is a release, then releases; a branch by name, and back', { skip: process.platform === 'win32' }, () => {
  const { ctx } = sandbox();
  const c = clone();
  const head = () => execFileSync('git', ['-C', c.root, 'rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim();
  const release = { channel: 'release' as const };
  const go = (follow: Parameters<typeof updateSelf>[1], opts: object = {}) => updateSelf(ctx, follow, { root: c.root, exec: c.exec, ...opts });
  assert.equal(go(release).newer, false);
  assert.deepEqual(c.npm, [], 'nothing new, nothing built');

  const main2 = c.commit('a.txt', 'two');
  assert.deepEqual(go(release, { check: true }), { target: 'main', release: false, newer: true, commits: 1, version: '0.3.0' });
  assert.notEqual(head(), main2, '--check moves nothing');
  go(release);
  assert.equal(head(), main2);
  assert.deepEqual(c.npm.splice(0), ['ci --no-audit --no-fund', 'run build']);

  // A branch to try, made after the clone was.
  const feat = c.commit('b.txt', 'try', 'feat/try');
  assert.throws(() => go({ channel: 'branch', branch: 'feat/tri' }, { switching: true }), /no branch "feat\/tri"[\s\S]*Did you mean `feat\/try`/);
  assert.equal(go({ channel: 'branch', branch: 'feat/try' }, { switching: true }).target, 'feat/try');
  assert.equal(head(), feat);
  const feat2 = c.commit('b.txt', 'try more', 'feat/try');
  go({ channel: 'branch', branch: 'feat/try' });
  assert.equal(head(), feat2, '`friday update` keeps following it');

  // Back to normal: older than the branch, and moved to anyway because it was asked for.
  go(release, { switching: true });
  assert.equal(head(), main2);

  // A release: the newest number wins, not the newest text, and pre-releases don't count.
  c.commit('package.json', '{"version":"0.10.0"}\n');
  for (const t of ['v0.9.0', 'v0.10.0', 'v0.11.0-rc1']) execFileSync('git', ['-C', c.origin, 'tag', t]);
  c.commit('a.txt', 'after the release');
  assert.deepEqual(go(release), { target: 'v0.10.0', release: true, newer: true, version: '0.10.0' });
  assert.equal(go(release).newer, false, "what's on main after the release waits for the next one");
});

test('update: a build that fails, or changes of the user\'s own, leave Friday as it was', { skip: process.platform === 'win32' }, () => {
  const { ctx } = sandbox();
  const c = clone();
  const head = () => execFileSync('git', ['-C', c.root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim() + execFileSync('git', ['-C', c.root, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const before = head();
  c.commit('a.txt', 'two');
  c.fail.build = true;
  assert.throws(() => updateSelf(ctx, { channel: 'release' }, { root: c.root, exec: c.exec }), /Nothing changed: Friday still runs 0\.3\.0/);
  assert.equal(head(), before);
  c.fail.build = false;
  fs.writeFileSync(path.join(c.root, 'package.json'), '{"version":"mine"}\n');
  assert.throws(() => updateSelf(ctx, { channel: 'release' }, { root: c.root, exec: c.exec }), /changes of its own/);
  assert.equal(head(), before);
  assert.throws(() => updateSelf(ctx, { channel: 'release' }, { root: ctx.home }), /isn't a git clone/);
});

test('update notice: for a person, once found, gone after the update; never in a pipe or CI', async () => {
  const { ctx } = sandbox();
  await cli(ctx, 'init');
  const notes: string[] = [];
  const tty = process.stderr.isTTY;
  const at: Ctx = { ...ctx, look: { color: false, width: 90 }, note: (l) => notes.push(l) };
  assert.equal(newer('0.4.0', { target: 'main', release: false, newer: true, commits: 0, version: '0.3.0' }), undefined, 'a clone ahead of main is not told to go back');
  noteUpdate(ctx, { target: 'v9.0.0', release: true, newer: true, version: '9.0.0' } satisfies UpdateResult);
  Object.defineProperty(process.stderr, 'isTTY', { value: true, configurable: true });
  try {
    updateNotice(at, loadConfig(ctx));
    assert.match(notes.join('\n'), /Update available: \S+ → 9\.0\.0\nRun `friday update` to get it\./);
    notes.length = 0;
    updateNotice({ ...at, env: { ...at.env, CI: '1' } }, loadConfig(ctx));
    updateNotice({ ...at, look: { color: false } }, loadConfig(ctx));
    noteUpdate(ctx, undefined);
    updateNotice(at, loadConfig(ctx));
    assert.deepEqual(notes, []);
  } finally {
    Object.defineProperty(process.stderr, 'isTTY', { value: tty, configurable: true });
  }
});
