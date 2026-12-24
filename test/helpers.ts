import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCtx, type Ctx } from '../src/lib/context.js';
import { run } from '../src/cli.js';
import { loadConfig, saveConfig } from '../src/home/config.js';
import { type Item } from '../src/background/activity.js';

export function sandbox(env: Record<string, string> = {}): { ctx: Ctx; home: string; lines: string[]; started: string[][]; read: (p: string) => string | null } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'friday-test-'));
  const lines: string[] = [];
  const started: string[][] = [];
  const ctx = createCtx({
    home,
    env: { PATH: '', ...env },
    platform: 'linux',
    out: (l) => lines.push(l),
    now: () => new Date(2026, 11, 7, 9, 30),
    interactive: false,
    cwd: home,
    ancestors: () => [],
    detach: (argv) => started.push(argv),
  });
  const read = (p: string) => {
    try {
      return fs.readFileSync(path.join(home, p), 'utf8');
    } catch {
      return null;
    }
  };
  return { ctx, home, lines, started, read };
}

/** A sandbox home has no harness in it, so `install` is told to go ahead `--anyway`; tests of a missing one call `run`. */
export const cli = (ctx: Ctx, ...argv: string[]) => run(argv[0] === 'install' ? [...argv, '--anyway'] : argv, { ...ctx, dryRun: false });

/** Friday in some tools, learning from old chats with the first of them. */
export const learnWith = (ctx: Ctx, ...tools: string[]) => cli(ctx, 'install', ...tools, '--no-mcp', '--learn', tools[0]!, '--backfill', 'all');

/** Write a file in a Friday home, making its folder: folders appear only once something is written to them. */
export const put = (file: string, body: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
};

export const appendTo = (file: string, body: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, body);
};

/**
 * Two agents as a user's AI would write them (skill friday-create-agent), each with a tool of its own. The tool prints
 * what `open.json` in its folder holds, so a test changes what it finds by writing that file (`finds`).
 */
export function writeExampleAgents(home: string): void {
  const f = path.join(home, '.friday');
  for (const tool of ['late-orders', 'new-requests']) {
    makeTool(home, tool, '', "import fs from 'node:fs'; for (const x of JSON.parse(fs.readFileSync('open.json', 'utf8'))) console.log(JSON.stringify(x));\n");
    finds(home, tool, []);
  }
  put(path.join(f, 'programs/late-orders.md'), '---\nenabled: true\nevery: 4h\nhours: 9-18\ndays: mon-fri\ntool: late-orders\nremind: 24\n---\n');
  put(
    path.join(f, 'programs/new-requests.md'),
    '---\nenabled: false\nevery: 1h\nhours: 8-18\ndays: mon-fri\ntool: new-requests\nthen: prepare\nmax: 3\nremind: 72\n---\nFor each request, write what it asks for and a first reply.\n',
  );
}

/** What an example agent's tool finds from now on. */
export const finds = (home: string, tool: string, items: object[]): void => put(path.join(home, '.friday/tools', tool, 'open.json'), JSON.stringify(items));

export const SNAP_DIR = path.join(process.cwd(), 'test', 'snapshots');

export function matchSnapshot(name: string, actual: string): void {
  const file = path.join(SNAP_DIR, `${name}.md`);
  const want = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
  if (process.env.UPDATE_SNAPSHOTS === '1' || (want === null && !process.env.CI)) {
    fs.mkdirSync(SNAP_DIR, { recursive: true });
    fs.writeFileSync(file, actual);
    return;
  }
  assert.ok(want !== null, `missing snapshot ${name}; run UPDATE_SNAPSHOTS=1 npm test`);
  assert.equal(actual, want, `snapshot ${name} changed; if intended, run UPDATE_SNAPSHOTS=1 npm test`);
}

export async function snapshotHome(): Promise<{ ctx: Ctx }> {
  const { ctx } = sandbox();
  await cli(ctx, 'init');
  const cfg = loadConfig(ctx);
  saveConfig(ctx, { ...cfg, command: 'friday' });
  await cli(ctx, 'teach', 'I own the payments ledger service');
  await cli(ctx, 'teach', 'Always run the linter before committing');
  await cli(ctx, 'remember', 'The ledger service runs on Postgres 17');
  return { ctx };
}

/** One thing a source of the user's follows. */
export const order = (over: Partial<Item> = {}): Item => ({
  key: 'shop:12',
  source: 'shop',
  kind: 'order',
  scope: 'Harbor Cafe',
  ref: '#12',
  title: 'Forty chairs',
  state: 'open',
  url: 'https://shop.example/orders/12',
  created: '2026-12-01T10:00:00Z',
  updated: '2026-12-02T10:00:00Z',
  ...over,
});

/** A tool whose script echoes its args, the secret's length and how it was named, so tests see what it got. */
export function makeTool(home: string, name: string, front: string, script = "const a = process.argv.slice(2); console.log(JSON.stringify({ args: a, secret: (process.env.FRIDAY_SECRET ?? '').length, tool: process.env.FRIDAY_TOOL }));\n") {
  const dir = path.join(home, '.friday/tools', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'TOOL.md'), `---\ndescription: test tool ${name}\nrun: node ${name}.mjs\n${front}---\nNotes.\n`);
  fs.writeFileSync(path.join(dir, `${name}.mjs`), script);
  return dir;
}

export const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

export async function runOut(ctx: Ctx, ...argv: string[]): Promise<string[]> {
  const got: string[] = [];
  await run(argv, { ...ctx, out: (l) => got.push(l) });
  return got;
}
