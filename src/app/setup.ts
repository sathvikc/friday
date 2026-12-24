import { type Ctx, pretty, resolvePath } from '../lib/context.js';
import { type Config, DEFAULT_CONFIG, loadConfig, markApplied, saveConfig, tryConfig } from '../home/config.js';
import type { HarnessSpec, ModelInfo } from '../harnesses/types.js';
import { harnessPrompt } from '../harnesses/check.js';
import { loadHarnesses } from '../harnesses/registry.js';
import { arrived, detectHarness, listed } from '../harnesses/presence.js';
import { archiveSessions } from '../memory/archive.js';
import { command, findCli, insideApp, onPath, pickWay, waitForCli } from '../harnesses/clis.js';
import { withBackup } from '../install/backup.js';
import { readText, removeMadeFolders, writeText } from '../lib/fsx.js';
import { sayHello } from '../harnesses/hello.js';
import { gitCommit } from '../lib/git.js';
import { initHome } from '../home/home.js';
import { hasOurHooks } from '../install/hooks.js';
import { importFrom } from '../memory/import.js';
import { addHarness, installHarness, installWarnings, removeHarness, uninstallHarness } from '../install/install.js';
import { mcpWarnings, registerMcp, unregisterMcp } from '../install/mcp-register.js';
import { cleanForPrompt, curatedPath, dayKey, identityName, teach } from '../memory/memory.js';
import { splitLearned } from '../memory/learned.js';
import { describeRunner, modelsFor } from '../harnesses/models.js';
import { ask, type Choice, confirm, pickMany, pickOne } from '../ui/prompts.js';
import { type JobRunner, runnerCtx } from '../background/runner.js';
import { applySchedule, scheduleProblem } from '../background/schedule.js';
import { addToPath, ensureLauncher, otherNote, pathCommand, shellProfile } from './self.js';
import { harnessSources, isJobRun } from '../memory/transcripts.js';
import { list, plural, rows, say, size, step, style, title } from '../ui/ui.js';

/**
 * `friday install`: one guided setup, and the same setup without questions. Every answer is collected first and
 * nothing is written until the person confirms, so they can change a step or walk away. Each step says what it
 * does, has a default Enter keeps, and names the command that changes it later.
 */
export interface Choices {
  tools: HarnessSpec[];
  /** Picked, but not on this computer yet: Friday adds itself once they are. */
  waiting: HarnessSpec[];
  /** A harness Friday doesn't know: setup ends with a prompt that adds it. */
  other?: string;
  name: string;
  /** A line about the user, for USER.md. */
  about: string;
  /** Copy what the tools already know. */
  notes: boolean;
  /** Friday may read the chats already on this computer. */
  oldChats: boolean;
  learn: { on: boolean; runners: JobRunner[]; order: Config['job']['order']; backfill: number | 'all'; inside?: string[] };
  /** The shell startup file to add Friday's folder to. */
  path?: string;
  /** Unset: as each harness has it now. */
  mcp?: boolean;
}

export const BACKFILL_DAYS = 90;

/** What setup starts from: the tools found and the safe answers, or how Friday is set up now. */
export function defaultChoices(ctx: Ctx): Choices {
  const cfg = tryConfig(ctx);
  const all = loadHarnesses(ctx);
  const have = cfg?.harnesses ?? [];
  const job = cfg?.job ?? DEFAULT_CONFIG.job;
  return {
    tools: all.filter((a) => (have.length ? have.includes(a.id) : detectHarness(ctx, a).detected)),
    waiting: all.filter((a) => cfg?.waiting.includes(a.id)),
    name: cfg ? identityName(ctx) : 'Friday',
    about: '',
    notes: !have.length,
    oldChats: (cfg?.chats.since ?? 'all') === 'all',
    learn: { on: job.enabled, runners: job.runners, order: job.order, backfill: job.liveFrom ? job.backfillDays : BACKFILL_DAYS },
  };
}

// ---------- picking who works in the background ----------

/** Move the harnesses that turned up since they were picked over to the ones Friday goes into now. */
function welcome(ctx: Ctx, c: Choices): void {
  const here = c.waiting.filter((a) => detectHarness(ctx, a).detected);
  if (!here.length) return;
  c.waiting = c.waiting.filter((a) => !here.includes(a));
  c.tools = loadHarnesses(ctx).flatMap((a) => [...c.tools, ...here].filter((t) => t.id === a.id));
}

const TYPE = '\0type';
const DEFAULT = '\0default';

/** A harness and how it works: with its command, installed along the way when it isn't here, or without one; null when the person skips. */
async function pickTool(ctx: Ctx, cfg: Config, tools: HarnessSpec[]): Promise<{ harness: HarnessSpec; via?: JobRunner['via'] } | null> {
  for (;;) {
    let harness = tools[0]!;
    if (tools.length > 1) {
      const have = tools.map((a) => !!findCli(ctx, a));
      say(ctx, '\n  Which harness should do it?');
      harness = await pickOne(ctx, tools.map((a, i) => ({ label: a.name, hint: have[i] ? 'ready' : `no ${a.headless ? `${command(a)} ` : ''}command here, but there are other ways`, value: a, on: i === Math.max(0, have.indexOf(true)) })));
    }
    let way = findCli(ctx, harness, true) ? 'install' : await pickWay(ctx, harness, tools.length > 1);
    if (way === 'schedule' || way === 'chat') return { harness, via: way };
    if (way === 'inside') {
      onPath(ctx, insideApp(ctx, harness)!);
      cfg.job.inside = [...new Set([...cfg.job.inside, harness.id])];
      way = 'install'; // it is here now; whether it is signed in is still to see
    }
    if (way === 'install') {
      const next = await waitForCli(ctx, harness, tools.length > 1);
      if (next === 'ready') return { harness };
      way = next;
    }
    if (way === 'skip') return null;
  }
}

async function pickRunner(ctx: Ctx, cfg: Config, tools: HarnessSpec[]): Promise<JobRunner | null> {
  for (;;) {
    const picked = await pickTool(ctx, cfg, tools);
    if (!picked) return null;
    const { harness, via } = picked;
    // Its first job is the test, and the model is the app's own choice.
    if (via) return { tool: harness.id, via };
    for (;;) {
      const runner = await pickModel(ctx, cfg, harness);
      const next = await tryOut(ctx, cfg, harness, runner, tools.length > 1);
      if (next === 'keep') return runner;
      if (next === 'harness') break;
      if (next === 'skip') return null;
    }
  }
}

/** Offer to test what was picked, right there, and on a failure what to do about it. */
async function tryOut(ctx: Ctx, cfg: Config, a: HarnessSpec, r: JobRunner, others: boolean): Promise<'keep' | 'model' | 'harness' | 'skip'> {
  say(ctx);
  if (!(await confirm(ctx, 'Test it now? I ask it to say hello, which is one small model call.', true))) return 'keep';
  for (;;) {
    const hello = sayHello(ctx, cfg, a, r);
    if (hello.ok) return 'keep';
    say(ctx, `  ! ${hello.why}\n`);
    const pickAgain = hello.trouble === 'model' || hello.trouble === 'effort';
    const next = await pickOne<'again' | 'model' | 'harness' | 'keep' | 'skip'>(ctx, [
      { label: 'Try again', value: 'again', on: !pickAgain },
      { label: 'Pick another model', value: 'model', on: pickAgain },
      ...(others ? [{ label: 'Pick another harness', value: 'harness' as const }] : []),
      { label: 'Keep it anyway', hint: 'test it later with friday agent test', value: 'keep' },
      { label: 'Skip for now', hint: 'set it up later with friday agent on learning', value: 'skip' },
    ]);
    if (next !== 'again') return next;
  }
}

async function pickModel(ctx: Ctx, cfg: Config, harness: HarnessSpec): Promise<JobRunner> {
  const known = harness.models?.discover || harness.models?.known ? step(ctx, `Asking ${harness.name} for its models`, () => modelsFor(runnerCtx(ctx, cfg), cfg, harness), (m) => (m.length ? `${harness.name} lists ${plural(m.length, 'model')}` : `${harness.name} didn't list its models`)) : modelsFor(ctx, cfg, harness);
  const rec = harness.headless!.recommended;
  say(ctx, `\n  Which model of ${harness.name}?`);
  if (!known.length) say(ctx, `  ${harness.name} doesn't tell me which models you have, so its default is the safe pick. To use another, type its name exactly as ${harness.name} shows it.`);
  if (harness.models?.find) say(ctx, `  To see them yourself: ${harness.models.find}`);
  const hint = (m: ModelInfo) => [m.name && m.name !== m.id ? m.name : '', m.price ? `$${m.price.input} / $${m.price.output} per million tokens` : ''].filter(Boolean).join(', ');
  const choices: Array<Choice<string>> = [
    ...(rec?.model ? [{ label: rec.model, hint: 'suggested: the cheapest that does this well', value: rec.model, on: true }] : []),
    ...known.filter((m) => m.id !== rec?.model).slice(0, 12).map((m) => ({ label: m.id, hint: hint(m), value: m.id })),
    { label: 'Its default model', hint: `whatever ${harness.name} uses when you don't pick`, value: DEFAULT, on: !rec?.model },
    ...(harness.headless!.model ? [{ label: 'Type a name', value: TYPE }] : []),
  ];
  let model = await pickOne(ctx, choices);
  if (model === TYPE) {
    model = (await ask(ctx, 'Model name')) || DEFAULT;
    if (model !== DEFAULT && known.length && !known.some((m) => m.id === model)) say(ctx, `  ! "${model}" isn't on ${harness.name}'s list. It may still work; the test shows it.`);
  }
  const runner: JobRunner = { tool: harness.id, ...(model === DEFAULT ? {} : { model }) };
  const info = known.find((m) => m.id === model);
  const setting = info?.tiers && harness.headless!.tier ? 'tier' : info?.efforts?.length && harness.headless!.effort ? 'effort' : undefined;
  if (setting) {
    const suggested = rec?.model === model ? rec?.[setting] : setting === 'effort' ? 'low' : undefined;
    const values = (setting === 'tier' ? info!.tiers! : info!.efforts!);
    say(ctx, setting === 'tier' ? `\n  Which profile? ${model} picks a model for each request itself, so it takes a profile in place of an effort.` : '\n  How much effort? Low is enough for this, and the cheapest.');
    const at = Math.max(0, values.indexOf(suggested ?? values[0]!));
    runner[setting] = await pickOne(ctx, values.map((v, i) => ({ label: v, hint: v === suggested ? 'suggested' : '', value: v, on: i === at })));
  } else if (harness.headless!.effort) {
    // It takes an effort but doesn't say which its models accept.
    say(ctx, `\n  How much effort? ${harness.name} doesn't say which efforts this model takes, so its own default is the safe pick.`);
    const effort = await pickOne(ctx, [{ label: 'Its default', value: '', on: true }, ...['low', 'medium', 'high'].map((v) => ({ label: v, value: v }))]);
    if (effort) runner.effort = effort;
  }
  return runner;
}

/** Ask which harnesses do background work, with which model, and how they share it. None picked: the person skipped. `cfg` learns whose app may be used from inside. */
export async function pickRunners(ctx: Ctx, cfg: Config, tools: HarnessSpec[]): Promise<{ runners: JobRunner[]; order: Config['job']['order'] }> {
  const runners: JobRunner[] = [];
  const name = (r: JobRunner) => describeRunner(r, tools.find((a) => a.id === r.tool)?.name);
  do {
    const r = await pickRunner(ctx, cfg, tools);
    if (!r) break;
    if (!runners.some((x) => name(x) === name(r))) runners.push(r);
    say(ctx, runners.length > 1 ? `  ✓ ${runners.map(name).join(', then ')}\n` : '');
    if (r.via) say(ctx, `  ✓ ${name(r)}`);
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
  /** The question, as the step's title. */
  question: string;
  /** What the review calls it. */
  name: string;
  about: string;
  later: string;
  ask: (c: Choices) => Promise<void>;
  /** The answer, for the review. */
  answer: (c: Choices) => string;
}

const UNNAMED = 'the AI harness you run in';

const quiet = (ctx: Ctx): Ctx => ({ ...ctx, dryRun: true, out: () => {} });

const learning = (c: Choices): string => {
  if (!c.learn.on || !c.learn.runners.length) return 'Not now';
  const who = c.learn.runners.map((r) => describeRunner(r, [...c.tools, ...c.waiting].find((a) => a.id === r.tool)?.name)).join(c.learn.order === 'take-turns' ? ' and ' : ', then ');
  const back = !c.oldChats || c.learn.backfill === 0 ? 'new chats' : c.learn.backfill === 'all' ? 'new chats and all past ones' : `new chats and the last ${plural(c.learn.backfill, 'day')}`;
  return `From ${back}, with ${who}${c.learn.order === 'take-turns' && c.learn.runners.length > 1 ? ', taking turns' : ''}`;
};

/** How many chats a harness has here, and their size on disk. Only looks at the files, so it is quick. */
function chatsIn(ctx: Ctx, a: HarnessSpec): { chats: number; bytes: number } {
  const all = harnessSources(ctx, a).filter((s) => !isJobRun(s.cwd()));
  return { chats: new Set(all.map((s) => s.key)).size, bytes: all.reduce((n, s) => n + s.bytes, 0) };
}

function steps(ctx: Ctx): Step[] {
  const cfg = tryConfig(ctx) ?? structuredClone(DEFAULT_CONFIG);
  const counted = new Map<string, ReturnType<typeof chatsIn>>();
  const count = (a: HarnessSpec) => counted.get(a.id) ?? counted.set(a.id, chatsIn(ctx, a)).get(a.id)!;
  const chats = (c: Choices) => c.tools.reduce((n, a) => n + count(a).chats, 0);
  const noteFiles = (c: Choices) => [...new Set(c.tools.flatMap((a) => importFrom(quiet(ctx), a).files.map((f) => f.source)))];
  const notes = (c: Choices) => noteFiles(c).length;
  return [
    {
      question: 'Which harnesses should I work in?',
      name: 'Harnesses',
      about: 'A harness is an AI app you already use, like Copilot, Devin, Codex or Claude Code. I add my memory to each one you pick, in its own settings. Your files are backed up first, and what you wrote in them stays.',
      later: '`friday harness add`, `friday harness remove`',
      ask: async (c) => {
        const all = listed(ctx, cfg);
        for (;;) {
          const row = (a: HarnessSpec): Choice<HarnessSpec | null> => ({
            label: a.name,
            hint: cfg.harnesses.includes(a.id) ? "I'm in it" : detectHarness(ctx, a).detected ? 'found' : 'not on this computer',
            value: a,
            on: c.tools.includes(a) || c.waiting.includes(a),
          });
          const answer = await pickMany(ctx, [...all.map(row), { label: "Mine isn't listed", hint: 'I give you a prompt that adds it', value: null, on: !!c.other, apart: true }]);
          const picked = answer.filter((a) => a !== null);
          const missing = picked.filter((a) => !detectHarness(ctx, a).detected);
          c.tools = picked.filter((a) => !missing.includes(a));
          c.waiting = [];
          if (missing.length) await askMissing(ctx, c, missing, missing.every((a) => cfg.harnesses.includes(a.id)));
          c.other = answer.includes(null) ? (await ask(ctx, 'What is yours called?', c.other)) || UNNAMED : undefined;
          if (c.tools.length || c.waiting.length || c.other) return;
          say(ctx, '  ! Pick at least one, or press Ctrl-C to stop.');
        }
      },
      answer: (c) => {
        const out = loadHarnesses(ctx).filter((a) => cfg.harnesses.includes(a.id) && !c.tools.includes(a));
        return [
          c.tools.length ? list(c.tools.map((t) => t.name)) : 'None yet',
          ...(c.waiting.length ? [`${list(c.waiting.map((t) => t.name))} once ${c.waiting.length > 1 ? 'they are' : 'it is'} on this computer`] : []),
          ...(c.other ? [`${c.other === UNNAMED ? 'Yours' : c.other} with a prompt, at the end`] : []),
          ...(out.length ? [`I come out of ${list(out.map((t) => t.name))}`] : []),
        ].join('. ');
      },
    },
    {
      question: 'What would you like to call me?',
      name: 'You and me',
      about: "And what should I know about you? A line is enough, so I don't start from nothing. I learn the rest as we go.",
      later: '`friday edit soul`, `friday edit user`',
      ask: async (c) => {
        c.name = await ask(ctx, 'Call me', c.name);
        const have = cleanForPrompt(splitLearned(readText(curatedPath(ctx, 'user')) ?? '').own);
        if (have) say(ctx, `  You already told me ${plural(have.split('\n').filter(Boolean).length, 'thing')} about you.`);
        c.about = await ask(ctx, `About you${have ? ', to add' : ', like what you do'}. ${style(ctx, 'dim', 'Enter skips')}`, c.about);
      },
      answer: (c) => `You call me ${c.name}${c.about ? `. About you: "${c.about}"` : ''}`,
    },
    {
      question: 'Can I copy the instructions you already gave them?',
      name: 'Instructions',
      about: 'If you wrote instructions or notes in one of these harnesses, I keep a copy, so all of them can use it. The originals stay where they are.',
      later: '`friday harness import`',
      ask: async (c) => {
        const n = notes(c);
        if (!n) {
          say(ctx, "  There are none yet, so there's nothing to copy.");
          c.notes = false;
          return;
        }
        for (const f of noteFiles(c).slice(0, 6)) say(ctx, `      ${pretty(f, ctx)}`);
        if (n > 6) say(ctx, `      and ${n - 6} more`);
        say(ctx);
        c.notes = await confirm(ctx, `Copy ${n === 1 ? 'it' : `these ${n}`}?`, c.notes);
      },
      answer: (c) => (c.notes && notes(c) ? `Copy ${plural(notes(c), 'file')}` : 'Copy nothing'),
    },
    {
      question: 'Can I search your past chats?',
      name: 'Past chats',
      about: 'Then you can ask "how did we fix that?" in any harness, and I find it. I keep only what you and the AI wrote: no tool calls, no command output. The copy is on this computer, and making it sends nothing anywhere.',
      later: '`friday config chats.since all`, or a date',
      ask: async (c) => {
        const n = chats(c);
        if (!n) {
          say(ctx, '  There are none yet. New ones become searchable by themselves.');
          c.oldChats = true;
          return;
        }
        for (const l of rows(ctx, c.tools.filter((a) => count(a).chats).map((a) => [a.name, `${plural(count(a).chats, 'chat')}, ${size(count(a).bytes)}`]), { indent: 6 })) say(ctx, l);
        say(ctx, `  ${style(ctx, 'dim', 'That size is with tool calls. What I keep is much smaller.')}\n`);
        c.oldChats = await confirm(ctx, `Make ${n === 1 ? 'it' : `these ${n.toLocaleString('en-US')}`} searchable?`, c.oldChats);
      },
      answer: (c) => (!c.oldChats ? 'Leave them alone; only chats from today on' : chats(c) ? `Make ${plural(chats(c), 'chat')} searchable` : 'None yet'),
    },
    {
      question: 'Can I learn from your chats?',
      name: 'Learning',
      about: `While you work, I can read your finished chats and remember what matters: facts about you and your projects, decisions, how you like things done. A model in one of your harnesses does it, on that harness's quota: at most ${cfg.job.callsPerDay} calls a day. It gets only what you and the AI wrote.\n  I also count the commands you run again and again, without a model, to suggest a shortcut.`,
      later: '`friday agent on learning`, `friday agent off learning`, `friday agent update learning`',
      ask: async (c) => {
        const able = [...c.tools, ...c.waiting];
        if (!able.length) {
          say(ctx, '  I need a harness for this. Turn it on once one is added.');
          c.learn.on = false;
          return;
        }
        const past = c.oldChats && chats(c) > 0;
        const at = !c.learn.on ? 'no' : past && c.learn.backfill !== 0 ? 'past' : 'new';
        const from = await pickOne<'no' | 'new' | 'past'>(ctx, [
          { label: 'Not now', hint: 'turn it on later with friday agent on learning', value: 'no', on: at === 'no' },
          { label: 'From new chats', hint: 'the ones you have from today on', value: 'new', on: at === 'new' },
          ...(past ? [{ label: 'From past chats too', hint: 'you say how far back', value: 'past' as const, on: at === 'past' }] : []),
        ]);
        c.learn.on = from !== 'no';
        if (!c.learn.on) return;
        if (from === 'new') c.learn.backfill = 0;
        else c.learn.backfill = await askBackfill(ctx, c.learn.backfill || BACKFILL_DAYS);
        const now = c.learn.runners.filter((r) => able.some((a) => a.id === r.tool && (r.via || findCli(ctx, a))));
        if (now.length && (await confirm(ctx, `Keep ${now.map((r) => describeRunner(r, able.find((a) => a.id === r.tool)!.name)).join(', then ')}?`, true))) c.learn.runners = now;
        else {
          const picked = await pickRunners(ctx, cfg, able);
          if (!picked.runners.length) {
            c.learn.on = false;
            say(ctx, '  Then I learn nothing by myself for now. Turn it on any time with `friday agent on learning`.');
            return;
          }
          Object.assign(c.learn, picked, { inside: cfg.job.inside });
          welcome(ctx, c); // its command may have been installed just now
        }
      },
      answer: learning,
    },
    ...(shellProfile(ctx) && pathCommand(ctx)
      ? [
          {
            question: 'Can I add the `friday` command to your terminal?',
            name: 'Terminal',
            about: `Then \`friday\` works in any terminal. It takes one line in ${pretty(shellProfile(ctx)!, ctx)}, which adds my folder to your PATH.`,
            later: `delete the lines between "friday:start" and "friday:end" in ${pretty(shellProfile(ctx)!, ctx)}`,
            ask: async (c: Choices) => {
              c.path = (await confirm(ctx, 'Add it?', true)) ? shellProfile(ctx) : undefined;
            },
            answer: (c: Choices) => (c.path ? `Add the \`friday\` command, in ${pretty(c.path, ctx)}` : 'Leave it as it is'),
          },
        ]
      : []),
  ];
}

/** Harnesses that were picked but aren't here: nothing is written for them, unless the person knows better. `kept`: Friday is in them already, so staying is the answer Enter gives. */
async function askMissing(ctx: Ctx, c: Choices, missing: HarnessSpec[], kept: boolean): Promise<void> {
  const one = missing.length === 1;
  say(ctx, `\n  I can't find ${list(missing.map((a) => a.name))} on this computer.`);
  const next = await pickOne<'wait' | 'leave' | 'anyway'>(ctx, [
    { label: `Wait for ${one ? 'it' : 'them'}`, hint: `I write nothing now, and add myself once I see ${one ? 'it' : 'them'} here`, value: 'wait', on: !kept },
    { label: `Leave ${one ? 'it' : 'them'} out`, value: 'leave' },
    { label: `${one ? 'It is' : 'They are'} here`, hint: `I missed ${one ? 'it' : 'them'}, so add me anyway`, value: 'anyway', on: kept },
  ]);
  if (next === 'wait') c.waiting = missing;
  if (next === 'anyway') c.tools = loadHarnesses(ctx).flatMap((a) => [...c.tools, ...missing].filter((t) => t.id === a.id));
}

/** Walk through setup. Returns the answers once the person confirms them, or null when they stop. */
export async function askSetup(ctx: Ctx, c: Choices): Promise<Choices | null> {
  const all = steps(ctx);
  const again = !!tryConfig(ctx)?.harnesses.length;
  say(ctx, title(ctx, 'Friday setup'));
  say(ctx, again ? '  This is how I am set up now. Change what you like.' : "  I'm Friday, a personal AI that lives inside the harnesses you already use, the same in each.");
  say(ctx, `  ${all.length} questions. Enter takes the suggested answer. Nothing changes until you confirm.`);
  const run = async (i: number) => {
    const s = all[i]!;
    say(ctx, `\n${title(ctx, `${i + 1} of ${all.length}  ${s.question.replace(/`/g, '')}`)}`);
    say(ctx, `  ${s.about}`);
    say(ctx, `  ${style(ctx, 'dim', 'Change it later:')} ${s.later}\n`);
    await s.ask(c);
  };
  for (let i = 0; i < all.length; i++) await run(i);
  for (;;) {
    welcome(ctx, c);
    say(ctx, `\n${title(ctx, "Here's what I'll do")}`);
    for (const l of rows(ctx, all.map((s) => [s.name, s.answer(c)]))) say(ctx, l);
    say(ctx);
    const next = await pickOne<number | 'go' | 'stop'>(ctx, [
      { label: 'Go ahead', value: 'go', on: true },
      ...all.map((s, i) => ({ label: `Change: ${s.name}`, value: i })),
      { label: 'Stop here', hint: 'nothing is changed', value: 'stop' as const },
    ]);
    if (next === 'go') return c;
    if (next === 'stop') return null;
    await run(next);
  }
}

// ---------- doing it ----------

/** Set Friday up as chosen, a line per part as it happens. */
export function applySetup(ctx: Ctx, c: Choices): void {
  say(ctx, title(ctx, ctx.dryRun ? 'What setup would do' : 'Setting up'));
  const again = !!tryConfig(ctx)?.harnesses.length;
  if (!tryConfig(ctx)) {
    initHome(ctx, { name: c.name });
    say(ctx, `  ✓ My memory: ${pretty(ctx.fridayHome, ctx)}`);
  } else if (c.name !== identityName(ctx)) renameAi(ctx, c.name);
  // A dry run hasn't written friday.json, so the rest of it works from the defaults.
  const cfg = tryConfig(ctx) ?? structuredClone(DEFAULT_CONFIG);
  if (c.about && !ctx.dryRun && teach(ctx, cfg, c.about, { as: 'user', from: 'you' }).status === 'added') say(ctx, '  ✓ What you told me about you: in USER.md');
  if (c.learn.inside) cfg.job.inside = c.learn.inside;
  // The launcher first, so hooks and the MCP server are written to start Friday through it.
  ensureLauncher(ctx);
  if (c.path && addToPath(ctx, c.path)) say(ctx, `  ✓ The \`friday\` command: in ${pretty(c.path, ctx)}`);

  const leaving = loadHarnesses(ctx).filter((a) => cfg.harnesses.includes(a.id) && !c.tools.includes(a));
  const { backup } = withBackup(ctx, cfg, 'install', [...c.tools, ...leaving], () => {
    for (const a of leaving) {
      const r = takeOut(ctx, cfg, a);
      say(ctx, `  ✓ ${a.name}: I'm out of it`);
      for (const w of r.warnings) say(ctx, `    ! ${w}`);
    }
    for (const a of c.tools) addTool(ctx, cfg, a, c.mcp ?? !cfg.noMcp?.includes(a.id));
  });
  if (leaving.length) removeMadeFolders(ctx);
  if (c.tools.length) say(ctx);
  cfg.waiting = c.waiting.map((a) => a.id);
  if (c.waiting.length) say(ctx, `  · ${list(c.waiting.map((a) => a.name))}: not here yet, so nothing was written`);

  if (c.notes) {
    const n = c.tools.reduce((sum, a) => sum + importFrom(ctx, a).files.length, 0);
    if (n) say(ctx, `  ✓ Your instructions: ${plural(n, 'file')} copied`);
  }
  cfg.chats.since = c.oldChats ? 'all' : cfg.chats.since === 'all' ? dayKey(ctx.now()) : cfg.chats.since;
  cfg.job.enabled = c.learn.on;
  cfg.job.order = c.learn.order;
  if (c.learn.runners.length) cfg.job.runners = c.learn.runners;
  if (!ctx.dryRun) {
    saveConfig(ctx, cfg);
    if (c.oldChats && c.tools.some((a) => harnessSources(ctx, a).length)) step(ctx, 'Past chats: copying what you and the AI wrote', () => archiveSessions(ctx), (r) => `Past chats: ${plural(r.total, 'chat')} searchable${r.bytes ? `, ${size(r.bytes)}` : ''}`);
  }
  const s = applySchedule(ctx, cfg, c.learn.on ? (c.oldChats ? c.learn.backfill : 0) : undefined);
  say(ctx, c.learn.on ? `  ✓ Learning: ${learning(c).replace('From', 'from')}` : '  · Learning: not now');
  if (s.manual) say(ctx, `  ${scheduleProblem(s)}`);
  if (!ctx.dryRun) {
    markApplied(ctx);
    if (cfg.git) gitCommit(ctx, `friday: install ${[...c.tools, ...c.waiting].map((a) => a.id).join(', ')}`);
  }
  if (ctx.dryRun) {
    say(ctx, '\nNothing was changed.');
    return;
  }
  const other = otherNote(ctx);
  const path = other ? undefined : pathCommand(ctx);
  say(ctx, `\n${title(ctx, `${c.name} is ready`)}`);
  if (other) say(ctx, `  ! ${other}`);
  if (path && !c.path) say(ctx, `  To run \`friday\` from any terminal, add its folder to your PATH:\n      ${path}`);
  if (c.path) say(ctx, '  Open a new terminal, so it finds the `friday` command.');
  if (c.tools.length) say(ctx, `  Start a new chat in ${c.tools.length > 1 ? 'any of your harnesses' : c.tools[0]!.name} and ask me: "What do you know about me?"`);
  if (c.waiting.length) say(ctx, `  Once ${list(c.waiting.map((a) => a.name))} ${c.waiting.length > 1 ? 'are' : 'is'} here, your next \`friday\` command adds me. Nothing runs to watch for ${c.waiting.length > 1 ? 'them' : 'it'}.`);
  if (c.other) {
    say(ctx, `\n  To add ${c.other === UNNAMED ? 'yours' : c.other}, paste this into it, or into any AI here that can run commands:\n`);
    say(ctx, `      ${harnessPrompt(ctx, c.other)}`);
    say(ctx, '\n  Get it again with `friday harness prompt`.');
  }
  say(ctx);
  for (const l of rows(ctx, [
    ["See what's going on", '`friday status`'],
    ['Change a setting', '`friday config`, or `friday install` again'],
    // After a first install that would leave my memory and the learning behind: removing me is the way back.
    ...(backup && again ? [['Undo in your harnesses', '`friday backup restore`'] as [string, string]] : []),
    ['Need help?', '`friday --help`'],
    ['Remove me', '`friday uninstall`'],
  ])) say(ctx, l);
}

/** Put Friday into one harness, a line per part as it is added. */
export function addTool(ctx: Ctx, cfg: Config, a: HarnessSpec, mcp = true): void {
  say(ctx, `\n  ${style(ctx, 'bold', a.name)}`);
  const part = (what: string, where: string) => say(ctx, `    ✓ ${what.padEnd(14)}${where}`);
  // MCP first, so the instructions already point at the MCP tools.
  const without = (cfg.noMcp ?? []).filter((id) => id !== a.id);
  cfg.noMcp = mcp ? without : [...without, a.id];
  const servers = mcp && a.mcp ? step(ctx, 'MCP server', () => registerMcp(ctx, cfg, a), (reports) => {
    const on = reports.filter((r) => r.status === 'registered' || r.status === 'current');
    return on.length ? `${'MCP server'.padEnd(14)}${list(on.map((r) => r.name))}` : undefined;
  }, 4) : [];
  const r = installHarness(ctx, cfg, a, part);
  for (const w of [...installWarnings(ctx, r), ...mcpWarnings(servers)]) say(ctx, `    ! ${w}`);
  cfg.waiting = cfg.waiting.filter((id) => id !== a.id);
  if (!ctx.dryRun) addHarness(ctx, cfg, a.id);
}

/** Add Friday to the harnesses that were picked before they were here and have turned up since. */
export function addArrived(ctx: Ctx, cfg: Config): HarnessSpec[] {
  const here = arrived(ctx, cfg);
  if (!here.length) return [];
  withBackup(ctx, cfg, 'install', here, () => {
    for (const a of here) {
      say(ctx, `  ${a.name} is on this computer now, so Friday goes into it.`);
      addTool(ctx, cfg, a, !cfg.noMcp?.includes(a.id));
    }
  });
  say(ctx);
  return here;
}

/** Take Friday out of one harness. Returns the files it was in, and what couldn't be removed. */
export function takeOut(ctx: Ctx, cfg: Config, a: HarnessSpec): { files: string[]; warnings: string[] } {
  // Out of the list first, so a skills folder is cleaned once its last user goes.
  const before = [...cfg.harnesses];
  cfg.harnesses = cfg.harnesses.filter((h) => h !== a.id);
  const files = uninstallHarness(ctx, cfg, a);
  const failed = unregisterMcp(ctx, cfg, a).filter((r) => r.status === 'failed');
  const hooks = a.hooks && !ctx.dryRun && hasOurHooks(readText(resolvePath(a.hooks.file, ctx))) ? pretty(resolvePath(a.hooks.file, ctx), ctx) : undefined;
  if (ctx.dryRun) cfg.harnesses = before;
  else removeHarness(ctx, cfg, a.id);
  return { files, warnings: [...(hooks ? [`Friday's hooks are still in ${hooks}, because I couldn't change that file. Take out the ones that end in \`--tool ${a.id}\` by hand.`] : []), ...failed.map((r) => `MCP server ${r.name} couldn't be removed: ${r.detail || 'the harness refused'}. To try by hand: ${r.manual}`)] };
}

function renameAi(ctx: Ctx, name: string): void {
  const file = curatedPath(ctx, 'soul');
  const text = readText(file) ?? '# Soul\n';
  const line = /^(\s*-?\s*Name:\s*).+$/im;
  writeText(ctx, file, line.test(text) ? text.replace(line, (_m, lead: string) => `${lead}${name}`) : text.replace(/^(# .*\n)?/, (h) => `${h}- Name: ${name}\n`));
  say(ctx, `  ✓ You call me ${name} now`);
}

/** Read the config, creating ~/.friday first when it isn't there: naming a tool is enough to start. */
export function ensureHome(ctx: Ctx, name?: string): Config {
  if (!tryConfig(ctx) && readText(`${ctx.fridayHome}/friday.json`) === null) initHome(ctx, { name });
  return ctx.dryRun ? (tryConfig(ctx) ?? structuredClone(DEFAULT_CONFIG)) : loadConfig(ctx);
}
