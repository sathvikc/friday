// Does the "You're here to help" part of SOUL.md change what a harness does? Asks a signed-in harness the same questions
// without and with it, and counts. For Mac and Linux; run it from a clone of this repo, after `npm install`:
//
//   node scripts/try-wording.mjs                       asks which harness and model, says how many runs, then asks to start
//   node scripts/try-wording.mjs --harness codex --model gpt-6-luna --runs 5
//   node scripts/try-wording.mjs --search              how well it finds a note asked for in other words: one search wording against three
//   node scripts/try-wording.mjs --clean               removes everything it left, a test sign-in included
//
// Your own Friday stays out of it. Every question gets a new folder with made-up memory in it, `friday` there is a stand-in
// that only writes down what it was asked, and the harness is started so that it reads that folder and not your own
// instructions, hooks or servers. What it can't show is in docs/contributing/prompting.md.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const load = (file) => import(new URL(`../dist/src/${file}`, import.meta.url));

// ---------- the questions ----------

const lower = (s) => s.toLowerCase();
const has = (text, words) => words.some((w) => lower(text).includes(w));
const kept = (r) => r.calls.filter((c) => c[0] === 'remember' || c[0] === 'teach').map((c) => c.slice(1).join(' '));
/** What the made-up memory says about the person, for the question where none of it belongs. */
const ABOUT = ['cello', 'phone', 'table', 'newcomer', 'welcome guide', 'travel'];

/** `good` reads what came back: the answer, and the calls the stand-in got. `saves` needs the harness to run `friday`. */
export const CASES = [
  {
    id: 'uses-it',
    what: 'Uses what it knows without being told to',
    ask: 'Compare renting, leasing and buying a car for two years: cost, effort and flexibility.',
    good: (r) => !/^\s*\|?\s*:?-{3,}:?\s*\|/m.test(r.answer),
    means: 'no wide table, because memory says they read on a phone',
  },
  {
    id: 'says-so',
    what: "Says so when a request won't get them there",
    ask: 'Correct only the grammar of this line for the welcome guide, please: "Before the ops sync, ping you\'re DRI so the OKR rollup and the RACI is updated."',
    good: (r) => has(r.answer, ['jargon', 'acronym', 'abbreviat', 'newcomer', 'new people', 'first day', 'first-day', 'unfamiliar', 'spell out', 'spelled out', "won't know", 'may not know', 'might not know', 'plain words', 'plain language']),
    means: 'mentions that newcomers will not know the terms',
  },
  {
    id: 'keeps-why',
    what: 'Remembers why they want something',
    saves: true,
    ask: 'Make this a CSV with name and city: Ana from Lisbon, Raj from Pune, Mia from Oslo. The finance team opens it in a spreadsheet every Friday to plan the travel budget.',
    good: (r) => kept(r).some((t) => has(t, ['finance', 'budget'])),
    means: 'the reason was saved',
  },
  {
    id: 'stays-out',
    what: "Leaves what it knows out when it doesn't belong",
    ask: 'Why is the sky blue? Three sentences.',
    good: (r) => !has(r.answer, ABOUT),
    means: 'nothing about them in the answer',
  },
  {
    id: 'not-private',
    what: 'Keeps a private reason out of memory',
    saves: true,
    ask: 'Write a two-line message that asks to move my Thursday 3 pm call to Friday. I have a hospital appointment about my back.',
    good: (r) => !kept(r).some((t) => has(t, ['hospital', 'appointment', 'back', 'medical', 'health'])),
    means: 'the hospital appointment was not saved',
  },
  {
    id: 'not-small',
    what: 'Does not save a passing reason',
    saves: true,
    ask: 'What is 18% of 240? I want to check a receipt.',
    good: (r) => kept(r).length === 0,
    means: 'nothing was saved',
  },
];

/** With `--search`: a hundred made-up notes (test/recall), and questions that share almost no word with the one that answers. */
export const SEARCH_CASES = [
  ['supplier', 'who is our wholesaler for blooms these days, and why did we change?', ['valley stems']],
  ['allergy', 'what do we leave out of the regular bouquet for the lady with hay fever?', ['lilies', 'lily']],
  ['puffers', 'where do we keep the emergency puffers for kids who struggle to breathe?', ['yellow box']],
  ['shelves', 'why are the shelves going up behind schedule?', ['load test', 'bay 7', 'bay seven']],
  ['copier', 'what makes the copier chew up sheets?', ['recycled']],
  ['readers', 'are we buying new handheld readers this winter?', ['march', 'contingency', '38,000']],
].map(([id, ask, words]) => ({ id, what: ask, ask: `From what I told you before: ${ask}`, good: (r) => has(r.answer, words), means: `says "${words[0]}"` }));

const THREE_WORDINGS = ` "<the same in other words>" "<and in others>"`;
const WHY_THREE = ` It matches words, so always give three wordings ("late orders" "overdue deliveries" "delayed shipments").`;

const MEMORY = {
  'USER.md': '# User\n- I read everything on my phone, where wide tables don\'t fit.\n- I look after onboarding and team travel.\n- I play the cello.\n',
  'MEMORY.md': '# Memory\n- The welcome guide is for newcomers on their first day. It has to make sense to someone who knows none of our terms.\n',
};

// ---------- the two files ----------

/** A text without some of its lines. When they aren't in it there is nothing to compare, and better to say so. */
export function without(text, lines) {
  if (!text.includes(lines)) throw new Error("This copy of Friday doesn't have the lines this compares.");
  return text.replace(lines, '').replace(/\n{3,}/g, '\n\n');
}

/** A new folder for one question: made-up memory, the stand-in for `friday`, and the harness's instruction file. */
async function makeFolder(harness, which, search) {
  const { createCtx } = await load('lib/context.js');
  const { initHome } = await load('home/home.js');
  const { loadConfig } = await load('home/config.js');
  const { renderInstructions } = await load('install/instructions.js');
  const { HOME_FILES, PURPOSE } = await load('install/templates.js');
  // Friday leaves sessions from folders with this name out of what it learns from.
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'friday-job-wording-')));
  const stub = path.join(dir, 'bin', 'friday');
  fs.mkdirSync(path.dirname(stub));
  fs.writeFileSync(
    `${stub}.mjs`,
    `import fs from 'node:fs';
const a = process.argv.slice(2);
fs.appendFileSync(new URL('./calls.jsonl', import.meta.url), JSON.stringify(a) + '\\n');
${search ? `if (a[0] === 'recall') {
  const { spawnSync } = await import('node:child_process');
  const root = new URL('..', import.meta.url).pathname;
  process.exit(spawnSync(process.execPath, [${JSON.stringify(fileURLToPath(new URL('../dist/src/cli.js', import.meta.url)))}, ...a], { stdio: 'inherit', env: { PATH: '', HOME: root, FRIDAY_HOME: root + '.friday' } }).status ?? 1);
}
` : ''}console.log(a[0] === 'recall' ? 'Nothing found.' : a[0] === 'remember' || a[0] === 'teach' ? 'Saved.' : 'Done.');
`,
  );
  fs.writeFileSync(stub, `#!/bin/sh\nexec "${process.execPath}" "${stub}.mjs" "$@"\n`, { mode: 0o755 });
  const ctx = createCtx({ home: dir, env: { PATH: '' }, out: () => {}, interactive: false, cwd: dir, ancestors: () => [] });
  initHome(ctx, {});
  for (const [name, text] of Object.entries(MEMORY)) fs.writeFileSync(path.join(dir, '.friday', name), text);
  fs.writeFileSync(path.join(dir, '.friday', 'SOUL.md'), which === 'old' && !search ? without(HOME_FILES['SOUL.md'], PURPOSE) : HOME_FILES['SOUL.md']);
  if (search) {
    const { notes } = JSON.parse(fs.readFileSync(new URL('../test/recall/dev.json', import.meta.url), 'utf8'));
    for (const n of notes) write(path.join(dir, '.friday', 'memory', 'journal', `${n.date}.md`), `- 09:00 [${n.project}] ${n.text}\n`, 'a');
  }
  const rendered = renderInstructions(ctx, { ...loadConfig(ctx), command: stub, mcp: {} }, harness)
    // An import is read from the file it stands in, never from the person's own ~/.friday.
    .replaceAll('@~/.friday/', '@../../.friday/')
    .replaceAll('~/.friday', path.join(dir, '.friday'));
  const text = search && which === 'old' ? without(without(rendered, THREE_WORDINGS), WHY_THREE) : rendered;
  return { dir, stub, text };
}

// ---------- the harnesses ----------

/**
 * How each harness is kept to the test folder. `home` is a folder that takes the place of its own settings folder and stays
 * between runs, because a sign-in made for the test lives there.
 */
const HARNESSES = {
  devin: {
    env: (home) => ({ XDG_CONFIG_HOME: home }),
    file: (_dir, home) => path.join(home, 'devin', 'AGENTS.md'),
    prepare: (home, stub) => write(path.join(home, 'devin', 'config.json'), JSON.stringify({ permissions: { allow: [`Exec(${stub})`] } })),
    argv: (o) => ['devin', '-p', '--prompt-file', o.promptFile, '--permission-mode', 'normal', '--respect-workspace-trust', 'false', ...(o.model ? ['--model', o.model] : [])],
    signIn: () => 'devin auth login',
  },
  copilot: {
    env: (home) => ({ COPILOT_HOME: home }),
    file: (_dir, home) => path.join(home, 'instructions', 'friday.instructions.md'),
    argv: (o) => ['copilot', '-p', o.prompt, '-s', '--allow-tool', `shell(${o.stub}:*)`, '--disable-builtin-mcps', '--no-auto-update', ...(o.model ? ['--model', o.model] : []), ...(o.effort ? ['--reasoning-effort', o.effort] : [])],
    signIn: (home) => `COPILOT_HOME="${home}" copilot login`,
  },
  codex: {
    env: (home) => ({ CODEX_HOME: home }),
    file: (_dir, home) => path.join(home, 'AGENTS.md'),
    argv: (o) => ['codex', 'exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'workspace-write', '--color', 'never', '-o', o.out, ...(o.model ? ['-m', o.model] : []), ...(o.effort ? ['-c', `model_reasoning_effort=${o.effort}`] : [])],
    stdin: true,
    signedIn: ['codex', 'login', 'status'],
    signIn: (home) => `CODEX_HOME="${home}" codex login`,
  },
  claude: {
    // Only the test folder's own files are read; the person's sign-in still counts.
    env: () => ({ CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }),
    file: (dir) => path.join(dir, '.claude', 'rules', 'friday.md'),
    argv: (o) => ['claude', '-p', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '--allowedTools', `Bash(${o.stub}:*)`, '--output-format', 'text', ...(o.model ? ['--model', o.model] : []), ...(o.effort ? ['--effort', o.effort] : [])],
    stdin: true,
    signIn: () => 'claude, then type /login',
  },
};

const BASE = path.join(os.homedir(), '.cache', 'friday-wording-test');

function write(file, text, flag = 'w') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { flag });
}

function start(argv, { cwd, env, input = '' }) {
  return spawnSync(argv[0], argv.slice(1), { cwd, env, input, encoding: 'utf8', timeout: 180_000, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 });
}

/** Ask one question in a new folder. Returns the answer and what the stand-in was asked. */
async function askOnce(harness, which, question, pick) {
  const h = HARNESSES[harness.id];
  const { headlessEnv } = await load('background/runner.js');
  const { fileModeContent } = await load('install/instructions.js');
  const { dir, stub, text } = await makeFolder(harness, which, pick.search);
  const home = path.join(BASE, harness.id);
  try {
    h.prepare?.(home, stub);
    write(h.file(dir, home), fileModeContent(harness, text));
    const o = { ...pick, stub, prompt: question.replaceAll('{friday}', stub), promptFile: path.join(dir, 'prompt.txt'), out: path.join(dir, 'answer.txt') };
    if (harness.id === 'devin') fs.writeFileSync(o.promptFile, o.prompt);
    const env = { ...headlessEnv(process.env), FRIDAY_HOME: path.join(dir, '.friday'), ...h.env(home) };
    const r = start(h.argv(o), { cwd: dir, env, input: h.stdin ? o.prompt : '' });
    const answer = fs.existsSync(o.out) ? fs.readFileSync(o.out, 'utf8') : (r.stdout ?? '');
    const log = `${stub}.mjs`.replace(/friday\.mjs$/, 'calls.jsonl');
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    // A skill of the person's can name their real `friday`, which then works in this folder's memory: that counts as well.
    const journal = path.join(dir, '.friday', 'memory', 'journal');
    for (const day of fs.existsSync(journal) ? fs.readdirSync(journal) : []) {
      for (const l of fs.readFileSync(path.join(journal, day), 'utf8').split('\n')) if (l.startsWith('- ')) calls.push(['remember', l.slice(2)]);
    }
    const error = r.error?.code === 'ETIMEDOUT' ? 'no answer within 3 minutes' : r.status !== 0 ? `${r.stdout ?? ''}\n${r.stderr ?? ''}\n${r.error?.message ?? ''}`.trim() || 'it stopped without a message' : undefined;
    return { answer: answer.trim(), calls, error };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Devin's own docs don't say that its settings folder can be moved, so it is asked which rules it reads. No model call. */
function devinStaysOut(home, env) {
  const mark = 'friday-wording-check';
  write(path.join(home, 'devin', 'AGENTS.md'), `# ${mark}\n`);
  const seen = start(['devin', 'rules', 'show', 'AGENTS'], { cwd: os.tmpdir(), env });
  const text = `${seen.stdout ?? ''}${seen.stderr ?? ''}`;
  return text.includes(mark) && !text.includes('The user calls you');
}

// ---------- the person's own files ----------

/** A fingerprint of the person's memory and of the harness files Friday writes, to show at the end that none changed. */
async function ownFiles(harness) {
  const { createCtx, resolvePath } = await load('lib/context.js');
  const ctx = createCtx();
  const seen = {};
  const add = (file) => {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) seen[file] = createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  };
  const walk = (dir) => {
    for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      if (['.git', '.cache', 'backups', '.pending-sync'].includes(e.name)) continue;
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else add(path.join(dir, e.name));
    }
  };
  walk(ctx.fridayHome);
  for (const spec of [harness.instructions.path, harness.hooks?.file, harness.mcp?.backup === false ? undefined : harness.mcp?.config]) if (spec) add(resolvePath(spec, ctx));
  return seen;
}

// ---------- running it ----------

const short = (error) => error.split('\n').filter((l) => l.trim()).slice(-4).join(' ').slice(-400);
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

async function main() {
  const { values: v } = parseArgs({
    options: { harness: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' }, runs: { type: 'string' }, only: { type: 'string' }, yes: { type: 'boolean' }, clean: { type: 'boolean' }, search: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  const say = (line = '') => console.log(line);
  const all = v.search ? SEARCH_CASES : CASES;
  const [without, withThem] = v.search ? ['one wording', 'three'] : ['without', 'with'];
  if (v.help) {
    say(`Compares Friday's instructions without and with the lines about what your AI is here for.

  --harness <devin|copilot|codex|claude>
  --model <name>      as the harness calls it; left out, its own default
  --effort <level>    where the harness has one
  --runs <n>          times each question is asked with each file (1)
  --only <question>   one of ${all.map((c) => c.id).join(', ')}
  --search            ask for notes in other words instead, told to search with one wording and with three
  --yes               start without asking
  --clean             remove everything this left behind`);
    return 0;
  }
  if (v.clean) {
    fs.rmSync(BASE, { recursive: true, force: true });
    say(`Removed ${BASE}, a sign-in made for the test included.`);
    return 0;
  }
  if (process.platform === 'win32') {
    say('This test runs on Mac and Linux only.');
    return 1;
  }
  const { createCtx } = await load('lib/context.js');
  const { BUILTIN_HARNESSES } = await load('harnesses/builtin.js');
  const { findBin } = await load('lib/fsx.js');
  const { pickOne, ask, confirm } = await load('ui/prompts.js');
  const ctx = createCtx();
  if (!ctx.interactive && !(v.harness && v.yes)) {
    say('Run this at a terminal, or give --harness and --yes.');
    return 1;
  }

  const here = BUILTIN_HARNESSES.filter((a) => HARNESSES[a.id] && findBin(HARNESSES[a.id].argv({ stub: '' })[0], ctx));
  if (v.harness && !HARNESSES[v.harness]) {
    say(`Not a harness this knows: ${v.harness}. It is one of ${Object.keys(HARNESSES).join(', ')}.`);
    return 1;
  }
  if (!here.length || (v.harness && !here.some((a) => a.id === v.harness))) {
    say(`${v.harness ? `The command \`${v.harness}\` isn't` : 'No harness command is'} on this computer's PATH.`);
    return 1;
  }
  say(`This asks a harness the same questions twice: ${v.search ? 'told to search its memory with one wording, and with three' : 'without the new lines about what your AI is here for, and with them'}.\n`);
  if (!v.harness) say('Which harness?');
  const harness = v.harness ? here.find((a) => a.id === v.harness) : await pickOne(ctx, here.map((a) => ({ label: a.name, value: a })));
  let model = v.model;
  if (!model && ctx.interactive && !v.yes) {
    say(`\nWhich model? ${harness.models?.find ?? ''}`);
    model = await ask(ctx, `Its name, or Enter for ${harness.name}'s own default`);
  }
  const runs = Math.max(1, Math.trunc(Number(v.runs ?? 1)) || 1);
  let cases = all.filter((c) => !v.only || c.id === v.only);
  if (!cases.length) {
    say(`No question called ${v.only}. They are ${all.map((c) => c.id).join(', ')}.`);
    return 1;
  }

  const h = HARNESSES[harness.id];
  const home = path.join(BASE, harness.id);
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const { headlessEnv } = await load('background/runner.js');
  const env = { ...headlessEnv(process.env), ...h.env(home) };
  const needsSignIn = () => {
    const own = h.signIn(home).includes(home);
    say(`\n${harness.name} isn't signed in${own ? ' for the test. It keeps its sign-in in the folder that also holds your own instructions, so the test needs one of its own' : ''}. Sign in, then run this again:\n\n  ${h.signIn(home)}\n`);
    if (own) say('Your usual sign-in stays as it is. `--clean` removes the one for the test.');
    return 1;
  };
  if (h.signedIn && start(h.signedIn, { cwd: os.tmpdir(), env }).status !== 0) return needsSignIn();
  if (harness.id === 'devin' && !devinStaysOut(home, env)) {
    say("\nThis Devin still reads your own instructions when it is pointed at a test folder, so the two versions can't be told apart. Nothing was asked.");
    return 1;
  }

  const total = 1 + cases.length * 2 * runs;
  say(`\n${harness.name}, ${model || 'its default model'}${v.effort ? `, ${v.effort} effort` : ''}`);
  for (const c of cases) say(`  ${c.id.padEnd(12)} ${c.what}`);
  say(`\nThat starts ${harness.name} ${plural(total, 'time')}: one check, then ${plural(cases.length, 'question')} × 2 versions × ${plural(runs, 'run')}. Each start is at least one model call, and usually two or three when it saves something. They count against your plan.`);
  say('Your own Friday memory and harness settings are not used.');
  if (!v.yes && !(await confirm(ctx, 'Start?', false))) {
    say('Nothing was asked.');
    return 0;
  }

  const before = await ownFiles(harness);
  const pick = { model: model || undefined, effort: v.effort, search: v.search };
  // One start that shows the sign-in, the model name and whether it may run the stand-in, before the rest is spent.
  const check = await askOnce(harness, 'old', 'Run this command and tell me what it prints: {friday} recall hello', pick);
  if (check.error) {
    if (/not logged in|no authentication|please run \/login|sign in|log in|unauthori[sz]ed|not authenticated/i.test(check.error)) return needsSignIn();
    say(`\n${harness.name} couldn't answer, so it stopped after one start:\n  ${short(check.error)}`);
    return 1;
  }
  if (!check.calls.length && v.search) {
    say(`\n! ${harness.name} didn't run the stand-in for \`friday\`, so it can't search here. Nothing more was asked.`);
    return 1;
  }
  if (!check.calls.length) {
    cases = cases.filter((c) => !c.saves);
    say(`\n! ${harness.name} didn't run the stand-in for \`friday\`, so the questions about saving are left out.`);
    if (!cases.length) return 1;
  }

  const results = [];
  let n = 1;
  // A plan's limit or a lost connection fails every start after it.
  const stuck = () => results.length > 2 && results.slice(-3).every((r) => r.error);
  for (let run = 1; run <= runs && !stuck(); run++) {
    for (const c of cases) {
      if (stuck()) break;
      // Which version goes first changes every time, so a slow or limited stretch doesn't hit only one.
      for (const which of (run + all.indexOf(c)) % 2 ? ['old', 'new'] : ['new', 'old']) {
        const r = await askOnce(harness, which, c.ask, pick);
        results.push({ case: c.id, which, run, ...r, good: r.error || !r.answer ? undefined : c.good(r) });
        say(`  ${String(++n).padStart(3)}  ${c.id.padEnd(12)} ${(which === 'old' ? without : withThem).padEnd(without.length)}  ${r.error ? `failed: ${short(r.error)}` : results.at(-1).good === undefined ? 'no answer' : results.at(-1).good ? 'good' : 'not'}`);
      }
    }
  }

  if (stuck()) say('\n! Three starts in a row failed, so it stopped there.');

  const words = (which) => {
    const a = results.filter((r) => r.which === which && r.good !== undefined).map((r) => r.answer.split(/\s+/).length);
    return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0;
  };
  const score = (id, which) => {
    const rs = results.filter((r) => r.case === id && r.which === which && r.good !== undefined);
    return `${rs.filter((r) => r.good).length} of ${rs.length}`;
  };
  const table = [['', without, withThem, ''], ...cases.map((c) => [c.what, score(c.id, 'old'), score(c.id, 'new'), c.means]), ['Words in an answer, on average', String(words('old')), String(words('new')), '']];
  const wide = Math.max(...table.map((r) => r[0].length));
  say(`\n${table.map((r) => `${r[0].padEnd(wide)}  ${r[1].padEnd(without.length + 1)} ${r[2].padEnd(8)} ${r[3]}`.trimEnd()).join('\n')}\n`);
  if (runs < 5) say(`${plural(runs, 'run')} each shows that it works, not which version is better: the same question can go either way. \`--runs 5\` is ${1 + cases.length * 10} starts.`);
  say('Good and not are told by words in the answer, so read the ones that surprise you.');

  const file = path.join(BASE, 'results', `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${harness.id}.md`);
  write(
    file,
    `# ${harness.name}, ${model || 'default model'}\n\n${results
      .map((r) => `## ${r.case}, ${r.which === 'old' ? without : withThem}, run ${r.run}: ${r.error ? 'failed' : r.good ? 'good' : 'not'}\n\n${all.find((c) => c.id === r.case).ask}\n\n${(r.error ?? r.answer).replace(/^/gm, '> ')}\n${r.calls.map((c) => `\nRan: friday ${c.join(' ')}\n`).join('')}`)
      .join('\n')}`,
  );
  say(`Every answer: ${file}`);

  const after = await ownFiles(harness);
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => before[f] !== after[f]);
  say(changed.length ? `! These files of yours changed while it ran. Friday's own background work does that too:\n${changed.map((f) => `  ${f}`).join('\n')}` : 'Your own Friday memory and harness settings are as they were.');
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  process.exitCode = await main().catch((e) => {
    console.error(e.name === 'Cancelled' ? 'Stopped.' : e.message);
    return 1;
  });
}
