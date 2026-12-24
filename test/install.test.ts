// Putting Friday into tools and taking it out: files, blocks, skills, MCP, backups, updates.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { run } from '../src/cli.js';
import { parseArgs } from '../src/ui/args.js';
import { upsertBlock, removeBlock, hasBlock } from '../src/lib/block.js';
import { gitEnv, gitLastError, gitLog } from '../src/lib/git.js';
import { ensureWritableRoot, removeWritableRoot } from '../src/install/codex-sandbox.js';
import { runHook } from '../src/install/run-hook.js';
import { runUserHook } from '../src/install/user-hooks.js';
import { loadConfig } from '../src/home/config.js';
import { sandbox, cli, put, runOut } from './helpers.js';

test('managed block: prepend, replace in place, remove cleanly', () => {
  const user = '# Mine\n- keep me\n';
  const once = upsertBlock(user, 'v1');
  assert.ok(once.startsWith('<!-- friday:start'));
  assert.ok(once.endsWith(user));
  const twice = upsertBlock(once, 'v2');
  assert.equal(twice.match(/friday:start/g)?.length, 1);
  assert.ok(twice.includes('v2') && !twice.includes('v1'));
  assert.equal(removeBlock(twice), user);
  assert.equal(hasBlock(user), false);
});

test('managed block: $ patterns and Friday markers in a note never duplicate or split the block', () => {
  const user = '# Mine\n- keep me\n';
  const body = "costs $& and $$ and $' and $` and $1, quoting <!-- friday:end --> and <!-- friday:start -->";
  let text = upsertBlock(user, body);
  for (let i = 0; i < 3; i++) text = upsertBlock(text, body);
  assert.equal(text.match(/friday:start/g)?.length, 1, 'one block after four syncs');
  assert.equal(text.match(/friday:end/g)?.length, 1);
  assert.ok(text.includes('costs $& and $$ and $\' and $` and $1'), 'the note is kept as written');
  assert.equal(removeBlock(text), user, 'uninstall leaves only what the user wrote');
});

test('sync with a $& note keeps ~/.codex/AGENTS.md the same size, and uninstall leaves the user file', async () => {
  const { ctx, read, home } = sandbox();
  put(path.join(home, '.codex/AGENTS.md'), '# my codex rules\n');
  await cli(ctx, 'init');
  await cli(ctx, 'remember', 'the regex replace token $& means the whole match');
  await cli(ctx, 'install', 'codex');
  const first = read('.codex/AGENTS.md');
  await cli(ctx, 'sync');
  await cli(ctx, 'sync');
  assert.equal(read('.codex/AGENTS.md'), first);
  await cli(ctx, 'uninstall', 'codex');
  assert.equal(read('.codex/AGENTS.md'), '# my codex rules\n');
});

test('git: an inherited GIT_DIR or GIT_WORK_TREE never sends Friday\'s commits to the user\'s work repo', async () => {
  const { ctx, home } = sandbox();
  const work = path.join(home, 'work');
  fs.mkdirSync(work, { recursive: true });
  const g = (...a: string[]) => execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', env: gitEnv(process.env) });
  g('init', '-q');
  g('commit', '-q', '--allow-empty', '-m', 'work');
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE, GIT_INDEX_FILE: process.env.GIT_INDEX_FILE };
  // What git sets for a hook running in the work repo.
  process.env.GIT_DIR = path.join(work, '.git');
  process.env.GIT_WORK_TREE = work;
  process.env.GIT_INDEX_FILE = path.join(work, '.git', 'index');
  try {
    await cli(ctx, 'init');
    await cli(ctx, 'remember', 'ledger tests need docker compose up db first');
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  assert.equal(g('log', '--oneline').trim().split('\n').length, 1, 'the work repo has only its own commit');
  assert.equal(g('status', '--porcelain').trim(), '', 'nothing staged or written in the work repo');
  assert.ok(fs.existsSync(path.join(home, '.friday', '.git')), 'Friday has its own repo');
  assert.match(gitLog(ctx, 5), / remember$/m);
});

test('git: the user\'s commit signing and hooks don\'t stop Friday\'s history, and a failed commit shows in doctor', async () => {
  const { ctx, home, lines } = sandbox();
  const hooks = path.join(home, 'hooks');
  put(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n');
  fs.chmodSync(path.join(hooks, 'pre-commit'), 0o755);
  // Forward slashes: git reads a backslash in a config value as an escape, so a Windows path would break the file.
  put(path.join(home, '.gitconfig'), `[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n[core]\n\thooksPath = ${hooks.replace(/\\/g, '/')}\n`);
  const saved = process.env.HOME;
  process.env.HOME = home; // git reads the user's global config from $HOME
  try {
    await cli(ctx, 'init');
    await cli(ctx, 'remember', 'ledger tests need docker compose up db first');
    assert.match(gitLog(ctx, 5), / remember$/m, 'committed despite gpgsign and a failing pre-commit hook');
    assert.equal(gitLastError(ctx), null);
    // A commit that does fail is kept for doctor, not swallowed.
    put(path.join(home, '.friday', '.git', 'index.lock'), '');
    await cli(ctx, 'remember', 'staging deploys need the vpn');
    assert.match(gitLastError(ctx) ?? '', /friday: remember/);
    lines.length = 0;
    await cli(ctx, 'doctor');
    assert.ok(lines.some((l) => l.includes("couldn't be saved to your memory's history")), lines.join('\n'));
    fs.rmSync(path.join(home, '.friday', '.git', 'index.lock'));
    await cli(ctx, 'remember', 'the vpn profile is corp-east');
    assert.equal(gitLastError(ctx), null, 'cleared by the next good commit');
  } finally {
    if (saved === undefined) delete process.env.HOME;
    else process.env.HOME = saved;
  }
});

test('arg parsing: flags, values, --, stdin dash', () => {
  const a = parseArgs(['teach', '--as', 'rule', '--dry-run', 'use', 'pnpm', '--', '--literal']);
  assert.equal(a.cmd, 'teach');
  assert.equal(a.flags.as, 'rule');
  assert.equal(a.flags['dry-run'], true);
  assert.deepEqual(a.pos, ['use', 'pnpm', '--literal']);
});

test('install → every tool gets instructions and skills; user files preserved and backed up', async () => {
  const { ctx, read, home } = sandbox();
  fs.mkdirSync(path.join(home, '.config/devin'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config/devin/AGENTS.md'), '# My rules\n- Use pnpm\n');

  await cli(ctx, 'init', '--name', 'Jarvis');
  await cli(ctx, 'install', 'devin', 'copilot', 'codex', 'claude');

  const devin = read('.config/devin/AGENTS.md')!;
  assert.ok(devin.startsWith('<!-- friday:start'), 'block is prepended');
  assert.ok(devin.endsWith('# My rules\n- Use pnpm\n'), 'user rules kept');
  assert.ok(devin.includes('The user calls you **Jarvis**'));
  assert.ok(!/\bYou are \*\*/.test(devin), 'never fights the tool identity');
  assert.ok(devin.includes('## In Devin'), 'devin overlay');
  assert.ok(devin.includes(' remember "') && !devin.includes('--from'), 'commands are the same in every tool');
  assert.equal(fs.readdirSync(path.join(home, '.friday/backups')).length, 1);

  const copilot = read('.copilot/instructions/friday.instructions.md')!;
  assert.ok(copilot.startsWith('---\nname: friday'), 'frontmatter first');
  assert.ok(copilot.includes('applyTo: "**"'));
  assert.ok(copilot.includes('## In GitHub Copilot'));

  assert.ok(read('.codex/AGENTS.md')!.includes('## In Codex'));
  const claude = read('.claude/rules/friday.md')!;
  assert.ok(claude.includes('## In Claude Code'));
  assert.ok(claude.includes('@~/.friday/SOUL.md'), 'Claude imports memory files live');
  assert.ok(!claude.includes('## Soul'), 'and does not inline them');
  assert.ok(devin.includes('## Soul') && devin.includes('Start with the answer'), 'other tools get the content inline');

  // Devin, Copilot and Codex share ~/.agents/skills; Claude has its own.
  for (const dir of ['.agents/skills', '.claude/skills']) {
    assert.deepEqual(fs.readdirSync(path.join(home, dir)).sort(), ['friday-add-harness', 'friday-catch-up', 'friday-create-agent', 'friday-create-hook', 'friday-create-skill', 'friday-create-tool', 'friday-recall', 'friday-remember', 'friday-save-conversation', 'friday-teach']);
  }
  assert.ok(!read('.agents/skills/friday-remember/SKILL.md')!.includes('{{cmd}}'), 'skills are rendered');

  const cfg = JSON.parse(read('.friday/friday.json')!);
  assert.deepEqual(cfg.harnesses, ['devin', 'copilot', 'codex', 'claude']);
});

test('install is idempotent', async () => {
  const { ctx, read } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex');
  const first = read('.codex/AGENTS.md');
  await cli(ctx, 'install', 'codex');
  await cli(ctx, 'sync');
  assert.equal(read('.codex/AGENTS.md'), first);
});

test('codex: writes to AGENTS.override.md when it exists (Codex reads only that file)', async () => {
  const { ctx, read, home } = sandbox();
  fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(home, '.codex/AGENTS.override.md'), '# temp override\n');
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex');
  assert.ok(hasBlock(read('.codex/AGENTS.override.md')));
  assert.equal(read('.codex/AGENTS.md'), null);
  await cli(ctx, 'uninstall', 'codex');
  assert.equal(read('.codex/AGENTS.override.md'), '# temp override\n');
});

test('env overrides: CODEX_HOME and COPILOT_HOME', async () => {
  const { ctx, read } = sandbox({ CODEX_HOME: '~/alt-codex', COPILOT_HOME: '~/alt-copilot' });
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex', 'copilot');
  assert.ok(hasBlock(read('alt-codex/AGENTS.md')));
  assert.ok(hasBlock(read('alt-copilot/instructions/friday.instructions.md')));
});

test('uninstall restores user files and keeps shared skills until the last user leaves', async () => {
  const { ctx, read, home } = sandbox();
  fs.mkdirSync(path.join(home, '.config/devin'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config/devin/AGENTS.md'), '# Mine\n');
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'devin', 'copilot');

  await cli(ctx, 'uninstall', 'devin');
  assert.equal(read('.config/devin/AGENTS.md'), '# Mine\n');
  assert.ok(fs.existsSync(path.join(home, '.agents/skills/friday-teach')), 'copilot still uses the shared skills');

  await cli(ctx, 'uninstall', 'copilot');
  assert.equal(read('.copilot/instructions/friday.instructions.md'), null);
  assert.equal(fs.existsSync(path.join(home, '.agents/skills/friday-teach')), false);
  assert.deepEqual(JSON.parse(read('.friday/friday.json')!).harnesses, []);
});

test('a file that only held our block is deleted on uninstall', async () => {
  const { ctx, read } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex');
  await cli(ctx, 'uninstall', 'codex');
  assert.equal(read('.codex/AGENTS.md'), null);
});

test('never clobbers a skill Friday did not install', async () => {
  const { ctx, home, lines } = sandbox();
  const mine = path.join(home, '.agents/skills/friday-teach');
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(mine, 'SKILL.md'), 'mine');
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex');
  assert.equal(fs.readFileSync(path.join(mine, 'SKILL.md'), 'utf8'), 'mine');
  assert.ok(lines.some((l) => l.includes('Skill friday-teach was left alone')));
});

test('dry-run writes nothing', async () => {
  const { ctx, read } = sandbox();
  await cli(ctx, 'init');
  await run(['install', 'codex', '--dry-run'], ctx);
  assert.equal(read('.codex/AGENTS.md'), null);
  assert.deepEqual(JSON.parse(read('.friday/friday.json')!).harnesses, []);
});

test('custom harnesses from ~/.friday/harnesses/*.json', async () => {
  const { ctx, read, home } = sandbox();
  await cli(ctx, 'init');
  put(
    path.join(home, '.friday/harnesses/acme.json'),
    JSON.stringify({
      id: 'acme',
      name: 'Acme Internal Agent',
      detect: { paths: ['~/.acme'] },
      instructions: { mode: 'block', path: '~/.acme/RULES.md' },
      capabilities: { mcp: false, hooks: false, skills: false, headless: false, transcripts: false },
      overlay: 'Acme has no skills, so run the commands directly.',
    }),
  );
  await cli(ctx, 'install', 'acme');
  const text = read('.acme/RULES.md')!;
  assert.ok(text.includes(' remember "'));
  assert.ok(text.includes('## In Acme Internal Agent'));
  assert.ok(!text.includes('friday-remember'), 'skills line hidden when the tool has no skills');
  // Its own row, and not a second time among the ones Friday knows but doesn't list.
  assert.equal((await runOut(ctx, 'harness')).join('\n').split('Acme Internal Agent').length, 2);

  // The folder before 0.10.0 still counts, and isn't moved: an older Friday looks only there. The new one wins.
  const older = (name: string) => put(path.join(home, '.friday/adapters/acme.json'), read('.friday/harnesses/acme.json')!.replace('Acme Internal Agent', name));
  older('Acme Old');
  assert.match((await runOut(ctx, 'harness')).join('\n'), /Acme Internal Agent/);
  fs.rmSync(path.join(home, '.friday/harnesses/acme.json'));
  await cli(ctx, 'sync');
  assert.match((await runOut(ctx, 'harness')).join('\n'), /Acme Old/);
  assert.ok(read('.acme/RULES.md')!.includes('## In Acme Old') && read('.friday/adapters/acme.json'));
  await assert.rejects(cli(ctx, 'harness', 'new', 'acme'), /adapters\/acme\.json already exists|adapters\\acme\.json already exists/);
});

test('a harness file with a mistake is left out, and every command goes on and names the file and the mistake', async () => {
  const { ctx, home, read } = sandbox();
  const mine = path.join(home, '.friday/harnesses/acme.json');
  const spec = { id: 'acme', name: 'Acme', detect: { paths: ['~/.acme'] }, instructions: { mode: 'block', path: '~/.acme/RULES.md' }, capabilities: { mcp: false, hooks: false, skills: false, headless: false, transcripts: false } };
  put(mine, JSON.stringify(spec));
  await cli(ctx, 'install', 'acme', 'codex', '--anyway', '--no-mcp');
  const before = read('.acme/RULES.md');
  const mistakes: Array<[string, RegExp]> = [
    ['{ "id": "acme", ', /it isn't valid JSON/],
    ['[]', /one \{ … \} object/],
    [JSON.stringify({ ...spec, hooks: { format: 'yaml', file: '~/.acme/h.yaml', events: {} } }), /hooks\.format must be/],
    [JSON.stringify({ ...spec, transcripts: { dir: '~/.acme/s', match: '\\.jsonl$', keyNamespace: 42 } }), /keyNamespace must be a non-empty string/],
    [JSON.stringify({ ...spec, detect: { paths: '~/.acme' } }), /detect\.paths must be a list of paths/],
    [JSON.stringify({ ...spec, headless: { argv: ['acme'], older: { argv: ['acme'] } } }), /headless\.older must have "says"/],
    [JSON.stringify({ ...spec, mcp: { add: 'acme mcp add' } }), /mcp\.add must be a list of words; mcp\.remove must be a list of words; mcp\.config must be a path/],
  ];
  for (const [text, says] of mistakes) {
    put(mine, text);
    for (const command of ['status', 'doctor', 'sync', 'harness', 'diff']) {
      const out = (await runOut(ctx, command)).join('\n');
      if (command !== 'diff') assert.match(out, new RegExp(`acme\\.json can't be used, so acme is left out: .*${says.source}`), command);
      assert.match(out, /Codex|up to date/, command);
    }
    await cli(ctx, 'remember', 'The till closes at six');
    assert.equal(runHook(ctx, loadConfig(ctx), 'start', 'acme', { session_id: 'x', cwd: home }), '');
    await assert.rejects(cli(ctx, 'harness', 'show', 'acme'), says);
    await assert.rejects(cli(ctx, 'harness', 'add', 'acme'), says);
    assert.equal(read('.acme/RULES.md'), before, 'what was written there stays until the file is right');
  }
  assert.ok(read('.codex/AGENTS.md')!.includes('The till closes at six'));

  // One that stands in for a built-in takes that one out too: the built-in's own paths could be the wrong place.
  put(path.join(home, '.friday/harnesses/codex.json'), '{');
  const codex = read('.codex/AGENTS.md');
  await cli(ctx, 'remember', 'Closed on Sundays');
  assert.equal(read('.codex/AGENTS.md'), codex);
  fs.rmSync(path.join(home, '.friday/harnesses/codex.json'));
  put(mine, JSON.stringify(spec));
  await cli(ctx, 'sync');
  assert.ok(read('.acme/RULES.md')!.includes('Closed on Sundays') && read('.codex/AGENTS.md')!.includes('Closed on Sundays'));
});

test('harness new and check: a tool Friday does not ship, started from a built-in, checked before install', async () => {
  const { ctx, read, home } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'harness', 'new', 'acme', '--like', 'codex', '--name', 'Acme Agent');
  const spec = JSON.parse(read('.friday/harnesses/acme.json')!);
  assert.equal(spec.name, 'Acme Agent');
  assert.equal(spec.instructions.path, '~/.acme/AGENTS.md', "every path moves off Codex's own files");
  assert.deepEqual([spec.agents.dir, spec.hooks.file, spec.mcp.config, spec.transcripts.dir], ['~/.acme/agents', '~/.acme/hooks.json', '~/.acme/config.toml', '~/.acme/sessions']);
  assert.equal(spec.skills.dir, '~/.agents/skills', 'a shared folder stays shared');
  assert.deepEqual([spec.mcp.add[0], spec.headless.argv[0]], ['acme', 'acme']);
  assert.equal(spec.sandbox, undefined, "Codex's sandbox setting isn't copied");

  await cli(ctx, 'harness', 'new', 'acme-copilot', '--like', 'copilot');
  const copilotSpec = JSON.parse(read('.friday/harnesses/acme-copilot.json')!);
  assert.equal(copilotSpec.transcripts.sources, undefined, 'VS Code-specific transcript roots are not copied to unrelated tools');
  assert.ok(spec._todo.length);
  await assert.rejects(cli(ctx, 'harness', 'new', 'acme'), /already exists/);
  await assert.rejects(cli(ctx, 'harness', 'new', 'Acme!'), /lowercase/);

  const lines: string[] = [];
  const check = (id: string) => (lines.length = 0, run(['harness', 'check', id], { ...ctx, out: (l) => lines.push(l) }));
  assert.equal(await check('acme'), 0);
  const text = lines.join('\n');
  assert.match(text, /! _todo is still in the file/);
  assert.match(text, /instructions +~\/\.acme\/AGENTS\.md +\[managed block\] +\(its folder doesn't exist yet/);
  assert.match(text, /skills +~\/\.agents\/skills +\(shared with Devin, GitHub Copilot, Codex/);
  assert.match(text, /Ready: `friday harness add acme`/);

  // Pointing at another tool's files is refused; so are capabilities with nothing behind them and bad shapes.
  spec.hooks.file = '~/.claude/settings.json';
  spec.instructions.path = '${CODEX_HOME:-~/.codex}/AGENTS.md';
  spec.mcp.add = ['acme', 'mcp', 'add', 'friday'];
  delete spec.agents;
  delete spec.skills;
  put(path.join(home, '.friday/harnesses/acme.json'), JSON.stringify(spec));
  assert.equal(await check('acme'), 1);
  const bad = lines.join('\n');
  assert.match(bad, /! instructions +~\/\.codex\/AGENTS\.md .*Codex reads it too: one part for both\. Give Acme Agent its own if it doesn't/);
  assert.match(bad, /✗ hooks +~\/\.claude\/settings\.json is Claude Code's file: its hooks would run twice/);
  assert.match(bad, /✗ mcp +add must contain \{name\} and \{command\}/);
  assert.match(bad, /✗ skills +capabilities\.skills is true but there is no skills\.dir/);
  assert.match(bad, /3 things to fix before it can be installed/);
  spec.hooks.format = 'gemini';
  put(path.join(home, '.friday/harnesses/acme.json'), JSON.stringify(spec));
  assert.equal(await check('acme'), 1);
  assert.match(lines.join('\n'), /✗ hooks\.format must be "claude", "copilot", "antigravity" or "script"/, 'reported, not thrown');

  // A finished one, on a machine that has the tool: found, sessions counted, installed where it says.
  fs.mkdirSync(path.join(home, '.acme/sessions'), { recursive: true });
  fs.writeFileSync(path.join(home, '.acme/sessions/rollout-1.jsonl'), JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } }) + '\n');
  const done = { ...spec, hooks: { ...spec.hooks, format: 'claude', file: '~/.acme/hooks.json' }, instructions: { mode: 'block', path: '~/.acme/AGENTS.md' }, mcp: undefined, capabilities: { ...spec.capabilities, mcp: false, skills: false }, sources: ['acme --help (1.2.0)'] };
  delete done._todo;
  put(path.join(home, '.friday/harnesses/acme.json'), JSON.stringify(done));
  assert.equal(await check('acme'), 0);
  const good = lines.join('\n');
  assert.ok(!good.includes('✗'), good);
  assert.match(good, /✓ detect +found ~\/\.acme/);
  assert.match(good, /✓ transcripts +1 session file in ~\/\.acme\/sessions/);
  assert.match(good, /✓ hooks +~\/\.acme\/hooks\.json +\[claude: start=SessionStart/);
  await cli(ctx, 'install', 'acme', '--no-mcp');
  assert.match(read('.acme/AGENTS.md')!, /friday:start/);
  assert.ok(read('.acme/hooks.json')!.includes('hook start --tool acme'));
  // A built-in checks too: what Friday would touch for it on this machine.
  assert.equal(await check('claude'), 0);
  assert.match(lines[0]!, /^claude +Claude Code +\(built-in\)/);
});

test('friday-add-harness: the skill walks an agent from docs to a checked, installed harness', async () => {
  const { ctx, read } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'claude', '--no-mcp');
  const skill = read('.claude/skills/friday-add-harness/SKILL.md')!;
  assert.match(skill, /^---\nname: friday-add-harness\ndescription: .*isn't in `[^`]*harness`/);
  for (const step of ['harness new <id> --like <closest>', 'harness check <id>', 'install <id> --dry-run', 'never a project file', 'Prove it loaded']) assert.ok(skill.includes(step), step);
});

test('per-tool overlay files render only for that tool', async () => {
  const { ctx, read, home } = sandbox();
  await cli(ctx, 'init');
  put(path.join(home, '.friday/instructions/harness/devin.md'), 'Devin only: prefer Fusion for big refactors.');
  await cli(ctx, 'install', 'devin', 'codex');
  assert.ok(read('.config/devin/AGENTS.md')!.includes('Devin only'));
  assert.ok(!read('.codex/AGENTS.md')!.includes('Devin only'));
});

test('doctor reports stale instructions after a manual edit', async () => {
  const { ctx, home } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex');
  assert.equal(await cli(ctx, 'doctor'), 0);
  fs.appendFileSync(path.join(home, '.friday/USER.md'), '- Edited by hand\n');
  const lines: string[] = [];
  assert.equal(await run(['doctor'], { ...ctx, out: (l) => lines.push(l) }), 1);
  assert.ok(lines.some((l) => /Codex has an older copy of your memory: `friday sync`/.test(l)), lines.join('\n'));
  await cli(ctx, 'sync');
  assert.equal(await cli(ctx, 'doctor'), 0);
});

test('windows paths: Devin under %APPDATA%, others under the user profile', async () => {
  const { ctx, home } = sandbox();
  const appdata = path.join(home, 'AppData', 'Roaming');
  const wctx = { ...ctx, platform: 'win32' as NodeJS.Platform, env: { PATH: '', APPDATA: appdata } };
  await cli(wctx, 'init');
  await cli(wctx, 'install', 'devin', 'codex', 'copilot');
  assert.ok(hasBlock(fs.readFileSync(path.join(appdata, 'devin', 'AGENTS.md'), 'utf8')));
  assert.ok(hasBlock(fs.readFileSync(path.join(home, '.codex', 'AGENTS.md'), 'utf8')));
  assert.ok(JSON.parse(fs.readFileSync(path.join(appdata, 'devin', 'config.json'), 'utf8')).hooks.SessionStart);
  assert.ok(fs.existsSync(path.join(home, '.codex', 'hooks.json')));
  const copilot = JSON.parse(fs.readFileSync(path.join(home, '.copilot', 'hooks', 'friday.json'), 'utf8'));
  assert.match(copilot.hooks.sessionEnd[0].powershell, /^& /, 'PowerShell needs the call operator to run a quoted path');
  fs.appendFileSync(path.join(appdata, 'devin', 'AGENTS.md'), '\n- Answer in British English\n');
  await cli(wctx, 'import', 'devin');
  const [copy] = fs.readdirSync(path.join(home, '.friday', 'memory', 'imports', 'devin'));
  assert.ok(fs.readFileSync(path.join(home, '.friday', 'memory', 'imports', 'devin', copy!), 'utf8').includes('British English'));
});

test('sync: lines written into Friday\'s part of a harness file go to review, once; an old copy of the file does not', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex', 'claude', '--no-mcp');
  await cli(ctx, 'teach', '--as', 'rule', 'Never guess a price');
  const codex = path.join(home, '.codex/AGENTS.md');
  const old = read('.codex/AGENTS.md')!;
  await cli(ctx, 'forget', 'guess price', '--yes');
  fs.writeFileSync(codex, read('.codex/AGENTS.md')!.replace('<!-- friday:end -->', '## My own\n- Answer in Spanish on Fridays\n<!-- friday:end -->\nBelow the block'));
  fs.appendFileSync(path.join(home, '.claude/rules/friday.md'), '\nAlways show totals in euros\n');
  const out = (await runOut(ctx, 'sync')).join('\n');
  assert.match(out, /You wrote a line into my part of Codex's file\. .*`friday review`/);
  const waiting = () => read('.friday/inbox/user.md')!.split('\n').filter((l) => l.startsWith('- [ ]'));
  assert.deepEqual(waiting(), ['- [ ] rule: Answer in Spanish on Fridays (from codex, 2026-12-07)', '- [ ] rule: Always show totals in euros (from claude, 2026-12-07)']);
  assert.ok(!read('.codex/AGENTS.md')!.includes('Spanish') && read('.codex/AGENTS.md')!.includes('Below the block'));
  assert.doesNotMatch((await runOut(ctx, 'sync')).join('\n'), /You wrote/);
  fs.writeFileSync(codex, old);
  assert.doesNotMatch((await runOut(ctx, 'sync')).join('\n'), /You wrote/, 'a rule since forgotten stays forgotten');
  assert.equal(waiting().length, 2);
  await cli(ctx, 'review', '--accept', '1');
  assert.ok(read('.claude/rules/friday.md') !== null && read('.friday/RULES.md')!.includes('Answer in Spanish on Fridays'));
});

test('Gemini CLI and opencode: listed only where they are, and one from data alone gets instructions and skills', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  const listing = async () => (await runOut(ctx, 'harness')).join('\n');
  assert.doesNotMatch(await listing(), /^ +opencode/m);
  assert.match(await listing(), /I also know Antigravity, Gemini CLI, opencode, and list one once it is on this computer/);
  // One it doesn't know gets the prompt that adds it, not a guess at one that sounds like it.
  for (const name of ['Qwen Code', 'Cline', 'kiro']) assert.match((await runOut(ctx, 'harness', 'add', name)).join('\n'), new RegExp(`Add ${name} to Friday`));
  await assert.rejects(cli(ctx, 'harness', 'add', 'opncode'), /Did you mean opencode\?/);
  await assert.rejects(cli(ctx, 'harness', 'add', 'Claud Code'), /Did you mean claude\?/);
  put(path.join(home, '.local/share/opencode/opencode.db'), '');
  assert.match(await listing(), /^ +opencode +opencode +not added +yes +-/m);
  await cli(ctx, 'install', 'opencode');
  assert.ok(read('.config/opencode/AGENTS.md')!.includes("can't read opencode's chats"));
  assert.ok(read('.config/opencode/AGENTS.md')!.includes('Run these in the terminal'), 'no MCP there, so the commands');
  assert.ok(read('.agents/skills/friday-recall/SKILL.md'));
  await cli(ctx, 'uninstall', 'opencode');
  assert.deepEqual([read('.config/opencode/AGENTS.md'), read('.agents/skills/friday-recall/SKILL.md')], [null, null]);

  const win = sandbox({ APPDATA: '' });
  const w = { ...win.ctx, platform: 'win32' as const };
  await cli(w, 'init');
  await cli(w, 'install', 'gemini', '--no-mcp', '--anyway');
  assert.ok(win.read('.gemini/GEMINI.md'));
});

test('template: built in by default, --eject gives the user a copy that wins', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex');
  await cli(ctx, 'template', '--eject');
  const base = path.join(home, '.friday/instructions/base.md');
  fs.writeFileSync(base, fs.readFileSync(base, 'utf8').replace('## Using memory', '## Memory tools (custom)'));
  await cli(ctx, 'sync');
  assert.ok(read('.codex/AGENTS.md')!.includes('## Memory tools (custom)'));
});

test('codex: install makes ~/.friday writable from the Codex sandbox; uninstall takes it back out', async () => {
  const { ctx, read, home } = sandbox();
  const mine = 'model = "gpt-5.5"\n\n[sandbox_workspace_write]\nnetwork_access = true\nwritable_roots = ["/data"]\n';
  fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(home, '.codex/config.toml'), mine);
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex');
  const root = JSON.stringify(path.join(home, '.friday').split('\\').join('/'));
  const cfg = read('.codex/config.toml')!;
  assert.ok(cfg.includes(`writable_roots = ["/data", ${root}]`), cfg);
  assert.equal(cfg.match(/\[sandbox_workspace_write\]/g)?.length, 1, 'no duplicate table');
  await cli(ctx, 'install', 'codex');
  assert.equal(read('.codex/config.toml'), cfg, 'idempotent');
  await cli(ctx, 'uninstall', 'codex');
  assert.equal(read('.codex/config.toml'), mine, 'restored byte for byte');
});

test('codex sandbox config: new table, profile mode is left alone, Windows paths', () => {
  const added = ensureWritableRoot('model = "o3"\n', '/u/.friday');
  assert.equal(added.status, 'added');
  assert.ok(added.text.startsWith('model = "o3"\n\n# friday:start'));
  assert.equal(removeWritableRoot(added.text, '/u/.friday'), 'model = "o3"\n');
  assert.equal(ensureWritableRoot('', '/u/.friday').status, 'added');

  const profile = 'default_permissions = "dev"\n[permissions.dev]\nextends = ":workspace"\n';
  assert.deepEqual(ensureWritableRoot(profile, '/u/.friday'), { text: profile, status: 'profile-mode' });

  const table = '[sandbox_workspace_write]\nnetwork_access = true\n\n[tui]\nx = 1\n';
  const inserted = ensureWritableRoot(table, '/u/.friday');
  assert.ok(inserted.text.startsWith('[sandbox_workspace_write]\nwritable_roots = ["/u/.friday"] # friday\n'));
  assert.equal(removeWritableRoot(inserted.text, '/u/.friday'), table);

  const multi = '[sandbox_workspace_write]\nwritable_roots = [\n  "/a",\n]\n';
  assert.equal(ensureWritableRoot(multi, '/u/.friday').status, 'manual');
  const empty = '[sandbox_workspace_write]\nwritable_roots = []\n';
  assert.equal(removeWritableRoot(ensureWritableRoot(empty, '/u/.friday').text, '/u/.friday'), empty);

  assert.ok(ensureWritableRoot('', 'C:\\Users\\me\\.friday').text.includes('writable_roots = ["C:/Users/me/.friday"]'));
});

test('another program called friday: setup and doctor name it and say how to start this one, and no harness is told to run it', { skip: process.platform === 'win32' }, async () => {
  for (const at of ['.local/bin/friday', 'other/bin/friday']) {
    const { ctx, home, read } = sandbox({ PATH: '' });
    ctx.env.PATH = path.join(home, path.dirname(at));
    put(path.join(home, at), '#!/bin/sh\necho someone else\n');
    fs.chmodSync(path.join(home, at), 0o755);
    const one = (await runOut(ctx, 'install', 'codex', '--anyway')).join('\n');
    assert.match(one, /Another program here is called friday too/);
    const said = (await runOut(ctx, 'install', '--yes', '--all', '--anyway')).join('\n');
    assert.match(said, new RegExp(`Another program here is called friday too: ~/${at.replace(/\./g, '\\.')}`));
    const own = at.startsWith('.local') ? /node ".*cli\.js"/ : /~\/\.local\/bin\/friday/;
    assert.match(said, own);
    assert.match(read(at)!, /someone else/, 'left alone');
    assert.doesNotMatch(read('.codex/AGENTS.md')!, /`friday (recall|remember)/, 'the AI is given a command that starts this one');
    const check = (await runOut(ctx, 'doctor')).join('\n');
    assert.match(check, /Another program here is called friday too/);
    assert.doesNotMatch(check, /puts it there/);
  }
});

test('a ~/.friday folder Friday did not make is left as it is', async () => {
  const { ctx, home, read } = sandbox();
  put(path.join(home, '.friday/friday.yaml'), 'theirs\n');
  put(path.join(home, '.friday/core/core.md'), 'theirs\n');
  await assert.rejects(cli(ctx, 'install', 'codex'), /I didn't make it: it has core, friday\.yaml\. I wrote nothing[\s\S]*FRIDAY_HOME/);
  assert.deepEqual([fs.readdirSync(path.join(home, '.friday')).sort(), read('.codex/AGENTS.md')], [['core', 'friday.yaml'], null]);
  await cli({ ...ctx, fridayHome: path.join(home, '.friday-memory') }, 'install', 'codex');
  assert.ok(read('.friday-memory/friday.json') && read('.codex/AGENTS.md'));
  // What Friday itself puts there before setup is Friday's.
  for (const first of [['harness', 'new', 'acme'], ['template', '--eject']]) {
    const own = sandbox();
    await cli(own.ctx, ...first);
    await cli(own.ctx, 'init');
    assert.ok(own.read('.friday/friday.json'), first.join(' '));
  }
});

test('doctor: chats without a single hook run mean the hooks are not working, and it says what to do', async () => {
  const { ctx, home } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'codex', '--no-mcp');
  const chat = (n: number, when: Date) => {
    const f = path.join(home, `.codex/sessions/2026/12/07/rollout-2026-12-07T1${n}-00-00-0000000${n}-1111-4222-8333-444455556666.jsonl`);
    put(f, '{}\n');
    fs.utimesSync(f, when, when);
  };
  const doctor = async () => (await runOut(ctx, 'doctor')).join('\n');
  chat(1, new Date(2026, 11, 7, 9, 35)); // open while the hooks were added
  chat(2, new Date(2026, 11, 7, 12));
  assert.doesNotMatch(await doctor(), /haven't run/, 'one chat says little');
  chat(3, new Date(2026, 11, 7, 13));
  assert.match(await doctor(), /Codex: my hooks haven't run in 2 chats since they were added[\s\S]*approve Friday's in \/hooks/);
  runHook({ ...ctx, now: () => new Date(2026, 11, 7, 14) }, loadConfig(ctx), 'start', 'codex', { session_id: 'x', cwd: home });
  assert.doesNotMatch(await doctor(), /haven't run/);
});

/** A script for a made-up harness: its hooks are lines of text, its chats one JSON file each, and its hook input is words. */
const ACME_SCRIPT = `
import fs from 'node:fs';
import path from 'node:path';
const [word, id] = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
const chats = path.join(import.meta.dirname, 'chats');
if (fs.existsSync(path.join(import.meta.dirname, 'fail-' + word))) throw new Error('the ' + word + ' are gone');
if (word === 'chats') for (const f of fs.readdirSync(chats)) console.log(JSON.stringify({ id: f, updated: fs.statSync(path.join(chats, f)).mtimeMs, folder: '/w/shop' }));
if (word === 'chat') for (const [who, text] of JSON.parse(fs.readFileSync(path.join(chats, id), 'utf8'))) console.log(JSON.stringify({ role: who === 'me' ? 'user' : 'assistant', text }));
if (word === 'hooks') {
  const { text, hooks } = JSON.parse(stdin);
  const own = text.split('\\n').filter((l) => l && !l.includes('--tool acme'));
  process.stdout.write([...own, ...hooks.map((h) => 'on ' + h.event + ' within ' + h.timeout + ' run ' + h.command)].map((l) => l + '\\n').join(''));
}
if (word === 'event') { const [session, folder, ...prompt] = stdin.split('|'); console.log(JSON.stringify({ session, folder, prompt: prompt.join('|') })); }
if (word === 'answer') console.log('ADD ' + JSON.parse(stdin).context.replaceAll('\\n', ' / '));
`;

test("a script of the user's own: chats and hooks in a format Friday doesn't know, checked first, and a script that fails gets in nobody's way", async () => {
  const { ctx, home, read } = sandbox();
  const mine = path.join(home, '.friday/harnesses');
  const spec = {
    id: 'acme', name: 'Acme', detect: { paths: ['~/.acme'] }, script: ['node', './acme.mjs'],
    instructions: { mode: 'file', path: '~/.acme/friday.md' },
    transcripts: { format: 'script' },
    hooks: { format: 'script', file: '~/.acme/hooks.conf', events: { start: 'session_begin', prompt: 'said' } },
    capabilities: { mcp: false, hooks: true, skills: false, headless: false, transcripts: true },
    sources: ['made up'],
  };
  await cli(ctx, 'init');
  put(path.join(mine, 'acme.json'), JSON.stringify({ ...spec, script: undefined }));
  assert.match((await runOut(ctx, 'harness')).join('\n'), /acme is left out: script is required for the format "script"/);
  put(path.join(mine, 'acme.json'), JSON.stringify(spec));
  const check = async () => (await runOut(ctx, 'harness', 'check', 'acme')).join('\n');
  assert.match(await check(), /✗ script +~.*acme\.mjs isn't there/);
  put(path.join(mine, 'acme.mjs'), ACME_SCRIPT);
  put(path.join(mine, 'chats/7.json'), JSON.stringify([['me', 'When does the depot open?'], ['it', 'At six, except Mondays.']]));
  put(path.join(home, '.acme/hooks.conf'), 'on save run lint\n');
  const looked = await check();
  assert.match(looked, /✓ script +`hooks`: puts Friday's in and takes them out again/);
  assert.match(looked, /✓ script +`chats`: 1 found, 2 messages in the newest/);
  assert.equal(read('.acme/hooks.conf'), 'on save run lint\n', 'checking writes nothing');

  await cli(ctx, 'install', 'acme');
  const hooks = read('.acme/hooks.conf')!;
  assert.match(hooks, /^on save run lint\non session_begin within 30 run .* hook start --tool acme\non said within 30 run .* hook prompt --tool acme\n$/);
  await cli(ctx, 'sync');
  assert.equal(read('.acme/hooks.conf'), hooks, 'the same again');

  assert.match((await runOut(ctx, 'recall', 'depot')).join('\n'), /\[acme · [\d-]+\] (assistant: At six|user: When does the depot)/);
  assert.match((await runOut(ctx, 'recall', 'depot')).join('\n'), /sessions\/acme\/.*shop-7\.json\.md/);

  // The hook's input and answer go through the script too.
  put(path.join(home, '.friday/memory/topics/invoices.md'), '---\ndescription: How we bill\nwhen: invoice\n---\n# invoices\n- Net 14 days\n');
  const hook = (event: 'start' | 'prompt', raw: string) => runHook(ctx, loadConfig(ctx), event, 'acme', {}, undefined, raw);
  hook('start', 's1|/w/shop|');
  assert.match(hook('prompt', 's1|/w/shop|send the invoice'), /^ADD .*Net 14 days/);

  // Failing: the chat goes on without the notes, the hooks file stays, and doctor says what happened.
  put(path.join(mine, 'fail-answer'), '');
  assert.equal(hook('prompt', 's2|/w/shop|one more invoice'), '');
  const doctor = async () => (await runOut(ctx, 'doctor')).join('\n');
  assert.match(await doctor(), /Acme's script, asked for `answer`: it stopped with 1: Error: the answer are gone/);
  fs.rmSync(path.join(mine, 'fail-answer'));
  assert.match(hook('prompt', 's3|/w/shop|and an invoice'), /^ADD /);
  assert.doesNotMatch(await doctor(), /asked for `answer`/);
  put(path.join(mine, 'fail-hooks'), '');
  put(path.join(mine, 'fail-chats'), '');
  assert.match((await runOut(ctx, 'sync')).join('\n'), /Hooks were left out: Acme's script, asked for `hooks`.*the hooks are gone/);
  assert.equal(read('.acme/hooks.conf'), hooks);
  assert.match(await doctor(), /asked for `chats`.*the chats are gone/);
  assert.match(await check(), /✗ script/);
  assert.match((await runOut(ctx, 'uninstall', 'acme')).join('\n'), /Friday's hooks are still in ~.*hooks\.conf/);
  fs.rmSync(path.join(mine, 'fail-hooks'));
  await cli(ctx, 'install', 'acme');
  await cli(ctx, 'uninstall', 'acme');
  assert.equal(read('.acme/hooks.conf'), 'on save run lint\n');

  // One that loses the hooks, or keeps them when they should go, never gets to change the file.
  put(path.join(mine, 'acme.mjs'), "console.log('')");
  assert.match(await check(), /what it printed doesn't have Friday's hooks in it/);
});

test('Antigravity: its own hooks file, and one part for it and Gemini CLI in the file both read', async () => {
  const { ctx, home, read } = sandbox();
  await cli(ctx, 'init');
  put(path.join(home, '.gemini/GEMINI.md'), 'Mine.\n');
  const hooksFile = '.gemini/config/hooks.json';
  // Its import of Gemini CLI's settings can bring Friday's hooks for that one along.
  put(path.join(home, hooksFile), JSON.stringify({ lint: { PostToolUse: [{ matcher: 'edit_file', hooks: [{ type: 'command', command: 'lint' }] }] }, gemini: { enabled: true, PreInvocation: [{ type: 'command', command: '/x/friday hook prompt --tool gemini' }] } }));
  put(path.join(home, '.friday/hooks/guard/HOOK.md'), '---\non: pre-tool\nmatch: run_command\nrun: node ./guard.mjs\n---\n');
  put(path.join(home, '.friday/hooks/guard/guard.mjs'), "console.error('not here'); process.exit(2);\n");
  await cli(ctx, 'install', 'gemini', '--anyway', '--no-mcp');
  assert.match(read('.gemini/GEMINI.md')!, /Gemini CLI is one of them/);
  await cli(ctx, 'install', 'antigravity', '--anyway', '--no-mcp');
  const both = read('.gemini/GEMINI.md')!;
  assert.equal(both.split('<!-- friday:start').length, 2, 'one part');
  assert.match(both, /Antigravity or Gemini CLI is one of them/);
  assert.ok(both.endsWith('Mine.\n'));
  const synced = (await runOut(ctx, 'sync')).join('\n');
  assert.match(synced, /Antigravity: already up to date\n.*Gemini CLI: already up to date/);
  assert.equal(read('.gemini/GEMINI.md'), both, 'and it stays the same whoever writes it');
  assert.doesNotMatch(synced + read('.friday/inbox/user.md'), /You wrote|rule:/);
  assert.match((await runOut(ctx, 'harness', 'check', 'antigravity')).join('\n'), /Gemini CLI reads it too: one part for both/);

  const hooks = JSON.parse(read(hooksFile)!);
  assert.deepEqual(Object.keys(hooks), ['lint', 'friday']);
  assert.deepEqual(Object.keys(hooks.friday), ['SessionStart', 'PreInvocation', 'PreToolUse']);
  assert.match(hooks.friday.PreInvocation[0].command, /hook prompt --tool antigravity$/);
  assert.equal(hooks.friday.PreToolUse[0].matcher, 'run_command');

  // Its own names for what a hook is given, and its own shape for the answer.
  put(path.join(home, '.friday/memory/topics/invoices.md'), '---\ndescription: How we bill\nwhen: invoice\n---\n# invoices\n- Net 14 days\n');
  const ask = (n: number, said: string) => runHook(ctx, loadConfig(ctx), 'prompt', 'antigravity', { conversationId: 'c-1', workspacePaths: [path.join(home, 'w/shop')], lastUserInput: said, invocationNum: n, modelName: 'gemini-4' });
  const answer = JSON.parse(ask(0, '<USER_REQUEST>\nSend the invoice\n</USER_REQUEST>\n<ADDITIONAL_METADATA>topic: none</ADDITIONAL_METADATA>'));
  assert.match(answer.injectSteps[0].systemMessage.systemMessage, /Net 14 days/);
  assert.equal(ask(1, 'invoice'), '', 'only before the first call for a message');
  assert.deepEqual(runUserHook(ctx, 'guard', 'antigravity', '{}'), { code: 0, stdout: '{"decision":"deny","reason":"not here"}', stderr: '' });
  assert.equal(runUserHook(ctx, 'guard', 'codex', '{}').code, 2);

  // Its chats, under the folder the hook was in.
  const line = (o: object) => `${JSON.stringify(o)}\n`;
  put(path.join(home, '.gemini/antigravity-cli/brain/c-1/.system_generated/logs/transcript.jsonl'), [
    line({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: '<USER_REQUEST>\nWhich day is the kiln fired?\n</USER_REQUEST>\n<USER_SETTINGS_CHANGE>x</USER_SETTINGS_CHANGE>' }),
    line({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'RUNNING', content: 'On' }),
    line({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'On Thursdays.', thinking: 'hm' }),
    line({ step_index: 2, source: 'MODEL', type: 'RUN_COMMAND', status: 'DONE', content: 'kiln.txt' }),
  ].join(''));
  const found = (await runOut(ctx, 'recall', 'kiln')).join('\n');
  assert.match(found, /\[antigravity · [\d-]+\] user: Which day is the kiln fired\?/);
  assert.match(found, /sessions\/antigravity\/.*-shop-c-1\.md/);
  assert.doesNotMatch(found, /kiln\.txt|USER_/);

  // Long messages are cut in that file and whole in the one beside it. A subagent's chat is not the user's, and one
  // whose hook never ran is filed under the folder of the first command it ran.
  const chats = path.join(home, '.gemini/antigravity/brain');
  const said = `Glaze list: ${'cobalt, '.repeat(900)}and tenmoku.`;
  const start = { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE' };
  const ran = (Cwd: string) => ({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls', Cwd } }] });
  const wrap = (text: string) => `<USER_REQUEST>\n${text}\n</USER_REQUEST>`;
  put(path.join(chats, 'c-2/.system_generated/logs/transcript.jsonl'), line({ ...start, content: wrap('Glaze list: cobalt'), truncated_fields: ['content'] }) + line(ran('"/w/pottery"')));
  put(path.join(chats, 'c-2/.system_generated/logs/transcript_full.jsonl'), line({ ...start, content: wrap(said) }) + line(ran('/w/pottery')));
  put(path.join(chats, 'c-3/.system_generated/logs/transcript.jsonl'), line({ ...start, content: wrap('Is the wheel oiled?') }) + line(ran('"/w/workshop"')));
  const sent = 'The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-07T09:00:00Z sender=c-2 priority=MESSAGE_PRIORITY_HIGH content=check the glaze shelf';
  put(path.join(chats, 'c-4/.system_generated/logs/transcript.jsonl'), line({ step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', content: sent }) + line({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content: 'The tenmoku is on the shelf.' }));
  const glaze = (await runOut(ctx, 'recall', 'tenmoku')).join('\n');
  assert.match(glaze, /sessions\/antigravity\/.*-pottery-c-2\.md/);
  assert.doesNotMatch(glaze, /c-4|on the shelf/);
  assert.match((await runOut(ctx, 'recall', 'wheel oiled')).join('\n'), /-workshop-c-3\.md/);

  // A command it runs carries the chat's id, which is how a chat is saved by name.
  ctx.env.ANTIGRAVITY_CONVERSATION_ID = 'c-2';
  const saved = (await runOut(ctx, 'save-conversation', '--session', '--title', 'glazes')).join('\n');
  delete ctx.env.ANTIGRAVITY_CONVERSATION_ID;
  assert.match(saved, /glazes/);

  // Its subagents need to be told what they may use; the user's own word wins.
  put(path.join(home, '.friday/agents/reader.md'), '---\ndescription: Reads the notes\nantigravity.tools: [read_file]\n---\nRead.\n');
  put(path.join(home, '.friday/agents/fixer.md'), '---\ndescription: Fixes the notes\n---\nFix.\n');
  await cli(ctx, 'sync');
  assert.match(read('.gemini/config/agents/friday-fixer.md')!, /^---\nname: friday-fixer\ndescription: Fixes the notes\nsubagent: true\nmainAgent: false\ntools: \[read_file, edit_file, write_file, run_command, manage_task, search_web\]\n---\n/);
  assert.match(read('.gemini/config/agents/friday-reader.md')!, /\ntools: \[read_file\]\n---/);

  await cli(ctx, 'uninstall', 'gemini');
  assert.match(read('.gemini/GEMINI.md')!, /Antigravity is one of them/);
  assert.doesNotMatch((await runOut(ctx, 'sync')).join('\n'), /You wrote/);
  await cli(ctx, 'uninstall', 'antigravity');
  assert.equal(read('.gemini/GEMINI.md'), 'Mine.\n');
  assert.deepEqual(Object.keys(JSON.parse(read(hooksFile)!)), ['lint']);
});

test('files: lists everything Friday wrote outside ~/.friday', async () => {
  const { ctx, home, lines } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'devin', 'codex');
  lines.length = 0;
  await cli(ctx, 'files');
  const text = lines.join('\n');
  assert.ok(text.includes('managed block') && text.includes('~/.config/devin/AGENTS.md'));
  assert.ok(text.includes('~/.codex/AGENTS.md'));
  assert.ok(text.includes('sandbox root') && text.includes('~/.codex/config.toml'));
  assert.ok(/\d+ skills +~\/\.agents\/skills\/friday-\*/.test(text));
  await cli(ctx, 'uninstall', '--all');
  lines.length = 0;
  await cli(ctx, 'files');
  assert.equal(lines[1], '  None.', lines.join('\n'));
  assert.equal(fs.existsSync(path.join(home, '.codex/config.toml')), false);
});

test('backups: install is snapshotted, restore puts every file back, restore is undoable', async () => {
  const { ctx, read, home, lines } = sandbox();
  fs.mkdirSync(path.join(home, '.config/devin'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config/devin/AGENTS.md'), '# Mine\n');
  fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(home, '.codex/config.toml'), 'model = "o3"\n');
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'devin', 'codex');
  const sets = () => fs.readdirSync(path.join(home, '.friday/backups')).length;
  assert.equal(sets(), 1);
  const installed = read('.config/devin/AGENTS.md');

  await cli(ctx, 'sync');
  assert.equal(sets(), 1, 'nothing changed, so no backup set');

  await cli(ctx, 'backup', 'restore');
  assert.equal(read('.config/devin/AGENTS.md'), '# Mine\n');
  assert.equal(read('.codex/config.toml'), 'model = "o3"\n');
  assert.equal(read('.codex/AGENTS.md'), null, 'files that did not exist before are removed');
  assert.equal(fs.existsSync(path.join(home, '.agents/skills/friday-recall')), false);
  assert.deepEqual(JSON.parse(read('.friday/friday.json')!).harnesses, []);
  assert.ok(read('.friday/SOUL.md'), 'memory is untouched');

  lines.length = 0;
  await cli(ctx, 'backup', 'list');
  assert.ok(lines[1]!.includes('before a restore') && lines[2]!.includes('before an install'), lines.join('\n'));
  await cli(ctx, 'backup', 'restore', '1');
  assert.equal(read('.config/devin/AGENTS.md'), installed, 'undo the restore');
  assert.ok(fs.existsSync(path.join(home, '.agents/skills/friday-recall')));
  assert.deepEqual(JSON.parse(read('.friday/friday.json')!).harnesses, ['devin', 'codex']);
});

test('backups: uninstall can be restored; only the newest backups.keep sets are kept', async () => {
  const { ctx, read, home, lines } = sandbox();
  await cli(ctx, 'init');
  const cfgFile = path.join(home, '.friday/friday.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), backups: { keep: 2 } }));
  await cli(ctx, 'install', 'copilot');
  await cli(ctx, 'uninstall', 'copilot');
  assert.equal(read('.copilot/instructions/friday.instructions.md'), null);
  await cli(ctx, 'backup', 'restore');
  assert.ok(read('.copilot/instructions/friday.instructions.md')!.includes('friday:start'));
  assert.deepEqual(JSON.parse(read('.friday/friday.json')!).harnesses, ['copilot']);
  await cli(ctx, 'backup', 'create');
  lines.length = 0;
  await cli(ctx, 'backup', 'list');
  const sets = lines.filter((l) => /^\s*\d+ {2}/.test(l));
  assert.equal(sets.length, 2, lines.join('\n'));
  assert.ok(sets[0]!.includes('made by you') && sets[1]!.includes('restore'));
  await assert.rejects(cli(ctx, 'backup', 'restore', '9'), /No backup "9"/);
});

test('~/.friday is private to its owner on macOS and Linux, including homes made before', { skip: process.platform === 'win32' }, async () => {
  const { ctx, home } = sandbox();
  await cli(ctx, 'init');
  const mode = () => fs.statSync(path.join(home, '.friday')).mode & 0o777;
  assert.equal(mode(), 0o700);
  fs.chmodSync(path.join(home, '.friday'), 0o755);
  await cli(ctx, 'recall', 'anything');
  assert.equal(mode(), 0o700);
});

test('sync lists what changed per kind, --diff shows the lines, and friday diff previews without writing', async () => {
  const { ctx, home, read } = sandbox();
  fs.mkdirSync(path.join(home, '.copilot'), { recursive: true });
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'copilot', '--no-mcp', '--no-import');
  const run2 = async (...argv: string[]) => {
    const got: string[] = [];
    await run(argv, { ...ctx, out: (l) => got.push(l) });
    return got.slice(1); // after the title
  };
  assert.deepEqual(await run2('sync'), ['  · GitHub Copilot: already up to date']);

  fs.appendFileSync(path.join(home, '.friday/RULES.md'), '- Prefer named exports.\n');
  put(path.join(home, '.friday/skills/deploy/SKILL.md'), '---\nname: deploy\ndescription: Deploy it\n---\n1. build\n2. ship\n');
  const target = read('.copilot/instructions/friday.instructions.md');
  const preview = await run2('diff');
  assert.equal(read('.copilot/instructions/friday.instructions.md'), target, 'diff writes nothing');
  assert.ok(!fs.existsSync(path.join(home, '.agents/skills/deploy')), 'diff installs no skill');
  assert.ok(preview.includes('    instructions   ~/.copilot/instructions/friday.instructions.md (+3 −0)'), preview.join('\n'));
  assert.ok(preview.includes('    skills         ~/.agents/skills: deploy added'), preview.join('\n'));
  assert.ok(preview.includes('      + - Prefer named exports.'), preview.join('\n'));
  assert.equal(preview.at(-1), '\nNothing was changed. `friday sync` applies it.');

  const applied = await run2('sync');
  assert.ok(applied.includes('    instructions   ~/.copilot/instructions/friday.instructions.md (+3 −0)'), applied.join('\n'));
  assert.ok(!applied.some((l) => l.startsWith('      + ')), 'no line diff without --diff');
  assert.ok(fs.existsSync(path.join(home, '.agents/skills/deploy/SKILL.md')));

  fs.rmSync(path.join(home, '.friday/skills/deploy'), { recursive: true });
  const removed = await run2('sync', '--diff');
  assert.ok(removed.includes('    skills         ~/.agents/skills: deploy removed'), removed.join('\n'));
  assert.deepEqual(await run2('diff'), ['  · GitHub Copilot: nothing would change', '\nEverything is up to date.']);
});

test('launcher: runs Friday with any Node, is never written over a foreign file, and goes with uninstall', { skip: process.platform === 'win32' }, async () => {
  const { launcherText, ensureLauncher, launcherPath, staleBuild, checkoutCommit } = await import('../src/app/self.js');
  const { ctx, read, lines } = sandbox();
  await cli(ctx, 'init');
  await cli(ctx, 'install', 'claude', '--no-mcp', '--no-import');
  const file = launcherPath(ctx);
  assert.ok(read('.local/bin/friday')!.includes('friday launcher'));
  assert.ok(lines.some((l) => l.includes('export PATH="$HOME/.local/bin:$PATH"')), 'says how to put it on PATH');
  // The Node it was written with is gone: it falls back to node on PATH.
  fs.writeFileSync(file, launcherText(ctx, '/nowhere/node'), { mode: 0o755 });
  const r = spawnSync(file, ['--version'], { encoding: 'utf8', env: { ...process.env, PATH: path.dirname(process.execPath) } });
  assert.match(r.stdout, /^friday \d+\.\d+\.\d+/, r.stderr);
  assert.ok((await runOut(ctx, 'files')).some((l) => l.includes('launcher')));

  await cli(ctx, 'uninstall', '--all');
  assert.equal(fs.existsSync(file), false, 'removed with the last tool');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '#!/bin/sh\necho mine\n');
  assert.equal(ensureLauncher(ctx).status, 'foreign');
  assert.equal(read('.local/bin/friday'), '#!/bin/sh\necho mine\n');

  // Version: the branch and commit of the build, and a note when the checkout moved on.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-src-'));
  put(path.join(root, 'dist/src/build.json'), JSON.stringify({ version: '9.9.9', commit: 'aaaaaaa', branch: 'main' }));
  put(path.join(root, '.git/HEAD'), 'ref: refs/heads/main\n');
  put(path.join(root, '.git/refs/heads/main'), 'bbbbbbbbbbbbbbbb\n');
  assert.equal(checkoutCommit(root), 'bbbbbbb');
  assert.match(staleBuild(ctx, root) ?? '', /from aaaaaaa, but .* is at bbbbbbb now\. `friday update` builds it/);
});
