// How well Friday finds a note, measured the same way every time: `npm run build && node scripts/bench-recall.mjs`.
//
// The notes and questions in test/recall are made up, and each part was written without seeing the others: one writer
// made the notes and the questions (most of them sharing no word with the note that answers them), another saw only the
// questions and wrote the searches an AI would send, a third saw only the notes and wrote the other words it would save
// with each. Tune on dev.json; held.json is for the number you report, and nothing should be changed to please it.
//
// It calls no model and touches no real memory: every run is in a folder of its own. Options: a set's name
// (dev, held), --build <dist folder> to measure another build, --misses to list what wasn't found.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const build = path.resolve(opt('--build') ?? path.join(root, 'dist'));
const sets = args.filter((a) => a === 'dev' || a === 'held');
// Builds from before 0.11.2 have all files in one folder.
const fileOf = (f) => [f, path.basename(f)].map((x) => path.join(build, 'src', x)).find((x) => fs.existsSync(x));
const load = (f) => import(pathToFileURL(fileOf(f)).href);
const { run } = await load('cli.js');
const { createCtx } = await load('lib/context.js');
const { runHook } = await load('install/hooks.js');
const { loadConfig } = await load('home/config.js');
// A build from before other words could be saved with a note doesn't get them.
const knowsAlso = fs.readFileSync(fileOf('memory/memory.js'), 'utf8').includes('(also: ');

const now = () => new Date(2026, 11, 7, 9, 30);

async function home(set, { also }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-bench-'));
  const lines = [];
  const ctx = createCtx({ home: dir, env: { PATH: '' }, platform: 'linux', out: (l) => lines.push(l), now, interactive: false, cwd: dir, ancestors: () => [], detach: () => {} });
  await run(['init'], ctx);
  const days = {};
  for (const n of set.notes) (days[n.date] ??= []).push(`- 09:00 [claude · ${n.project}] ${n.text}${also && n.also ? ` (also: ${n.also})` : ''}`);
  const journal = path.join(dir, '.friday', 'memory', 'journal');
  fs.mkdirSync(journal, { recursive: true });
  for (const [d, l] of Object.entries(days)) fs.writeFileSync(path.join(journal, `${d}.md`), `# ${d}\n\n${l.join('\n')}\n`);
  lines.length = 0;
  return { dir, ctx, lines };
}

const pct = (n, of) => `${String(Math.round((100 * n) / of)).padStart(3)}%`;
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const strip = (s) => s.replace(/\s+/g, ' ');

async function recallWith(h, words) {
  h.lines.length = 0;
  const t = performance.now();
  await run(['recall', ...words], h.ctx);
  return { ms: performance.now() - t, lines: h.lines.filter((l) => /\.md:\d+/.test(l)), chars: h.lines.join('\n').length };
}

/** Where the answer stands among the lines recall printed, from 1; 0 when it isn't there. */
const place = (lines, notes) => 1 + lines.findIndex((l) => notes.some((n) => strip(l).includes(strip(n.text).slice(0, 60))));

async function questions(name, set, label, h, ask) {
  const byId = new Map(set.notes.map((n) => [n.id, n]));
  const out = { reworded: [], same: [], nothing: [] };
  const chars = [];
  const ms = [];
  const misses = [];
  for (const q of set.questions) {
    const r = await recallWith(h, ask(q));
    chars.push(r.chars);
    ms.push(r.ms);
    if (q.kind === 'nothing') out.nothing.push(r.lines.length);
    else {
      const p = place(r.lines, q.answers.map((a) => byId.get(a)));
      out[q.kind].push(p);
      if (!p || p > 5) misses.push(`${q.id} ${p || '-'}  ${ask(q).join(' | ')}  →  ${byId.get(q.answers[0]).text}`);
    }
  }
  const at = (xs, k) => pct(xs.filter((p) => p > 0 && p <= k).length, xs.length);
  console.log(`  ${label.padEnd(46)} reworded: 1st ${at(out.reworded, 1)}  top 5 ${at(out.reworded, 5)}  shown ${at(out.reworded, 99)}   same words: 1st ${at(out.same, 1)}  top 5 ${at(out.same, 5)}   no answer: ${pct(out.nothing.filter((n) => !n).length, out.nothing.length)} stay empty, ${mean(out.nothing).toFixed(1)} lines   ${Math.round(mean(chars))} characters, ${mean(ms).toFixed(0)} ms`);
  if (args.includes('--misses')) for (const m of misses) console.log(`      ${m}`);
}

/** What the first message of a chat brings in by itself. */
async function prompts(set, label, h) {
  const byId = new Map(set.notes.map((n) => [n.id, n]));
  const cfg = loadConfig(h.ctx);
  let hit = 0;
  let loud = 0;
  const chars = { relevant: [], unrelated: [] };
  const ms = [];
  const wrong = [];
  for (const p of set.prompts) {
    // A chat that has started: its start notes are in, so what comes now is for this message.
    runHook(h.ctx, cfg, 'start', 'claude', { session_id: p.id, cwd: h.dir });
    const t = performance.now();
    const raw = runHook(h.ctx, cfg, 'prompt', 'claude', { session_id: p.id, cwd: h.dir, prompt: p.text });
    ms.push(performance.now() - t);
    const text = raw ? JSON.parse(raw).hookSpecificOutput.additionalContext : '';
    chars[p.kind].push(text.length);
    if (p.kind === 'relevant') {
      const ok = p.answers.some((a) => strip(text).includes(strip(byId.get(a).text).slice(0, 60)));
      if (ok) hit++;
      else wrong.push(`${p.id} missed  ${p.text.slice(0, 160)}  →  ${byId.get(p.answers[0]).text}`);
    } else if (text) {
      loud++;
      wrong.push(`${p.id} not wanted  ${p.text.slice(0, 160)}  →  ${text.split('\n').slice(1).join(' / ').slice(0, 300)}`);
    }
  }
  const n = (k) => set.prompts.filter((p) => p.kind === k).length;
  console.log(`  ${label.padEnd(46)} a note that helps came in ${pct(hit, n('relevant'))} of the time (${Math.round(mean(chars.relevant))} characters); something came in for ${pct(loud, n('unrelated'))} of the messages no note helps (${Math.round(mean(chars.unrelated))} characters)   ${mean(ms).toFixed(0)} ms`);
  if (args.includes('--misses')) for (const w of wrong) console.log(`      ${w}`);
}

for (const name of sets.length ? sets : ['dev', 'held']) {
  const set = JSON.parse(fs.readFileSync(path.join(root, 'test', 'recall', `${name}.json`), 'utf8'));
  console.log(`\n${name}: ${set.notes.length} notes, ${set.questions.length} questions, ${set.prompts.length} first messages`);
  const plain = await home(set, { also: false });
  await questions(name, set, 'The question as typed', plain, (q) => [q.text]);
  await questions(name, set, 'Its keywords', plain, (q) => [q.wordings[0]]);
  await questions(name, set, 'Three wordings', plain, (q) => q.wordings);
  await prompts(set, 'First message', plain);
  if (knowsAlso) {
    const rich = await home(set, { also: true });
    await questions(name, set, 'Other words saved: its keywords', rich, (q) => [q.wordings[0]]);
    await questions(name, set, 'Other words saved: three wordings', rich, (q) => q.wordings);
    await prompts(set, 'Other words saved: first message', rich);
    fs.rmSync(rich.dir, { recursive: true, force: true });
  }
  fs.rmSync(plain.dir, { recursive: true, force: true });
}
