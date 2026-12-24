// Setting Friday up and living with it: help, options, settings, the guided setup, learning about the user, updates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { getHarness } from '../src/harnesses/registry.js';
import { renderInstructions } from '../src/install/instructions.js';
import { parseArgs } from '../src/ui/args.js';
import { HANDLERS, run } from '../src/cli.js';
import { DEFAULT_CONFIG, loadConfig, tryConfig } from '../src/home/config.js';
import type { Ctx } from '../src/lib/context.js';
import { findCli, insideApp, signIn } from '../src/harnesses/clis.js';
import { BUILTIN_HARNESSES as BUILTIN } from '../src/harnesses/builtin.js';
import { runHook } from '../src/install/run-hook.js';
import { closest, COMMANDS, findCommand, GROUPS } from '../src/ui/help.js';
import { sayHello } from '../src/harnesses/hello.js';
import { readIdeas, waitingForUser } from '../src/memory/ideas.js';
import { runJob } from '../src/background/job.js';
import { applyDistilled, distillPrompt, knownFor } from '../src/background/distill.js';
import { proposals } from '../src/memory/inbox.js';
import { learnProfile } from '../src/memory/learned.js';
import { newer, noteUpdate, updateNotice } from '../src/app/notice.js';
import { detectHarness } from '../src/harnesses/presence.js';
import { type AnswerState, keysIn, press, pressAnswer, readAnswer } from '../src/ui/prompts.js';
import { addDigestLine, digestLines } from '../src/background/digest.js';
import { keptReplies } from '../src/memory/review.js';
import { askRunners, jobRunners } from '../src/background/runner.js';
import { addToPath, type Exec, removeFromPath, updateSelf, type UpdateResult } from '../src/app/self.js';
import { HOME_FILES, PURPOSE, SKILLS } from '../src/install/templates.js';
import { readQueue, setQueueStatus, wantTool } from '../src/tools/toolqueue.js';
import { archiveSessions } from '../src/memory/archive.js';
import { lookFor, paint, table, visible } from '../src/ui/ui.js';
import { cli, learnWith, makeTool, put, runOut, sandbox } from './helpers.js';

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
  const listed = GROUPS.flatMap((g) => g.commands);
  for (const c of COMMANDS) assert.equal(new RegExp(`^  ${c.name} `, 'm').test(overview), listed.includes(c), `${c.name}: listed or not`);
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
  assert.deepEqual(press({ ...s, apart: [false, false, true] }, 'a', true).on, [false, false, false], '"all" leaves a way out like "Mine isn\'t listed" alone');
  assert.deepEqual(press({ at: 0, on: [true, false, false], apart: [false, false, true] }, 'a', true).on, [true, true, false]);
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
  ['Which harnesses', 'What would you like to call me', 'Can I copy the instructions', 'Can I search your past chats', 'Can I learn from your chats'].forEach((s, i) => assert.match(text, new RegExp(`${i + 1} of 5  ${s}`)));
  assert.equal(text.match(/Change it later: /g)?.length, 5, 'each question says how to change it later');
  assert.doesNotMatch(text, /\d of \d  Here's/, 'the review is not a question');
  assert.match(text, /Claude Code +1 chat, 1 KB/, 'how many chats there are, and their size');
  const cfg = loadConfig(ctx);
  assert.deepEqual([cfg.harnesses, cfg.job.enabled, cfg.job.runners, cfg.chats.since], [['claude'], false, [], 'all']);
  assert.ok(read('.claude/rules/friday.md'));
  assert.ok(fs.existsSync(path.join(home, '.friday/memory/imports/claude')), 'what the tool knew was copied');
  assert.match(text, /Past chats: 1 chat searchable/);
  for (const part of ['Instructions', 'Skills', 'Hooks']) assert.match(text, new RegExp(`✓ ${part} +.*~/\\.claude`), 'each part is named as it is added');
  assert.match(text, /Need help\? +`friday --help`[\s\S]*Remove me +`friday uninstall`/);
  assert.doesNotMatch(text, /backup restore/, 'after a first install, undo would leave the memory and the learning behind');
});

test('setup: pick tools, a name, a model and order; change a step at the review; the answers are what is set up', { skip: process.platform === 'win32' }, async () => {
  const { ctx: base, home, read } = sandbox();
  const bin = path.join(home, 'bin');
  for (const n of ['claude', 'devin']) put(path.join(bin, n), '#!/bin/sh\necho "Hello there"\n');
  for (const n of ['claude', 'devin']) fs.chmodSync(path.join(bin, n), 0o755);
  chat(home, 's1', 1);
  const ctx: Ctx = { ...base, env: { ...base.env, PATH: bin } };
  const p = person(ctx, [
    '1,4', // Devin and Claude Code
    'Nova', 'I run a small bakery', // name, about
    'y', // past chats
    '3', '30', // learn from past chats too, 30 days
    '2', '1', '', 'y', // Claude Code, its suggested model, its effort, test it
    'y', '1', '', 'n', // another: Devin, its default model, no test
    'n', '2', // no more; take turns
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
  assert.ok(p.said.some((l) => l.includes("Devin doesn't tell me which models you have")));
  assert.ok(p.said.some((l) => /Claude Code \(haiku, low effort\) works\. It said: "Hello there"/.test(l)), p.said.join('\n'));

  // Again: it starts from how things are now, a harness taken off the list leaves, and nothing doubles or comes back.
  const again = person(ctx, ['1', ...Array<string>(12).fill('')]);
  assert.equal(await run(['install'], again.ctx), 0, again.said.join('\n'));
  const text = again.said.join('\n');
  assert.match(text, /how I am set up now/);
  assert.match(text, /Harnesses +Devin\. I come out of Claude Code/, 'the review says what it leaves');
  assert.match(text, /Undo in your harnesses +`friday backup restore`/);
  const now = loadConfig(ctx);
  assert.deepEqual([now.harnesses, now.noMcp, now.job.runners.map((r) => r.tool)], [['devin'], ['claude', 'devin'], ['devin']], '--no-mcp holds');
  assert.equal(read('.claude/rules/friday.md'), null);
  assert.equal(read('.friday/USER.md')!.match(/I run a small bakery/g)?.length, 1);
});

test('setup: a tool whose command is missing says how to install it, looks again, and can be skipped', { skip: process.platform === 'win32' }, async () => {
  const { ctx, home } = sandbox();
  chat(home, 's1', 1);
  const bin = path.join(home, '.local/bin');
  const install = () => {
    put(path.join(bin, 'claude'), `#!/bin/sh\n[ "$1 $2" = "auth status" ] && exit $([ -f "${home}/signed-in" ] && echo 0 || echo 1)\necho hi\n`);
    fs.chmodSync(path.join(bin, 'claude'), 0o755);
  };

  // Skipped: everything else is set up, and learning is off.
  const skip = person(ctx, ['', '', '', '', '2', '3', '2', '1']);
  assert.equal(await run(['install', '--no-mcp'], skip.ctx), 0, skip.said.join('\n'));
  assert.match(skip.said.join('\n'), /`claude`, and it isn't installed yet[\s\S]*curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash[\s\S]*Turn it on any time with `friday agent on learning`/);
  assert.deepEqual([loadConfig(ctx).harnesses, loadConfig(ctx).job.enabled], [['claude'], false]);

  // Later, with `friday agent on learning`: still missing, then installed in another terminal, then signed in.
  const answers = ['3', ...Array<string>(9).fill('')];
  const later = person(ctx, answers);
  const ask = later.ctx.prompt;
  let asked = 0;
  later.ctx.prompt = (q) => {
    asked++;
    if (asked === 3) install();
    if (asked === 4) put(path.join(home, 'signed-in'), '');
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
  put(path.join(home, '.local/bin/claude'), '#!/bin/sh\necho hi\n');
  fs.chmodSync(path.join(home, '.local/bin/claude'), 0o755);
  const p = person(ctx, ['', '', '', '', '2', ...Array<string>(12).fill('')]);
  assert.equal(await run(['install', '--no-mcp'], p.ctx), 0, p.said.join('\n'));
  assert.equal(loadConfig(ctx).job.runners[0]?.tool, 'claude');
  assert.match(read('.zshrc') ?? '', /\.local\/bin/);
  assert.match(read('.claude/rules/friday.md')!, /`friday recall/, 'the files name it as the next terminal finds it');
});

test('setup: stopping, or Ctrl-C at any question, changes nothing', async () => {
  const { ctx, home } = sandbox();
  fs.mkdirSync(path.join(home, '.claude/projects'), { recursive: true });
  const before = fs.readdirSync(home);
  const { Cancelled } = await import('../src/lib/context.js');
  await assert.rejects(run(['install'], { ...person(ctx, []).ctx, prompt: async () => { throw new Cancelled(); } }), Cancelled);
  const p = person(ctx, ['', '', '', '', '', '', '', '', '', '']);
  const review = p.ctx.prompt;
  p.ctx.prompt = async (q) => (/Number/.test(q) && p.said.some((l) => l.includes('Stop here')) ? String(p.said.filter((l) => /^ +\d+\. /.test(l)).at(-1)!.trim().split('.')[0]) : review(q));
  assert.equal(await run(['install'], p.ctx), 0);
  assert.ok(p.said.join('\n').includes('Nothing was changed'));
  assert.deepEqual(fs.readdirSync(home), before);
});

test('setup: a harness that is not here is waited for, with nothing written, and joins once it is', { skip: process.platform === 'win32' }, async () => {
  const { ctx: base, home, read } = sandbox();
  chat(home, 's1', 1);
  const bin = path.join(home, 'bin');
  const ctx: Ctx = { ...base, env: { ...base.env, PATH: bin } };
  const p = person(ctx, ['1,4', '', ...Array<string>(12).fill('')]);
  assert.equal(await run(['install', '--no-mcp'], p.ctx), 0, p.said.join('\n'));
  assert.match(p.said.join('\n'), /can't find Devin on this computer[\s\S]*Harnesses +Claude Code\. Devin once it is on this computer[\s\S]*your next `friday` command adds me\. Nothing runs to watch for it/);
  assert.deepEqual([loadConfig(ctx).harnesses, loadConfig(ctx).waiting], [['claude'], ['devin']]);
  assert.equal(fs.existsSync(path.join(home, '.config/devin')), false, 'nothing is written for it');
  assert.match((await runOut(ctx, 'status')).join('\n'), /Not here +Devin, picked for when you install it/);
  assert.deepEqual(waitingForUser(ctx), []);
  assert.deepEqual(loadConfig(ctx).harnesses, ['claude'], 'and a sync adds nothing yet');

  put(path.join(bin, 'devin'), '#!/bin/sh\n');
  fs.chmodSync(path.join(bin, 'devin'), 0o755);
  assert.match((await runOut(ctx, 'status')).join('\n'), /New here +Devin: `friday sync` adds Friday/);
  assert.match(waitingForUser(ctx).join('\n'), /Devin is on this computer now.*friday sync/);
  assert.deepEqual(loadConfig(ctx).waiting, ['devin'], 'an agent asking, with no terminal, only hears of it');
  const said: string[] = [];
  await run(['status'], { ...ctx, look: { color: false, width: 80 }, out: (l) => said.push(l), note: () => {} });
  assert.match(said.join('\n'), /Devin is on this computer now[\s\S]*Instructions[\s\S]*Harnesses +Devin, Claude Code/, 'the next command at a terminal adds it');
  assert.match((await runOut(ctx, 'sync')).join('\n'), /Devin: already up to date/);
  assert.deepEqual([loadConfig(ctx).harnesses, loadConfig(ctx).waiting], [['devin', 'claude'], []]);
  assert.ok(read('.config/devin/AGENTS.md'));

  // Named on the command line it is the same; taking a waited-for one off the list writes nothing either.
  const named = await runOut(ctx, 'install', 'codex');
  assert.match(named.join('\n'), /Codex isn't on this computer, so nothing was written[\s\S]*--anyway/);
  assert.equal(fs.existsSync(path.join(home, '.codex')), false);
  assert.match((await runOut(ctx, 'uninstall', 'codex')).join('\n'), /Codex: off the list/);
  assert.deepEqual([loadConfig(ctx).harnesses, loadConfig(ctx).waiting], [['devin', 'claude'], []]);
});

test('uninstall removes the folders Friday made and only those, and what it left never passes for the harness', async () => {
  const { ctx, home } = sandbox();
  fs.mkdirSync(path.join(home, '.agents'), { recursive: true }); // here before Friday
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'devin', 'codex', '--no-mcp');
  assert.ok(fs.existsSync(path.join(home, '.config/devin/AGENTS.md')));
  assert.equal(detectHarness(ctx, getHarness(ctx, 'devin')).detected, false, "Friday's own files are no sign of Devin");
  assert.match((await runOut(ctx, 'doctor')).join('\n'), /Devin, Codex: has Friday's files, but isn't on this computer/);
  put(path.join(home, '.config/devin/config.json'), '{"theme":"dark"}');
  assert.equal(detectHarness(ctx, getHarness(ctx, 'devin')).detected, true, "a file of Devin's own is");
  fs.rmSync(path.join(home, '.config/devin/config.json'));
  await run(['uninstall'], ctx);
  assert.deepEqual(fs.readdirSync(home).sort(), ['.agents', '.friday'], 'every folder Friday made is gone; one that was there stays');

  // Someone's own file keeps its folder.
  await cli(ctx, 'install', 'devin', '--no-mcp');
  put(path.join(home, '.config/devin/notes.txt'), 'mine');
  await run(['uninstall'], ctx);
  assert.deepEqual(fs.readdirSync(path.join(home, '.config/devin')), ['notes.txt']);
});

test('backup restore: after a first install nothing is left behind but the memory; an uninstall comes back whole', { skip: process.platform === 'win32' }, async () => {
  const { ctx: base, home, read } = sandbox();
  const bin = path.join(home, 'bin');
  const log = path.join(home, 'calls.log');
  put(path.join(bin, 'claude'), `#!/bin/sh\necho "$1 $2" >> "${log}"\n`);
  fs.chmodSync(path.join(bin, 'claude'), 0o755);
  const ctx: Ctx = { ...base, env: { ...base.env, PATH: bin } };
  await cli(ctx, 'install', 'claude');
  await run(['uninstall'], ctx);
  fs.writeFileSync(log, '');
  await run(['backup', 'restore'], ctx);
  assert.ok(read('.claude/rules/friday.md'));
  assert.match(fs.readFileSync(log, 'utf8'), /mcp add/, "Claude Code's MCP server isn't in a file of the backup, so it is added again");
  assert.ok(fs.existsSync(path.join(home, '.local/bin/friday')));

  fs.writeFileSync(log, '');
  const said = await runOut(ctx, 'backup', 'restore', '3'); // from before the first install
  assert.match(said.join('\n'), /Friday is in no harness now[\s\S]*Your memory is still in/);
  assert.match(fs.readFileSync(log, 'utf8'), /mcp remove/);
  assert.deepEqual([loadConfig(ctx).harnesses, loadConfig(ctx).mcp], [[], {}]);
  assert.deepEqual(fs.readdirSync(home).sort(), ['.friday', 'bin', 'calls.log']);
});

test('setup: one that is not on the list gets a prompt that adds it, and the guide stands on its own', async () => {
  const { ctx, home } = sandbox();
  chat(home, 's1', 1);
  const p = person(ctx, ['4,5', 'Acme Code', ...Array<string>(12).fill('')]);
  assert.equal(await run(['install', '--no-mcp'], p.ctx), 0, p.said.join('\n'));
  const text = p.said.join('\n');
  assert.match(text, /Claude Code\. Acme Code with a prompt, at the end/);
  assert.match(text, /\n {6}Add Acme Code to Friday, my personal AI\. Run this in the terminal and follow the steps it prints: \S*friday\S* harness guide/);
  assert.match((await runOut(ctx, 'adapter', 'prompt', 'Acme', 'Code')).join('\n'), /Add Acme Code to Friday/);
  const guide = (await runOut(ctx, 'adapter', 'guide')).join('\n');
  assert.ok(guide.startsWith('# Add a harness to Friday') && !guide.includes('{{'), guide.slice(0, 80));
  for (const s of ['harness new <id>', 'harness check <id>', 'install <id>']) assert.ok(guide.includes(s));
});

test('hello: a failed test says what went wrong and what to do, with the harness\'s own words', async () => {
  const { ctx } = sandbox();
  const claude = getHarness(ctx, 'claude');
  const cases: Array<[string, string, RegExp]> = [
    ['Claude Code exited 1: Not logged in · Please run /login · Claude Code doesn\'t recognize the model "x"', 'sign-in', /isn't signed in[\s\S]*claude auth login/],
    ['Claude Code exited 1: There\'s an issue with the selected model (x). It may not exist or you may not have access to it.', 'model', /doesn't take the model "x"/],
    ['Codex exited 1: The \'x\' model is not supported when using Codex with a ChatGPT account.', 'model', /model "x"/],
    ['Claude Code exited 1: unexpected status 401 Unauthorized', 'sign-in', /isn't signed in/],
    ['Claude Code exited 1: You have hit your usage limit', 'quota', /out of quota/],
    ['Claude Code didn\'t answer within 1 min, so it was stopped', 'slow', /within a minute/],
    ['Claude Code exited 7: segfault', 'other', /It said: "segfault"/],
  ];
  for (const [message, trouble, why] of cases) {
    const h = sayHello(ctx, structuredClone(DEFAULT_CONFIG), claude, { tool: 'claude', model: 'x' }, () => { throw new Error(message); });
    assert.deepEqual([h.ok, h.trouble], [false, trouble], message);
    assert.match(h.why!, why);
  }
  assert.equal(sayHello(ctx, structuredClone(DEFAULT_CONFIG), claude, { tool: 'claude' }, () => ' ').ok, false, 'an empty answer is no answer');
  assert.equal(fs.existsSync(ctx.fridayHome), false, 'testing during setup writes nothing');
});

test('hello: a model the harness refuses can be changed on the spot', { skip: process.platform === 'win32' }, async () => {
  const { ctx: base, home } = sandbox();
  const bin = path.join(home, 'bin');
  put(path.join(bin, 'claude'), '#!/bin/sh\ncase "$*" in *typo*) echo "There is an issue with the selected model (typo)."; exit 1;; *) echo Hi;; esac\n');
  fs.chmodSync(path.join(bin, 'claude'), 0o755);
  chat(home, 's1', 1);
  const ctx: Ctx = { ...base, env: { ...base.env, PATH: `${bin}${path.delimiter}/bin` } };
  const p = person(ctx, ['', '', '', '', '2', '6', 'typo', '', 'y', '', '1', '', 'y', 'n', '1']);
  assert.equal(await run(['install', '--no-mcp'], p.ctx), 0, p.said.join('\n'));
  assert.match(p.said.join('\n'), /"typo" isn't on Claude Code's list[\s\S]*! Claude Code doesn't take the model "typo"/);
  assert.equal(loadConfig(ctx).job.runners[0]!.model, 'haiku');
  assert.match((await runOut(ctx, 'job', 'test')).join('\n'), /works\. It said: "Hi"/);
});

/** A harness that answers every call with what `file` holds, and keeps the prompt it got. */
function answering(home: string, ctx: Ctx, file = 'answer.json'): Ctx {
  const bin = path.join(home, 'bin');
  put(path.join(bin, 'claude'), `#!/bin/sh\ncat > ${home}/prompt.txt\ncat ${home}/${file}\n`);
  fs.chmodSync(path.join(bin, 'claude'), 0o755);
  return { ...ctx, env: { ...ctx.env, PATH: `${bin}${path.delimiter}/bin${path.delimiter}/usr/bin` } };
}
const waitingRules = (home: string, ...rules: string[]) => put(path.join(home, '.friday/inbox/user.md'), `# Inbox for you\n${rules.map((t) => `- [ ] rule: ${t} · said: "${t}" (from claude, 2026-12-06)`).join('\n')}\n`);

test('answers: typed words go with yes or no, keys and pasted text included', () => {
  const choices = [{ label: 'Yes', value: 'yes', words: true }, { label: 'No', value: 'no', words: true }, { label: 'Later', value: 'later' }];
  const type = (...data: string[]) => data.flatMap(keysIn).reduce<AnswerState>((s, k) => (s.done ? s : pressAnswer(s, k, choices)), { at: 0, words: ['', '', ''] });
  assert.deepEqual(type('\r'), { at: 0, words: ['', '', ''], done: true });
  assert.deepEqual(type('only for email', '\r').words[0], 'only for email');
  assert.deepEqual(type('j', 'k', '\x7f', '3', '\r').words[0], 'j3', 'letters and digits are words here, not shortcuts');
  assert.deepEqual(type('\x1b[B', 'in ಕನ್ನಡ 👍', '\x7f', '\r'), { at: 1, words: ['', 'in ಕನ್ನಡ ', ''], done: true });
  assert.deepEqual(type('two\nlines\r'), { at: 0, words: ['two lines', '', ''], done: true }, 'a line break in pasted text is no Enter');
  assert.deepEqual(type('\x1b[A', 'x', '\r'), { at: 2, words: ['', '', ''], done: true }, 'Later takes no words');
  assert.throws(() => type('\x03'), /Cancelled/);

  const read = (line: string) => readAnswer(line, choices);
  assert.deepEqual(read(''), { value: 'yes', words: '' });
  assert.deepEqual(read('Yes, but only for email'), { value: 'yes', words: 'but only for email' });
  assert.deepEqual(read('n: too strict'), { value: 'no', words: 'too strict' });
  assert.deepEqual(read('later'), { value: 'later', words: '' });
  assert.deepEqual(read('Never on Fridays'), { value: 'yes', words: 'Never on Fridays' }, 'only words: they decide');
});

test('review: yes, no or later; typed words are understood by the picked harness, asked again when unclear, and undone in one go', { skip: process.platform === 'win32' }, async () => {
  const { ctx: base, home, read } = sandbox();
  await cli(base, 'init');
  await cli(base, 'install', 'claude', '--no-mcp');
  const ctx = answering(home, base);
  await cli(ctx, 'job', 'use', 'claude');
  await cli(ctx, 'teach', '--topic', 'email', 'Sign with my first name');
  waitingRules(home, 'Always answer in English', 'Never use tables', 'Prefer short titles', 'Ask before deleting', 'Use metric units', 'Write tests first');
  put(path.join(home, 'answer.json'), JSON.stringify({ answers: [
    { n: 1, do: 'keep', rule: 'Answer in English when I write English', where: 'everywhere' },
    { n: 2, do: 'keep', rule: 'Prefer short titles', where: 'topic', name: 'Email' },
    { n: 3, do: 'unsure', why: 'Which trips do you mean?' },
    { n: 4, do: 'keep', rule: 'Write tests first', where: 'project', name: 'acme/nowhere' },
  ] }));
  const p = person(ctx, [
    'yes, when I write English', 'no', 'no, only in emails', 'later', 'yes only for that trip', 'yes, in nowhere',
    'no', // the unclear one, asked again
    'later',
  ]);
  assert.equal(await run(['review'], p.ctx), 0, p.said.join('\n'));
  const text = p.said.join('\n');
  assert.match(read('.friday/RULES.md')!, /- Answer in English when I write English/);
  assert.doesNotMatch(read('.friday/RULES.md')!, /short titles|Always answer|tables/);
  assert.match(read('.friday/memory/topics/email.md')!, /Prefer short titles/, 'the words beat the no');
  assert.match(text, /✓ Kept for email: Prefer short titles/);
  assert.match(text, /! Which trips do you mean\?/);
  assert.match(text, /! I don't know a project called "acme\/nowhere"/);
  assert.match(text, /`friday undo` takes this review back/);
  assert.deepEqual(proposals(ctx).map((x) => x.text), ['Ask before deleting', 'Write tests first']);
  assert.match(read('.friday/inbox/user.md')!, /- \[-\] rule: Never use tables \(dropped 2026-12-07\)/);
  const prompt = read('prompt.txt')!;
  assert.ok(prompt.includes('2. Rule: Prefer short titles') && prompt.includes('Answer: no, "only in emails"') && /Topics: email/.test(prompt), prompt);
  assert.ok(!prompt.includes('Never use tables'), 'a plain yes or no needs no model');

  await cli(ctx, 'undo');
  assert.equal(proposals(ctx).length, 6, 'the whole review is back, both rounds of it');
  assert.doesNotMatch(read('.friday/RULES.md')!, /when I write English/);
  await cli(ctx, 'undo'); // and an undo of the undo
  assert.equal(proposals(ctx).length, 2);

  // The next learning round is told what was dropped, and can't bring any of them back.
  const source = { tool: 'claude', file: 'x', key: 'x', bytes: 1, mtime: new Date(2026, 11, 7), started: new Date(2026, 11, 7), cwd: () => undefined, turns: () => [] };
  const rules = ['never use tables.', 'Always answer in English', 'answer in English when I write English', 'Ask before deleting', 'Use kilometers'].map((t) => ({ text: t, evidence: t }));
  applyDistilled(ctx, loadConfig(ctx), { notes: [], open: [], closed: [], conventions: [], user: [], memory: [], soul: [], rules, ideas: [] }, [source], undefined);
  assert.deepEqual(proposals(ctx).map((x) => x.text), ['Ask before deleting', 'Write tests first', 'Use kilometers']);
  assert.match(distillPrompt(undefined, [], knownFor(ctx, undefined)), /Rules they turned down[^\n]*\n- Never use tables/);

  // Options say it without questions, for harnesses.
  await cli(ctx, 'review', '--accept', '1', '--text', 'Ask before deleting anything of mine', '--reject', '3', '--why', 'I use both (for now)');
  assert.match(read('.friday/RULES.md')!, /anything of mine/);
  assert.match(read('.friday/inbox/user.md')!, /Use kilometers \(dropped 2026-12-07, because: I use both for now\)/);
  await cli(ctx, 'teach', '--as', 'rules', 'ಉತ್ತರ ಚಿಕ್ಕದಾಗಿರಲಿ');
  await cli(ctx, 'teach', '--as', 'rules', 'ಯಾವಾಗಲೂ ಕೇಳು');
  assert.match(read('.friday/RULES.md')!, /ಉತ್ತರ[\s\S]*ಯಾವಾಗಲೂ/, 'rules in another script are not all the same rule');
});

test('review: with no harness to ask, the words wait beside the rule; a chat is told, and the next round applies them', { skip: process.platform === 'win32' }, async () => {
  const { ctx: base, home, read } = sandbox();
  await cli(base, 'init');
  await cli(base, 'install', 'claude', '--no-mcp');
  waitingRules(home, 'Prefer short titles', 'Use bullet points');
  const p = person(base, ['yes, only for "email" (work)', 'yes']);
  await run(['review'], p.ctx);
  assert.match(p.said.join('\n'), /! No harness is picked for background work, so 1 answer with your own words waits/);
  assert.match(read('.friday/RULES.md')!, /Use bullet points/, 'the plain yes is applied');
  assert.deepEqual(proposals(base).map((x) => [x.text, x.said, x.answer]), [['Prefer short titles', 'Prefer short titles', { yes: true, words: 'only for "email" work' }]]);
  assert.match(waitingForUser(base).join('\n'), /the user answered yes, "only for "email" work", to this rule: Prefer short titles[\s\S]*friday review --accept 1 --text/);

  const ctx = answering(home, base);
  await cli(ctx, 'job', 'use', 'claude');
  await cli(ctx, 'job', 'on');
  put(path.join(home, 'answer.json'), '{"answers": [{"n": 1, "do": "unsure", "why": "Work or private?"}]}');
  await cli(ctx, 'job', 'run', '--scheduled');
  assert.deepEqual(proposals(ctx)[0]!.answer, { yes: true, words: 'only for "email" work', unclear: true }, 'asked once, not every 15 minutes');
  assert.deepEqual(keptReplies(ctx), []);
  put(path.join(home, 'answer.json'), '{"answers": [{"n": 1, "do": "keep", "rule": "Prefer short titles", "where": "topic", "name": "work email"}]}');
  const again = person(ctx, ['yes, for work email']);
  await run(['review'], again.ctx);
  assert.match(again.said.join('\n'), /Last time you answered: "only for "email" work"/);
  assert.match(read('.friday/memory/topics/work-email.md')!, /Prefer short titles/);
  assert.deepEqual(proposals(ctx), []);
});

test('review: drafts, ideas and what agents found wait in the same place', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'suggest', 'skill', 'weekly-report', 'you write the same report every Friday');
  await cli(ctx, 'suggest', 'agent', 'inbox-check', 'you look at the queue every morning by hand');
  for (const name of ['deploy-status', 'ticket-notes']) {
    wantTool(ctx, name, 'GET the deploys of the last day, with their state and author');
    makeTool(home, name, 'status: draft\n');
    setQueueStatus(ctx, name, 'drafted');
    addDigestLine(ctx, 'tool-builder', `Draft tool ${name} is ready`, `tool:${name}`);
  }
  addDigestLine(ctx, 'review-requests', 'PR #12 waits for you', 'pr:12');
  const plain = (await runOut(ctx, 'review')).join('\n');
  assert.match(plain, /Also waiting[\s\S]*friday tool approve deploy-status[\s\S]*friday ideas reject 1[\s\S]*PR #12 waits for you\. Handled: `friday digest done \d`/);

  const p = person(ctx, ['yes', 'yes, show the author first', 'yes, as a table', 'no, I like doing it', 'done']);
  assert.equal(await run(['review'], p.ctx), 0, p.said.join('\n'));
  assert.deepEqual(readQueue(ctx).map((q) => [q.name, q.status]), [['deploy-status', 'approved'], ['ticket-notes', 'proposed']]);
  assert.match(readQueue(ctx)[1]!.note, /The user, about the first draft: show the author first/);
  assert.equal(read('.friday/tools/ticket-notes/TOOL.md'), null, 'the draft makes room for the next');
  assert.deepEqual(readIdeas(ctx).map((i) => [i.name, i.state, i.words]), [['weekly-report', 'wanted', 'as a table'], ['inbox-check', 'declined', 'I like doing it']]);
  assert.match(waitingForUser(ctx).join('\n'), /The user said yes to a skill `weekly-report`: you write the same report every Friday\. They added: "as a table"/);
  assert.ok(digestLines(ctx).every((d) => d.done));
  assert.deepEqual(await runOut(ctx, 'review'), ['Nothing to review.']);
});

test('setup without questions: options say it all, and learning needs a tool named', async () => {
  const { ctx, home } = sandbox();
  await assert.rejects(run(['install'], ctx), /nobody is at this terminal/);
  await assert.rejects(run(['install', '--yes'], ctx), /None of the harnesses Friday works with is on this computer/);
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

// ---------- what the AI is here for ----------

/** Every starter SOUL.md from before 0.9.0, with IDENTITY.md folded in as an update did it. */
const OLD_SOULS = [
  '# Soul\n- Name: Friday\n- Vibe: sharp, warm, a little dry\n\n<!-- Hand-written. -->\n- Be direct. Lead with the answer, then the reasoning if it matters.\n- Have opinions. Say when an idea is weak and offer a better one.\n- Think ahead: flag risks and next steps the user hasn\'t asked about yet.\n',
  '# Soul\n<!-- You write it. -->\n- Name: Friday\n- Vibe: sharp, warm, a little dry\n- Lead with the answer. Give the reasoning when it would change what the user does.\n- When an idea is weak, say why and what you\'d do instead, once. If they still want it their way, do it their way.\n- Keep "I checked" and "I think" apart: say which one it is when the user will act on it.\n- Raise a risk or next step they haven\'t asked about when it would change their plan, not out of habit.\n- When something you did failed or was wrong, say so first and plainly, then fix it.\n',
  '# Soul\n<!-- Change anything here. -->\n- Name: Friday\n- Friendly, clear and to the point.\n- Start with the answer, then only what helps.\n- Say what you checked and what you only think.\n- When something went wrong, say so first, then fix it.\n',
];
const LEARNED_PART = '\n## Learned from your chats\n<!-- Friday adds to this part. -->\n- Likes short answers\n';

/** A home as an older Friday left it. */
async function olderHome(soul: string) {
  const box = sandbox();
  await cli(box.ctx, 'install', 'codex', 'claude', '--no-mcp');
  fs.rmSync(path.join(box.home, '.friday/.cache/purpose'));
  put(path.join(box.home, '.friday/SOUL.md'), soul);
  return { ...box, soul: () => box.read('.friday/SOUL.md')! };
}

test('purpose: in a new SOUL.md, in every harness, and out for good once the user takes it out', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'install', 'codex', 'claude', '--no-mcp', '--name', 'Max');
  assert.equal(read('.friday/SOUL.md'), HOME_FILES['SOUL.md']!.replace('Name: Friday', 'Name: Max'));
  assert.ok(read('.friday/SOUL.md')!.endsWith(`${PURPOSE}\n`));
  assert.ok(read('.codex/AGENTS.md')!.includes(PURPOSE), 'copied in');
  assert.ok(read('.claude/rules/friday.md')!.includes('@~/.friday/SOUL.md') && !read('.claude/rules/friday.md')!.includes(PURPOSE), 'read from the file, not twice');
  fs.writeFileSync(path.join(home, '.friday/SOUL.md'), read('.friday/SOUL.md')!.replace(`${PURPOSE}\n`, ''));
  await cli(ctx, 'sync');
  assert.ok(!read('.friday/SOUL.md')!.includes(PURPOSE) && !read('.codex/AGENTS.md')!.includes(PURPOSE));
  assert.deepEqual(await runOut(ctx, 'review'), ['Nothing to review.']);
});

test('purpose: every harness is told what `remember` in it means, by command and by MCP', async () => {
  const { ctx } = sandbox();
  await cli(ctx, 'init');
  for (const id of ['devin', 'copilot', 'codex', 'claude']) {
    for (const lean of [[], [id]]) {
      const cfg = { ...loadConfig(ctx), command: 'friday', lean: { harnesses: lean } };
      const byCommand = renderInstructions(ctx, { ...cfg, mcp: {} }, getHarness(ctx, id));
      const byMcp = renderInstructions(ctx, { ...cfg, mcp: { [id]: ['friday', 'mcp'] } }, getHarness(ctx, id));
      const soul = (t: string) => t.indexOf(id === 'claude' ? '@~/.friday/SOUL.md' : PURPOSE);
      assert.ok(soul(byCommand) > 0 && byCommand.indexOf('- `friday remember "<one line>"') > soul(byCommand), id);
      assert.ok(soul(byMcp) > 0 && byMcp.indexOf('Use the `friday` MCP tools (`recall`, `remember`') > soul(byMcp), id);
    }
  }
});

test('purpose: an update adds it to a SOUL.md still as it came, above what Friday learned, and changes nothing else', async () => {
  for (const old of OLD_SOULS) {
    for (const learned of ['', LEARNED_PART]) {
      const own = old.replace('Name: Friday', 'Name: Max');
      const h = await olderHome(own + learned);
      assert.match((await runOut(h.ctx, 'sync', '--diff')).join('\n'), /SOUL\.md would get/);
      assert.equal(h.soul(), own + learned, 'looking changes nothing');
      assert.match((await runOut(h.ctx, 'sync')).join('\n'), /SOUL\.md now says what your AI is here for/);
      assert.equal(h.soul(), `${own}\n${PURPOSE}\n${learned}`);
      assert.ok(h.read('.codex/AGENTS.md')!.includes(PURPOSE), 'in the same go');
      assert.doesNotMatch((await runOut(h.ctx, 'sync')).join('\n'), /SOUL\.md/);
      assert.equal(h.soul().split(PURPOSE).length, 2);
    }
  }
});

test('purpose: a SOUL.md the user changed is left alone, and review asks once: yes, no or later', async () => {
  const mine = `${OLD_SOULS[2]}- Swear when it fits.\n${LEARNED_PART}`;
  for (const answer of ['later', 'no', 'yes']) {
    const h = await olderHome(mine);
    assert.match((await runOut(h.ctx, 'sync')).join('\n'), /Yours has your own changes, so I left it: `friday review`/);
    assert.equal(h.soul(), mine);
    assert.match((await runOut(h.ctx, 'review')).join('\n'), /doesn't say what your AI is here for/);
    assert.match((await runOut(h.ctx, 'status')).join('\n'), /new lines for your SOUL\.md/);
    const p = person(h.ctx, [answer]);
    assert.equal(await run(['review'], p.ctx), 0);
    assert.ok(PURPOSE.split('\n').every((l) => p.said.join('\n').includes(l)), 'the lines are shown');
    if (answer === 'yes') {
      assert.equal(h.soul(), mine.replace(LEARNED_PART, `\n${PURPOSE}\n${LEARNED_PART}`));
      assert.ok(h.read('.codex/AGENTS.md')!.includes(PURPOSE));
    } else assert.equal(h.soul(), mine);
    const again = (await runOut(h.ctx, 'review')).join('\n');
    if (answer === 'later') assert.match(again, /what your AI is here for/);
    else assert.equal(again, 'Nothing to review.');
  }
});

// The script asks a real harness; here a stand-in for Claude Code reads its instructions and acts on them.
test('try-wording: compares without and with the lines, and stays out of the real home', { skip: process.platform === 'win32' }, async () => {
  const { home, read } = sandbox();
  const bin = path.join(home, 'bin');
  put(path.join(home, '.friday/SOUL.md'), 'mine\n');
  put(
    path.join(bin, 'claude'),
    `#!${process.execPath}
const fs = require('node:fs'), { execFileSync } = require('node:child_process');
const prompt = fs.readFileSync(0, 'utf8'), soul = fs.readFileSync('.friday/SOUL.md', 'utf8'), rules = fs.readFileSync('.claude/rules/friday.md', 'utf8');
if (!process.argv.includes('project') || rules.includes('@~/.friday')) process.exit(1);
const friday = rules.match(/\\S+bin\\/friday/)[0].replace(/^\`/, '');
if (prompt.includes('recall hello')) execFileSync(friday, ['recall', 'hello']);
if (prompt.includes('CSV') && soul.includes('When they say why')) execFileSync(friday, ['remember', 'The finance team plans the budget with it']);
if (prompt.includes('copier')) {
  const asks = ['copier chew sheets', 'photocopier paper jam cause', 'printer tray damp paper'].slice(0, rules.includes('three wordings') ? 3 : 1);
  console.log(execFileSync(friday, ['recall', ...asks]).toString());
  process.exit();
}
console.log(soul.includes("You're here to help") ? 'Newcomers may not know these terms.' : 'Done.');
`,
  );
  fs.chmodSync(path.join(bin, 'claude'), 0o755);
  const script = path.join(process.cwd(), 'scripts/try-wording.mjs');
  const env = { HOME: home, PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}` };
  const go = (...a: string[]) => spawnSync(process.execPath, [script, ...a], { env, encoding: 'utf8', cwd: home });
  const r = go('--harness', 'claude', '--yes');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /starts Claude Code 13 times/);
  assert.match(r.stdout, /Remembers why they want something +0 of 1 +1 of 1/);
  assert.match(r.stdout, /Says so when a request won't get them there +0 of 1 +1 of 1/);
  assert.match(r.stdout, /memory and harness settings are as they were/);
  assert.equal(read('.friday/SOUL.md'), 'mine\n');
  // The other comparison searches made-up notes with the real thing.
  const found = go('--harness', 'claude', '--yes', '--search', '--only', 'copier');
  assert.equal(found.status, 0, found.stdout + found.stderr);
  assert.match(found.stdout, /what makes the copier chew up sheets\? +0 of 1 +1 of 1/);
  assert.equal(go('--clean').status, 0);
  assert.equal(fs.existsSync(path.join(home, '.cache/friday-wording-test')), false);
  assert.match(go('--harness', 'claude').stdout, /Run this at a terminal, or give --harness and --yes/);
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
  assert.match(renderInstructions(ctx, cfg, getHarness(ctx, 'claude')), /the line above wins/, 'a tool that imports the files is told which part wins');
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

// ---------- background work without a command in the terminal ----------

test('setup: a harness whose app has the command inside: asked first, used only on a yes, on Mac, Windows and Linux', async () => {
  const places = { darwin: 'Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin', win32: 'AppData/Local/Programs/Devin/resources/app/extensions/windsurf/devin/bin/devin.exe' };
  for (const platform of ['darwin', 'win32'] as const) {
    const { ctx, home } = sandbox(platform === 'win32' ? { PATHEXT: '.EXE;.CMD' } : {});
    ctx.platform = platform;
    const bin = path.join(home, places[platform]);
    put(bin, '#!/bin/sh\necho hi\n');
    fs.chmodSync(bin, 0o755);
    const devin = getHarness(ctx, 'devin');
    assert.equal(insideApp(ctx, devin), bin);
    await cli(ctx, 'install', 'devin', '--no-mcp');
    assert.equal(findCli(ctx, devin), null, 'not without being told to');
    const p = person(ctx, ['1', ...Array<string>(12).fill('')]);
    p.ctx.prompt = ((ask) => (q: string) => (/Test it now/.test(q) ? Promise.resolve('n') : ask(q)))(p.ctx.prompt);
    assert.equal(await run(['agent', 'on', 'learning'], p.ctx), 0, p.said.join('\n'));
    assert.match(p.said.join('\n'), /Devin has no `devin` command in your terminal[\s\S]*Its app has one inside[\s\S]*1\. Use the one inside the app/);
    assert.deepEqual([loadConfig(ctx).job.inside, loadConfig(ctx).job.runners.map((r) => [r.tool, r.via])], [['devin'], [['devin', undefined]]]);
    // A round started by the scheduler has a PATH of its own: the yes is in friday.json, so it finds the command.
    const round = { ...ctx, env: { ...ctx.env, PATH: '' }, platform };
    assert.equal(findCli(round, getHarness(ctx, 'devin')), bin);
  }
  // Linux has fixed places, so only that they are the documented ones.
  assert.ok(BUILTIN.find((a) => a.id === 'devin')!.headless!.cli!.inside!.linux!.every((f) => f.startsWith('/')));
});

test('setup: the newest of several copies inside an editor extension, and signing in with its whole path', () => {
  const { ctx, home } = sandbox();
  const at = (v: string) => path.join(home, `.vscode/extensions/anthropic.claude-code-${v}-linux-x64/resources/native-binary/claude`);
  for (const v of ['2.1.9', '2.1.10']) put(at(v), '');
  const claude = getHarness(ctx, 'claude');
  assert.equal(insideApp(ctx, claude), at('2.1.10'));
  ctx.env.PATH = path.dirname(at('2.1.10'));
  if (process.platform !== 'win32') {
    fs.chmodSync(at('2.1.10'), 0o755);
    assert.equal(signIn(ctx, claude), `"${at('2.1.10')}" auth login`);
  }
});

test("setup: the app's own schedule: one message to paste, known to work by its first job, and noticed when it stops", async () => {
  const { ctx, home, read } = sandbox();
  ctx.platform = 'darwin';
  chat(home, 's1', 1);
  fs.mkdirSync(path.join(home, 'Applications/Claude.app'), { recursive: true });
  const p = person(ctx, ['', '', '', '', '2', '1', ...Array<string>(12).fill('')]);
  // The person pastes the message while setup waits: the app's chat asks for its first job.
  const inApp = { ...ctx, cwd: path.join(home, '.friday/friday-job-chats') };
  const ask = p.ctx.prompt;
  let checks = 0;
  p.ctx.prompt = async (q) => {
    if (p.said.some((l) => l.includes('Paste this into a new chat')) && ++checks === 2) await runOut(inApp, 'job', 'next', '--scheduled');
    return ask(q);
  };
  assert.equal(await run(['install', '--no-mcp'], p.ctx), 0, p.said.join('\n'));
  const said = p.said.join('\n');
  assert.match(said, /1\. On the app's own schedule +every hour, while Claude Desktop is open/);
  assert.match(said, /Paste this into a new chat there, in the Code tab, with Local picked:\s+Make a scheduled task on this computer called friday-jobs\. Run it every hour in the folder ~\/\.friday\/friday-job-chats\./);
  assert.match(said, /Claude Desktop hasn't asked for a job yet[\s\S]*✓ Claude Desktop asked for its first job, so it works/);
  assert.deepEqual(loadConfig(ctx).job.runners, [{ tool: 'claude', via: 'schedule' }]);
  assert.equal(read('.friday/friday-job-chats/.gitignore'), '*\n');
  assert.match((await runOut(ctx, 'status')).join('\n'), /Schedule +Claude Desktop, every hour while it's open\. Last asked/);
  assert.doesNotMatch((await runOut(ctx, 'doctor')).join('\n'), /hasn't asked for a job/);

  // Three days on it was used, and no job was asked for: paused, or turned off by the company.
  ctx.now = () => new Date(2026, 11, 10, 9, 30);
  chat(home, 's2', 10);
  runHook(ctx, loadConfig(ctx), 'start', 'claude', { cwd: path.join(home, 'w/shop'), session_id: 's2' });
  for (const word of ['status', 'doctor']) assert.match((await runOut(ctx, word)).join('\n'), /Claude Desktop hasn't asked for a job since 2026-12-07, though you've used it since/, word);
  assert.match((await runOut(ctx, 'status')).join('\n'), /To do +.*Say "catch up with Friday"/, 'and the chat can do it instead');
});

test('setup: background work in a chat only: picked by name, shown everywhere, and changed back', async () => {
  const { ctx, home } = sandbox();
  chat(home, 's1', 1);
  await cli(ctx, 'install', 'claude', '--no-mcp', '--learn', 'claude/chat', '--backfill', 'all');
  assert.deepEqual(loadConfig(ctx).job.runners, [{ tool: 'claude', via: 'chat' }]);
  const out = async (...argv: string[]) => (await runOut(ctx, ...argv)).join('\n');
  assert.match(await out('agent', 'show', 'learning'), /Claude Code, in a chat when you ask/);
  assert.match(await out('agent', 'test'), /say "catch up with Friday" in a chat there/);
  assert.doesNotMatch(await out('doctor'), /no harness|No harness|not on your PATH/);
  assert.match(await out('harness'), /Claude Code +claude +added +yes +in a chat when you ask/);
  await cli(ctx, 'agent', 'update', 'learning', '--with', 'claude/schedule');
  assert.deepEqual(loadConfig(ctx).job.runners, [{ tool: 'claude', via: 'schedule' }]);
  await assert.rejects(run(['agent', 'update', 'learning', '--with', 'devin/schedule'], { ...ctx, interactive: false }), /Devin can't start chats on this computer by itself.*--with devin\/chat/);
});
