import { type Ctx, pretty } from './context.js';
import { type Config, DEFAULT_CONFIG, loadConfig, markApplied, saveConfig, tryConfig } from './config.js';
import type { AdapterSpec, ModelInfo } from './adapters/types.js';
import { detectAdapter, loadAdapters } from './adapters/registry.js';
import { archiveSessions } from './archive.js';
import { command, findCli, waitForCli } from './clis.js';
import { withBackup } from './backup.js';
import { readText, writeText } from './fsx.js';
import { gitCommit } from './git.js';
import { initHome } from './home.js';
import { importFrom } from './import.js';
import { addHarness, describeInstall, installAdapter, removeHarness, uninstallAdapter } from './install.js';
import { registerMcp, unregisterMcp } from './mcp-register.js';
import { cleanForPrompt, curatedPath, dayKey, identityName, teach } from './memory.js';
import { splitLearned } from './learned.js';
import { describeRunner, modelsFor } from './models.js';
import { ask, type Choice, confirm, pickMany, pickOne } from './prompts.js';
import { type JobRunner, runnerCtx } from './runner.js';
import { applySchedule } from './schedule.js';
import { addToPath, ensureLauncher, launcherPath, pathCommand, shellProfile } from './self.js';
import { adapterSources } from './transcripts.js';
import { plural, rows, say, step, style, title } from './ui.js';

/**
 * `friday install`: one guided setup, and the same setup without questions. Every answer is collected first and
 * nothing is written until the person confirms, so they can change a step or walk away. Each step says what it
 * does, has a default Enter keeps, and names the command that changes it later.
 */
export interface Choices {
  tools: AdapterSpec[];
  name: string;
  /** A line about the user, for USER.md. */
  about: string;
  /** Copy what the tools already know. */
  notes: boolean;
  /** Friday may read the chats already on this computer. */
  oldChats: boolean;
  learn: { on: boolean; runners: JobRunner[]; order: Config['job']['order']; backfill: number | 'all' };
  /** The shell startup file to add Friday's folder to. */
  path?: string;
  mcp: boolean;
}

export const BACKFILL_DAYS = 90;

/** What setup starts from: the tools found and the safe answers, or how Friday is set up now. */
export function defaultChoices(ctx: Ctx): Choices {
  const cfg = tryConfig(ctx);
  const all = loadAdapters(ctx);
  const have = cfg?.harnesses ?? [];
  const job = cfg?.job ?? DEFAULT_CONFIG.job;
  return {
    tools: all.filter((a) => (have.length ? have.includes(a.id) : detectAdapter(ctx, a).detected)),
    name: cfg ? identityName(ctx) : 'Friday',
    about: '',
    notes: !have.length,
    oldChats: (cfg?.chats.since ?? 'all') === 'all',
    learn: { on: job.enabled, runners: job.runners, order: job.order, backfill: job.liveFrom ? job.backfillDays : BACKFILL_DAYS },
    mcp: true,
  };
}

// ---------- picking who works in the background ----------

/** Tools that can work in the background: the ones with a terminal command, installed yet or not. */
export const backgroundTools = (tools: AdapterSpec[]): AdapterSpec[] => tools.filter((a) => a.headless);

const TYPE = '\0type';
const DEFAULT = '\0default';

/** A tool whose command is here, installing it along the way when it isn't; null when the person skips. */
async function pickTool(ctx: Ctx, tools: AdapterSpec[]): Promise<AdapterSpec | null> {
  for (;;) {
    let adapter = tools[0]!;
    if (tools.length > 1) {
      const have = tools.map((a) => !!findCli(ctx, a));
      say(ctx, '\n  Which tool?');
      adapter = await pickOne(ctx, tools.map((a, i) => ({ label: a.name, hint: have[i] ? 'ready' : `needs its ${command(a)} command first`, value: a, on: i === Math.max(0, have.indexOf(true)) })));
    }
    const next = await waitForCli(ctx, adapter, tools.length > 1);
    if (next !== 'other') return next === 'ready' ? adapter : null;
  }
}

async function pickRunner(ctx: Ctx, cfg: Config, tools: AdapterSpec[]): Promise<JobRunner | null> {
  const adapter = await pickTool(ctx, tools);
  if (!adapter) return null;
  const known = step(ctx, `Asking ${adapter.name} for its models`, () => modelsFor(runnerCtx(ctx, cfg), cfg, adapter), (m) => (m.length ? `${adapter.name} lists ${plural(m.length, 'model')}` : `${adapter.name} doesn't list its models`));
  const rec = adapter.headless!.recommended;
  say(ctx, `\n  Which model of ${adapter.name}?`);
  if (adapter.models?.find) say(ctx, `  To see them yourself: ${adapter.models.find}`);
  const hint = (m: ModelInfo) => [m.name && m.name !== m.id ? m.name : '', m.price ? `$${m.price.input} / $${m.price.output} per million tokens` : ''].filter(Boolean).join(', ');
  const choices: Array<Choice<string>> = [
    ...(rec?.model ? [{ label: rec.model, hint: 'suggested: the cheapest that does this well', value: rec.model, on: true }] : []),
    ...known.filter((m) => m.id !== rec?.model).slice(0, 12).map((m) => ({ label: m.id, hint: hint(m), value: m.id })),
    { label: 'Its default model', hint: `whatever ${adapter.name} uses when you don't pick`, value: DEFAULT, on: !rec?.model },
    ...(adapter.headless!.model ? [{ label: 'Type a name', value: TYPE }] : []),
  ];
  let model = await pickOne(ctx, choices);
  if (model === TYPE) model = (await ask(ctx, 'Model name')) || DEFAULT;
  const runner: JobRunner = { tool: adapter.id, ...(model === DEFAULT ? {} : { model }) };
  const info = known.find((m) => m.id === model);
  const setting = info?.tiers && adapter.headless!.tier ? 'tier' : info?.efforts?.length && adapter.headless!.effort ? 'effort' : undefined;
  if (setting) {
    const suggested = rec?.model === model ? rec?.[setting] : setting === 'effort' ? 'low' : undefined;
    const values = (setting === 'tier' ? info!.tiers! : info!.efforts!);
    say(ctx, setting === 'tier' ? `\n  Which profile? ${model} picks a model for each request itself, so it takes a profile in place of an effort.` : '\n  How much effort? Low is enough for this, and the cheapest.');
    const at = Math.max(0, values.indexOf(suggested ?? values[0]!));
    runner[setting] = await pickOne(ctx, values.map((v, i) => ({ label: v, hint: v === suggested ? 'suggested' : '', value: v, on: i === at })));
  } else if (adapter.headless!.effort) {
    // The tool takes an effort but doesn't say which its models accept.
    say(ctx, `\n  How much effort? ${adapter.name} doesn't say which efforts this model takes, so its own default is the safe pick.`);
    const effort = await pickOne(ctx, [{ label: 'Its default', value: '', on: true }, ...['low', 'medium', 'high'].map((v) => ({ label: v, value: v }))]);
    if (effort) runner.effort = effort;
  }
  return runner;
}

/** Ask which tools do background work, with which model, and how they share it. None picked: the person skipped. */
export async function pickRunners(ctx: Ctx, cfg: Config, tools: AdapterSpec[]): Promise<{ runners: JobRunner[]; order: Config['job']['order'] }> {
  const runners: JobRunner[] = [];
  const name = (r: JobRunner) => describeRunner(r, tools.find((a) => a.id === r.tool)?.name);
  do {
    const r = await pickRunner(ctx, cfg, tools);
    if (!r) break;
    if (!runners.some((x) => name(x) === name(r))) runners.push(r);
    say(ctx, `  ✓ ${runners.map(name).join(', then ')}\n`);
  } while (await confirm(ctx, 'Add another, to step in or share the work?', false));
  let order: Config['job']['order'] = 'in-order';
  if (runners.length > 1) {
    say(ctx, '\n  How should they share the work?');
    order = await pickOne(ctx, [
      { label: 'In order', hint: 'the next one only when the first fails or is out of quota', value: 'in-order' as const, on: true },
      { label: 'Take turns', hint: 'spreads the quota over all of them', value: 'take-turns' as const },
    ]);
  }
  return { runners, order };
}

/** A number of days, or "all". Anything else is asked again by the caller. */
export function parseBackfill(v: string): number | 'all' | undefined {
  const t = v.trim().toLowerCase();
  if (t === 'all') return 'all';
  return /^\d+$/.test(t) ? Number(t) : undefined;
}

export async function askBackfill(ctx: Ctx, current: number | 'all'): Promise<number | 'all'> {
  for (;;) {
    const v = parseBackfill(await ask(ctx, 'Learn from how many days of older chats? A number, or "all"', String(current)));
    if (v !== undefined) return v;
    say(ctx, '  ! Type a number of days, 0 for none, or "all".');
  }
}

// ---------- the steps ----------

interface Step {
  name: string;
  about: string;
  later: string;
  ask: (c: Choices) => Promise<void>;
  /** The answer, for the review. */
  answer: (c: Choices) => string;
}

const quiet = (ctx: Ctx): Ctx => ({ ...ctx, dryRun: true, out: () => {} });

const learning = (c: Choices): string => {
  if (!c.learn.on || !c.learn.runners.length) return 'Off';
  const who = c.learn.runners.map((r) => describeRunner(r, c.tools.find((a) => a.id === r.tool)?.name)).join(c.learn.order === 'take-turns' ? ' and ' : ', then ');
  const back = !c.oldChats || c.learn.backfill === 0 ? 'new chats only' : c.learn.backfill === 'all' ? 'all older chats too' : `chats from the last ${plural(c.learn.backfill, 'day')} too`;
  return `On, with ${who}${c.learn.order === 'take-turns' && c.learn.runners.length > 1 ? ', taking turns' : ''}; ${back}`;
};

function steps(ctx: Ctx): Step[] {
  const cfg = tryConfig(ctx) ?? structuredClone(DEFAULT_CONFIG);
  const chats = (c: Choices) => c.tools.reduce((n, a) => n + adapterSources(ctx, a).length, 0);
  const noteFiles = (c: Choices) => [...new Set(c.tools.flatMap((a) => importFrom(quiet(ctx), a).files.map((f) => f.source)))];
  const notes = (c: Choices) => noteFiles(c).length;
  return [
    {
      name: 'Tools',
      about: 'Friday adds its memory to each tool you pick, in that tool\'s own settings. Your files are backed up first and your own text in them stays as it is.',
      later: '`friday install <tool>`, `friday uninstall <tool>`',
      ask: async (c) => {
        const all = loadAdapters(ctx);
        const installed = cfg.harnesses;
        for (;;) {
          c.tools = await pickMany(ctx, all.map((a) => ({
            label: a.name,
            hint: installed.includes(a.id) ? 'has Friday' : detectAdapter(ctx, a).detected ? 'found' : 'not found',
            value: a,
            on: c.tools.includes(a),
          })));
          if (c.tools.length) return;
          say(ctx, '  ! Pick at least one tool, or press Ctrl-C to stop.');
        }
      },
      answer: (c) => c.tools.map((t) => t.name).join(', '),
    },
    {
      name: 'You and your AI',
      about: 'What to call your AI, and a line about you so it doesn\'t start from nothing. Friday learns the rest as you go.',
      later: '`friday edit soul`, `friday edit user`',
      ask: async (c) => {
        c.name = await ask(ctx, 'Its name', c.name);
        const have = cleanForPrompt(splitLearned(readText(curatedPath(ctx, 'user')) ?? '').own);
        if (have) say(ctx, `  USER.md already has ${plural(have.split('\n').filter(Boolean).length, 'line')} about you.`);
        c.about = await ask(ctx, `About you${have ? ', to add' : ', like what you do'}. ${style(ctx, 'dim', 'Enter skips')}`, c.about);
      },
      answer: (c) => `${c.name}${c.about ? `. About you: "${c.about}"` : ''}`,
    },
    {
      name: 'What your tools already know',
      about: 'Instructions and memories you already have in those tools can be copied into Friday, so all of them can use them. The originals stay.',
      later: '`friday import`',
      ask: async (c) => {
        const n = notes(c);
        if (!n) {
          say(ctx, '  Nothing to copy: these tools have no instructions or memories of yours yet.');
          c.notes = false;
          return;
        }
        for (const f of noteFiles(c).slice(0, 6)) say(ctx, `      ${pretty(f, ctx)}`);
        if (n > 6) say(ctx, `      and ${n - 6} more`);
        c.notes = await confirm(ctx, `Copy ${n === 1 ? 'it' : `these ${n}`}?`, c.notes);
      },
      answer: (c) => (c.notes && notes(c) ? `Copy ${plural(notes(c), 'file')}` : 'Copy nothing'),
    },
    {
      name: 'Old chats',
      about: 'Your tools keep your chats on this computer. Friday can keep a copy here and make the old ones searchable from every tool. Making them searchable sends nothing anywhere. If you turn learning on next, it can read them too.',
      later: '`friday config chats.since all`, or a date',
      ask: async (c) => {
        const n = chats(c);
        c.oldChats = n ? await confirm(ctx, `Bring in ${plural(n, 'old chat')}?`, c.oldChats) : true;
        if (!n) say(ctx, '  No old chats found.');
      },
      answer: (c) => (!c.oldChats ? 'Leave them out; only chats from today on' : chats(c) ? `Bring in ${plural(chats(c), 'chat')}` : 'None found'),
    },
    {
      name: 'Background learning',
      about: `Friday can read your finished chats while you work and pick up what's worth remembering: facts about you and your projects, decisions, open work. One of your tools does it: the text of those chats goes to the model you pick there, as it does when you chat in that tool, and it uses that tool's quota, at most ${cfg.job.callsPerDay} model calls a day. It stays off unless you turn it on.`,
      later: '`friday job on`, `friday job off`, `friday job use`',
      ask: async (c) => {
        const able = backgroundTools(c.tools);
        if (!able.length) {
          say(ctx, '  None of the tools you picked can do this.');
          c.learn.on = false;
          return;
        }
        c.learn.on = await confirm(ctx, 'Turn it on?', c.learn.on);
        if (!c.learn.on) return;
        const now = c.learn.runners.filter((r) => able.some((a) => a.id === r.tool && findCli(ctx, a)));
        if (now.length && (await confirm(ctx, `Keep ${now.map((r) => describeRunner(r, able.find((a) => a.id === r.tool)!.name)).join(', then ')}?`, true))) c.learn.runners = now;
        else {
          const picked = await pickRunners(ctx, cfg, able);
          if (!picked.runners.length) {
            c.learn.on = false;
            say(ctx, '  Background learning stays off. Set it up any time with `friday job on`.');
            return;
          }
          Object.assign(c.learn, picked);
        }
        if (c.oldChats) c.learn.backfill = await askBackfill(ctx, c.learn.backfill);
      },
      answer: learning,
    },
    ...(shellProfile(ctx) && pathCommand(ctx)
      ? [
          {
            name: 'The `friday` command',
            about: `To run \`friday\` from any terminal, its folder has to be on your PATH. Friday can add one line to ${pretty(shellProfile(ctx)!, ctx)}.`,
            later: `delete the lines between "friday:start" and "friday:end" in ${pretty(shellProfile(ctx)!, ctx)}`,
            ask: async (c: Choices) => {
              c.path = (await confirm(ctx, 'Add it?', true)) ? shellProfile(ctx) : undefined;
            },
            answer: (c: Choices) => (c.path ? `Add it to ${pretty(c.path, ctx)}` : 'Leave your PATH as it is'),
          },
        ]
      : []),
  ];
}

/** Walk through setup. Returns the answers once the person confirms them, or null when they stop. */
export async function askSetup(ctx: Ctx, c: Choices): Promise<Choices | null> {
  const all = steps(ctx);
  const again = !!tryConfig(ctx)?.harnesses.length;
  say(ctx, title(ctx, 'Friday setup'));
  say(ctx, again ? '  This is how Friday is set up now. Change what you like.' : `  One personal AI across the tools you already use, with one memory in ${pretty(ctx.fridayHome, ctx)}.`);
  say(ctx, '  Enter keeps the suggested answer, so you can skip any step. Nothing is changed until you confirm at the end.');
  const run = async (i: number) => {
    const s = all[i]!;
    say(ctx, `\n${title(ctx, `${i + 1} of ${all.length + 1}  ${s.name.replace(/`/g, '')}`)}`);
    say(ctx, `  ${s.about}`);
    say(ctx, `  ${style(ctx, 'dim', 'Change it later:')} ${s.later}\n`);
    await s.ask(c);
  };
  for (let i = 0; i < all.length; i++) await run(i);
  for (;;) {
    say(ctx, `\n${title(ctx, `${all.length + 1} of ${all.length + 1}  Review`)}`);
    for (const l of rows(ctx, all.map((s) => [s.name.replace(/`/g, ''), s.answer(c)]))) say(ctx, l);
    say(ctx);
    const next = await pickOne<number | 'go' | 'stop'>(ctx, [
      { label: 'Set it up', value: 'go', on: true },
      ...all.map((s, i) => ({ label: `Change: ${s.name.replace(/`/g, '')}`, value: i })),
      { label: 'Stop here', hint: 'nothing is changed', value: 'stop' as const },
    ]);
    if (next === 'go') return c;
    if (next === 'stop') return null;
    await run(next);
  }
}

// ---------- doing it ----------

/** Set Friday up as chosen, a line per part. */
export function applySetup(ctx: Ctx, c: Choices): void {
  const now = title(ctx, ctx.dryRun ? 'What setup would do' : 'Setting up');
  say(ctx, now);
  const fresh = !tryConfig(ctx);
  if (fresh) {
    initHome(ctx, { name: c.name });
    say(ctx, `  ✓ ${pretty(ctx.fridayHome, ctx)}: created`);
  } else if (c.name !== identityName(ctx)) renameAi(ctx, c.name);
  // A dry run hasn't written friday.json, so the rest of it works from the defaults.
  const cfg = tryConfig(ctx) ?? structuredClone(DEFAULT_CONFIG);
  if (c.about && !ctx.dryRun) {
    teach(ctx, cfg, c.about, { as: 'user', from: 'you' });
    say(ctx, '  ✓ USER.md: added what you said about you');
  }
  // The launcher first, so hooks and the MCP server are written to start Friday through it.
  if (ensureLauncher(ctx).status === 'foreign') say(ctx, `  ! ${pretty(launcherPath(ctx), ctx)} isn't Friday's, so it was left alone.`);
  if (c.path && addToPath(ctx, c.path)) say(ctx, `  ✓ PATH: added to ${pretty(c.path, ctx)}`);

  const leaving = loadAdapters(ctx).filter((a) => cfg.harnesses.includes(a.id) && !c.tools.includes(a));
  const { backup } = withBackup(ctx, cfg, 'install', [...c.tools, ...leaving], () => {
    for (const a of leaving) {
      takeOut(ctx, cfg, a);
      say(ctx, `  ✓ ${a.name}: Friday taken out`);
    }
    for (const a of c.tools) addTool(ctx, cfg, a, c.mcp);
  });

  if (c.notes) {
    const n = c.tools.reduce((sum, a) => sum + importFrom(ctx, a).files.length, 0);
    if (n) say(ctx, `  ✓ What your tools knew: ${plural(n, 'file')} copied`);
  }
  cfg.chats.since = c.oldChats ? 'all' : cfg.chats.since === 'all' ? dayKey(ctx.now()) : cfg.chats.since;
  cfg.job.enabled = c.learn.on;
  cfg.job.order = c.learn.order;
  if (c.learn.runners.length) cfg.job.runners = c.learn.runners;
  if (!ctx.dryRun) {
    saveConfig(ctx, cfg);
    if (c.oldChats && c.tools.some((a) => adapterSources(ctx, a).length)) step(ctx, 'Bringing in old chats', () => archiveSessions(ctx), (r) => `Old chats: ${plural(r.total, 'chat')} searchable`);
  }
  const s = applySchedule(ctx, cfg, c.learn.on ? (c.oldChats ? c.learn.backfill : 0) : undefined);
  say(ctx, `  ✓ Background learning: ${c.learn.on ? learning(c).replace('On', 'on') : 'off'}`);
  if (s.manual) say(ctx, `  ! Your computer's scheduler couldn't be set up. To start it yourself, run:\n      ${s.manual}`);
  if (!ctx.dryRun) {
    markApplied(ctx);
    if (cfg.git) gitCommit(ctx, `friday: install ${c.tools.map((a) => a.id).join(', ')}`);
  }
  if (ctx.dryRun) {
    say(ctx, '\nNothing was changed.');
    return;
  }
  const path = pathCommand(ctx);
  say(ctx, `\n${title(ctx, `${c.name} is ready`)}`);
  if (path && !c.path) say(ctx, `  To run \`friday\` from any terminal, add its folder to your PATH:\n      ${path}`);
  if (c.path) say(ctx, `  Open a new terminal, so it finds the \`friday\` command.`);
  say(ctx, `  Start a new chat in ${c.tools.length > 1 ? 'any of your tools' : c.tools[0]!.name} and ask: "What do you know about me?"`);
  say(ctx);
  for (const l of rows(ctx, [
    ["See what's going on", '`friday status`'],
    ['Change a setting', '`friday config`, or run `friday install` again'],
    ['Every command', '`friday --help`'],
    ...(backup ? [['Undo this', '`friday backup restore`'] as [string, string]] : []),
  ])) say(ctx, l);
}

/** Put Friday into one tool, with a line saying what it got. */
export function addTool(ctx: Ctx, cfg: Config, a: AdapterSpec, mcp = true): void {
  // MCP first, so the instructions already point at the MCP tools.
  const without = (cfg.noMcp ?? []).filter((id) => id !== a.id);
  cfg.noMcp = mcp ? without : [...without, a.id];
  const servers = mcp ? registerMcp(ctx, cfg, a) : [];
  const r = describeInstall(ctx, installAdapter(ctx, cfg, a), servers);
  say(ctx, `  ✓ ${a.name}: ${r.did}`);
  for (const w of r.warnings) say(ctx, `    ! ${w}`);
  if (!ctx.dryRun) addHarness(ctx, cfg, a.id);
}

/** Take Friday out of one tool. Returns the files it was in, and what couldn't be removed. */
export function takeOut(ctx: Ctx, cfg: Config, a: AdapterSpec): { files: string[]; warnings: string[] } {
  // Out of the list first, so a skills folder is cleaned once its last user goes.
  const before = [...cfg.harnesses];
  cfg.harnesses = cfg.harnesses.filter((h) => h !== a.id);
  const files = uninstallAdapter(ctx, cfg, a);
  const failed = unregisterMcp(ctx, cfg, a).filter((r) => r.status === 'failed');
  if (ctx.dryRun) cfg.harnesses = before;
  else removeHarness(ctx, cfg, a.id);
  return { files, warnings: failed.map((r) => `MCP server ${r.name} couldn't be removed: ${r.detail || 'the tool refused'}. To try by hand: ${r.manual}`) };
}

function renameAi(ctx: Ctx, name: string): void {
  const file = curatedPath(ctx, 'soul');
  const text = readText(file) ?? '# Soul\n';
  const line = /^(\s*-?\s*Name:\s*).+$/im;
  writeText(ctx, file, line.test(text) ? text.replace(line, (_m, lead: string) => `${lead}${name}`) : text.replace(/^(# .*\n)?/, (h) => `${h}- Name: ${name}\n`));
  say(ctx, `  ✓ Your AI is called ${name} now`);
}

/** Read the config, creating ~/.friday first when it isn't there: naming a tool is enough to start. */
export function ensureHome(ctx: Ctx, name?: string): Config {
  if (!tryConfig(ctx) && readText(`${ctx.fridayHome}/friday.json`) === null) initHome(ctx, { name });
  return ctx.dryRun ? (tryConfig(ctx) ?? structuredClone(DEFAULT_CONFIG)) : loadConfig(ctx);
}
