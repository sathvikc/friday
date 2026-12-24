// Draws the pictures in docs/images from the real CLI: `npm run build && node scripts/pictures.mjs`.
//
// Friday runs in a throwaway home with made-up notes, chats and answers, and what it prints becomes SVG: small,
// sharp at any size, and the same on every computer. `setup.svg` moves; the others stand still. Only `idea-*.svg`
// is drawn by hand, below, because it shows three harnesses and none is signed in here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { run } = await import(new URL('../dist/src/cli.js', import.meta.url));
const { createCtx } = await import(new URL('../dist/src/lib/context.js', import.meta.url));
const NAME = 'Friday';
let cols = 88;

// ---------- a terminal small enough to read ----------

/** Keeps what is on screen as rows of cells, for the few codes Friday prints: color, line up, erase. */
class Screen {
  rows = [[]];
  y = 0;
  x = 0;
  style = '';
  write(text) {
    for (const [t] of text.matchAll(/\x1b\[\??[\d;]*[A-Za-z]|[\s\S]/gu)) {
      if (t === '\n') this.move(this.y + 1, 0);
      else if (t === '\r') this.x = 0;
      else if (!t.startsWith('\x1b')) {
        if (this.x === cols) this.move(this.y + 1, 0);
        this.rows[this.y][this.x++] = { t, style: this.style };
      }
      else this.code(t);
    }
  }
  move(y, x) {
    this.y = Math.max(0, y);
    this.x = x;
    while (this.rows.length <= this.y) this.rows.push([]);
  }
  code(t) {
    const n = parseInt(t.slice(2), 10) || 0;
    if (t.endsWith('A')) this.y = Math.max(0, this.y - n);
    else if (t.endsWith('K')) this.rows[this.y] = [];
    else if (t.endsWith('J')) this.rows.length = this.y + 1, this.rows[this.y] = [];
    else if (t.endsWith('m')) this.style = { 1: 'b', 2: 'd', 31: 'r', 32: 'g', 33: 'y', 36: 'c' }[n] ?? '';
  }
  /** Each line as runs of one style, `[column, style, text]`. Symbols stand alone, since fonts disagree on their width. */
  lines() {
    return this.rows.map((row) => {
      const runs = [];
      for (let x = 0; x < row.length; x++) {
        const { t, style } = row[x] ?? { t: ' ', style: '' };
        const last = runs.at(-1);
        const plain = /[ -~]/.test(t);
        if (last && plain && last.plain && last.style === style) last.text += t;
        else runs.push({ x, style, text: t, plain });
      }
      return runs.filter((r) => r.text.trim());
    });
  }
}

const COLORS = { bg: '#0d1117', edge: '#3d444d', text: '#d1d7e0', b: '#ffffff', d: '#8b949e', r: '#ff7b72', g: '#56d364', y: '#e3b341', c: '#76e3ea' };
const FONT = "ui-monospace,SFMono-Regular,Menlo,Consolas,'DejaVu Sans Mono','Liberation Mono',monospace";
const W = 8.4;
const H = 20;
const PAD = 20;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const drawLine = (runs) =>
  runs.map((r) => {
    const lead = r.text.length - r.text.trimStart().length;
    const text = r.text.trim();
    const fit = text.length > 1 ? ` textLength="${(text.length * W).toFixed(1)}"` : '';
    return `<tspan x="${((r.x + lead) * W + PAD).toFixed(1)}"${fit}${r.style ? ` class="${r.style}"` : ''}>${esc(text)}</tspan>`;
  }).join('');

/** `frames`: `{ lines, ms }`. One frame is a still picture; more are played in a loop, and the last one stays for people who turned motion off. */
function svg(title, frames) {
  const rows = Math.max(...frames.map((f) => f.lines.length));
  const width = Math.round(cols * W + PAD * 2);
  const height = rows * H + PAD * 2 - 4;
  const ids = new Map();
  const id = (l) => ids.get(l) ?? ids.set(l, `l${ids.size}`).get(l);
  const drawn = frames.map((f) => f.lines.map((l, i) => [drawLine(l), i]).filter(([l]) => l).map(([l, i]) => `<use href="#${id(l)}" y="${i * H}"/>`).join(''));
  const total = frames.reduce((n, f) => n + f.ms, 0);
  let at = 0;
  const pct = () => `${((at / total) * 100).toFixed(2)}%`;
  const play = frames.length < 2 ? '' : frames.map((f, i) => {
    const from = pct();
    at += f.ms;
    return `@keyframes f${i}{0%{visibility:${i ? 'hidden' : 'visible'}}${i ? `${from}{visibility:visible}` : ''}${pct()}{visibility:hidden}}#f${i}{animation:f${i} ${(total / 1000).toFixed(1)}s step-end infinite}`;
  }).join('') + `.f{visibility:hidden}@media (prefers-reduced-motion:reduce){.f{animation:none!important}#f${frames.length - 1}{visibility:visible}}`;
  const css = `text{font:14px ${FONT};fill:${COLORS.text};white-space:pre}${['b', 'd', 'r', 'g', 'y', 'c'].map((k) => `.${k}{fill:${COLORS[k]}}`).join('')}.b{font-weight:600}${play}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"><title>${esc(title)}</title><style>${css}</style>
<rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="10" fill="${COLORS.bg}" stroke="${COLORS.edge}"/>
<defs>${[...ids].map(([l, i]) => `<text id="${i}" y="${PAD + 11}">${l}</text>`).join('\n')}</defs>
${drawn.map((g, i) => `<g class="f" id="f${i}">${g}</g>`).join('\n')}
</svg>
`;
}

function save(file, body) {
  fs.writeFileSync(path.join(root, 'docs', 'images', file), body);
  console.log(`docs/images/${file}  ${Math.ceil(body.length / 1024)} KB`);
}

// ---------- running Friday with somebody at the keyboard ----------

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pictures-'));
process.on('exit', () => fs.rmSync(home, { recursive: true, force: true }));
const at = (day, hour = 10, min = 5) => () => new Date(2026, 11, day, hour, min);
const put = (file, body) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), body);
};

let screen = new Screen();
let onWrite = () => {};
const write = (t) => {
  screen.write(t);
  onWrite();
};

/** `keys`: what the person presses, one entry per question: text to type, or an array of single keys for a list. */
async function friday(argv, { now = at(17), cwd = home, keys = [], quiet = false, tick = () => {} } = {}) {
  const answers = [...keys];
  const show = quiet ? () => {} : write;
  const stdin = Object.assign(Object.create(null), {
    setRawMode() {}, setEncoding() {}, resume() {}, pause() {}, off() {},
    on: (_event, press) => void (async () => {
      tick('question');
      for (const key of [...(answers.shift() ?? []), '\r']) {
        await new Promise((r) => setImmediate(r));
        press(key);
        tick('key');
      }
    })(),
  });
  const real = [Object.getOwnPropertyDescriptor(process, 'stdin'), process.stdout.write];
  Object.defineProperty(process, 'stdin', { value: stdin, configurable: true });
  process.stdout.write = (t) => (show(String(t)), true);
  try {
    return await run(argv, createCtx({
      home, cwd, now, platform: 'linux', env: { PATH: path.join(home, 'bin'), SHELL: '/bin/zsh' },
      interactive: keys.length > 0, keys: keys.length > 0, look: { color: true, width: cols },
      out: (l) => show(`${l}\n`), note: () => {}, write: show, ancestors: () => [], detach: () => {},
      prompt: async (question) => {
        show(question);
        tick('question');
        const answer = answers.shift() ?? '';
        for (const word of answer.match(/\S+\s*/g) ?? []) show(word), tick('key');
        show('\n');
        return answer;
      },
    }));
  } finally {
    Object.defineProperty(process, 'stdin', real[0]);
    process.stdout.write = real[1];
  }
}

const quietly = (argv, opts) => friday(argv, { ...opts, quiet: true });

/** Pictures of commands, one after the other, the way they look in a terminal. */
async function still(file, title, commands, { words, wide = 88, ...opts } = {}) {
  cols = wide;
  screen = new Screen();
  let lines;
  // `words`: what the person is typing at the first question when the picture is taken.
  if (words) Object.assign(opts, { keys: [words], tick: () => void (!lines && JSON.stringify(screen.lines()).includes(words) && (lines = screen.lines())) });
  for (const argv of commands) {
    write(`${screen.rows.length > 1 ? '\n' : ''}\x1b[32m$\x1b[39m \x1b[1mfriday ${argv.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}\x1b[22m\n`);
    await friday(argv, opts);
  }
  lines ??= screen.lines();
  while (!lines.at(-1).length) lines.pop();
  save(file, svg(title, [{ lines, ms: 1 }]));
}

// ---------- setup, played ----------

put('.copilot/instructions/me.instructions.md', 'I write to our customers a lot. Plain words, please.\n');
put('.codex/sessions/2026/12/01/rollout-2026-12-01T09-00-00-a1.jsonl', [{ type: 'session_meta', payload: { id: 'a1', source: 'vscode' } }, { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'What is left for the newsletter?' }] } }].map((l) => JSON.stringify(l)).join('\n'));
put('.claude/projects/bakery/a2.jsonl', ['Can you check the March price list?', 'Which prices still miss a date?'].map((content, i) => JSON.stringify({ type: 'user', sessionId: 'a2', cwd: path.join(home, 'price-list'), timestamp: `2026-12-0${i + 1}T09:00:00Z`, message: { role: 'user', content } })).join('\n'));
put('.zshrc', '');
// Stand-ins for the harnesses' own commands, so setup can add its MCP server the way it does when they are there.
for (const bin of ['copilot', 'codex', 'claude']) {
  put(`bin/${bin}`, '#!/bin/sh\n');
  fs.chmodSync(path.join(home, 'bin', bin), 0o755);
}
fs.mkdirSync(path.join(home, 'price-list'));

const VIEW = 25;
const frames = [];
const snap = (ms) => {
  const lines = screen.lines();
  while (lines.length && !lines.at(-1).length) lines.pop();
  const shown = lines.slice(-VIEW);
  const same = frames.length && JSON.stringify(frames.at(-1).lines) === JSON.stringify(shown);
  if (same) frames.at(-1).ms += ms;
  else frames.push({ lines: shown, ms });
};
write('\x1b[32m$\x1b[39m \x1b[1mfriday install\x1b[22m\n');
snap(500);
await friday(['install'], {
  keys: [[], NAME, 'I run the office of a small bakery', 'y', 'y', [], 'y', []],
  tick: (what) => snap(what === 'question' ? 2300 : 260),
});
snap(6000);
save('setup.svg', svg(`${NAME}'s setup in a terminal: six short questions, a summary to confirm, and what was added to each harness`, frames));

// ---------- a home a few weeks in ----------

const shop = path.join(home, 'price-list');
const notes = [
  [9, 'copilot', shop, 'Prices go up 4% on March 1, agreed with Sam', 'rates, increase, new list'],
  [14, 'claude', shop, 'Sam needs the new list by January 20, to print', 'deadline, printer'],
  [16, 'codex', home, 'The weekly report goes to Sam on Thursdays, no longer on Fridays', 'report day'],
];
for (const [day, from, cwd, text, also] of notes) await quietly(['remember', text, '--also', also, '--from', from], { now: at(day), cwd });
await quietly(['teach', 'keep answers short, and say what you are not sure of'], { now: at(9) });
await quietly(['topic', 'add', 'newsletter', '--description', 'The monthly newsletter', '--when', 'newsletter, mailing'], { now: at(9) });
await quietly(['teach', '--topic', 'newsletter', 'one story, three photos, no discounts in the title'], { now: at(9) });
await still('recall.svg', `${NAME} finds two notes about the price change, each with its day and the harness it came from`, [['recall', 'price increase', 'new rates', 'march list']], { wide: 110 });

// What background work leaves behind, written by hand, since no model runs here.
put('.friday/inbox/user.md', `# Inbox for you
- [ ] rule: Put dates before names in file names · said: "date first please, then I can sort them" (from copilot, 2026-12-15)
- [ ] rule: Ask before changing anything in the price list · said: "don't touch the list before I say so" (from codex, 2026-12-16)
`);
put('.friday/inbox/digest.md', '# Digest\n\n## 2026-12-17\n- [ ] late-orders: the flour order is two days late <!-- key: late-orders:flour -->\n');
put('.friday/programs/late-orders.md', '---\nenabled: true\nevery: 4h\ndays: mon-fri\n---\nSay which orders are late.\n');
put('.friday/programs/weekly-report.md', '---\nenabled: true\nat: 16:00\ndays: thu\n---\nRemind me to write the weekly report.\n');
put('.friday/memory/projects/price-list.md', '# price-list\n\n## Summary\n2026-12-16: March prices are in, except for cakes. Sam checks them next.\n');
const file = path.join(home, '.friday/friday.json');
const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
settings.job = { ...settings.job, enabled: true, runners: [{ tool: 'claude', model: 'haiku', effort: 'low' }] };
fs.writeFileSync(file, JSON.stringify(settings, null, 2));
await still('status.svg', `What ${NAME} is doing in the background, what waits for an answer, and where a project stands`, [['status']]);
await still('agents.svg', 'Four agents: learning, the weekly tidy, and two of the person\'s own', [['agent']], { wide: 94 });
await still('review.svg', `${NAME} asks whether to keep a rule it picked up, and the person types "only for the price list" after Yes`, [['review']], { words: 'only for the price list' });

// ---------- the idea, drawn by hand ----------

const THEMES = {
  light: { text: '#1f2328', dim: '#59636e', card: '#ffffff', edge: '#d1d9e0', you: '#ddf4ff', file: '#fff8c5', fileEdge: '#d4a72c' },
  dark: { text: '#f0f6fc', dim: '#9198a1', card: '#151b23', edge: '#3d444d', you: '#121d2f', file: '#272115', fileEdge: '#9e6a03' },
};
for (const [theme, c] of Object.entries(THEMES)) {
  const chat = (x, name, day, you, ai) => `<g transform="translate(${x} 1)"><rect width="276" height="168" rx="12" fill="${c.card}" stroke="${c.edge}"/>
<text x="18" y="30" class="b">${name}</text><text x="258" y="30" class="d" text-anchor="end">${day}</text>
<rect x="18" y="46" width="240" height="54" rx="10" fill="${c.you}"/>${you.map((t, i) => `<text x="30" y="${(you.length > 1 ? 68 : 78) + i * 20}">${t}</text>`).join('')}
<circle cx="29" cy="126" r="11" fill="${c.file}" stroke="${c.fileEdge}"/><text x="29" y="130.5" class="f" text-anchor="middle">F</text>${ai.map((t, i) => `<text x="50" y="${(ai.length > 1 ? 122 : 131) + i * 20}">${t}</text>`).join('')}
<path d="M138 168v24" stroke="${c.fileEdge}" stroke-width="2"/></g>`;
  save(`idea-${theme}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="250" viewBox="0 0 880 250" role="img"><title>One personal AI, inside the apps you already use</title>
<style>text{font:14px -apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif;fill:${c.text}}.b{font-weight:600}.d{fill:${c.dim}}.f{font-size:12px;font-weight:700}</style>
${chat(1, 'Copilot', 'Monday', ['The report goes to Sam on', 'Thursdays now, not Fridays.'], ['Got it, Thursdays.'])}
${chat(302, 'Claude Code', 'Wednesday', ['When is the report due?'], ['Tomorrow. It goes to Sam', 'on Thursdays now.'])}
${chat(603, 'Codex', 'Thursday', ['Write my weekly status', 'update.'], ['The way you like it: three', 'lines, what\'s done first.'])}
<rect x="1" y="193" width="878" height="56" rx="12" fill="${c.file}" stroke="${c.fileEdge}"/>
<text x="440" y="217" class="b" text-anchor="middle">Friday: who you are, your rules, what you decided, your skills</text>
<text x="440" y="237" class="d" text-anchor="middle">a folder of text on your computer</text>
</svg>
`);
}
