import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCtx, type Ctx } from '../src/context.js';
import { run } from '../src/cli.js';
import { loadConfig, saveConfig } from '../src/config.js';
import { type Item } from '../src/activity.js';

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

/** The programs Friday used to ship, now examples a user's agent would write (skill friday-create-agent). */
export const EXAMPLE_PROGRAMS: Record<string, string> = {
  'programs/stale-prs.md': `---
enabled: true
every: 4h
hours: 9-18
days: mon-fri
check: stale-prs
stale: 2
ignore: 60
then: digest
remind: 24
---
<!-- Your open PRs that nobody touched for \`stale\` days, most recent first. PRs idle for \`ignore\` days or
     more count as left on purpose (0 keeps them all). Add \`drafts: true\` to include drafts. -->
`,

  'programs/review-requests.md': `---
enabled: true
every: 2h
hours: 9-18
days: mon-fri
check: review-requests
wait: 4
ignore: 60
then: digest
remind: 24
---
<!-- Open PRs waiting on your review for \`wait\` hours; requests idle for \`ignore\` days or more are skipped. -->
`,

  'programs/sprint-start.md': `---
enabled: false
every: 1h
hours: 8-18
days: mon-fri
check: new-tickets
then: prepare
max: 3
remind: 72
---
<!-- Tickets assigned to you that nobody started (needs a tracker in activity.sources: items with kind "ticket",
     phase "new" and a ref like ABC-12). Turning this on spends
     model calls from the job's daily budget: one per ticket. A ticket you move or open a PR for resolves. -->
For each ticket, write:
1. What it asks for, in two or three sentences, and the acceptance criteria if it has them.
2. Questions to settle before starting, if any (vague requirements, missing designs, dependencies).
3. A plan: the likely repo and area, the steps, the tests to add, and a branch name in the repo's convention if the ticket shows one.
4. Risks and what to check first.
End with: "Reply proceed, open a PR, or ask for approval."
`,

};

export function writeExamplePrograms(home: string): void {
  for (const [rel, body] of Object.entries(EXAMPLE_PROGRAMS)) {
    fs.mkdirSync(path.dirname(path.join(home, '.friday', rel)), { recursive: true });
    put(path.join(home, '.friday', rel), body);
  }
}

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

export const pr = (over: Partial<Item> = {}): Item => ({
  key: 'github:acme/ledger#12',
  source: 'github',
  kind: 'pr',
  scope: 'acme/ledger',
  ref: '#12',
  title: 'feat(pool): raise pgbouncer to 50',
  state: 'open',
  phase: 'active',
  url: 'https://github.com/acme/ledger/pull/12',
  created: '2026-12-01T10:00:00Z',
  updated: '2026-12-02T10:00:00Z',
  roles: ['author'],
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
