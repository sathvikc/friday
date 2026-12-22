#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Ctx, createCtx, FridayError, pretty, resolvePath } from './context.js';
import { type Config, loadConfig, saveConfig } from './config.js';
import { initHome } from './home.js';
import { detectAdapter, getAdapter, loadAdapters } from './adapters/registry.js';
import { checkAdapter, newAdapter } from './adapters/check.js';
import { describeChanges } from './changes.js';
import { ensureLauncher, isOurLauncher, launcherPath, type LauncherReport, updateSelf, versionLine } from './self.js';
import { addHarness, describeReport, footprint, installAdapter, pendingSync, removeHarness, syncAll, uninstallAdapter } from './install.js';
import { dayKey, forget, recall, remember, saveConversation, teach, teachSkill } from './memory.js';
import { searchTranscripts, sessionConversation } from './transcripts.js';
import { archiveSessions, searchArchive, sessionsDir } from './archive.js';
import { migrateLayout } from './layout.js';
import { statusLines } from './status.js';
import { detectSource, projectInfo } from './source.js';
import { ensureTopic, listTopics, readTopic, teachProject, teachTopic, topicContext, topicName } from './scopes.js';
import { modelInstructions, renderInstructions } from './instructions.js';
import type { AdapterSpec } from './adapters/types.js';
import { BASE_TEMPLATE } from './templates.js';
import { listFacts, scanRepeats } from './facts.js';
import { spawnSync } from 'node:child_process';
import { CURATED, curatedPath } from './memory.js';
import { findBin, isWriteDenied, readText, removePath, writeText } from './fsx.js';
import { doctor } from './doctor.js';
import { gitCommit, gitLog, gitUndo } from './git.js';
import { findBackup, listBackups, restoreBackup, withBackup } from './backup.js';
import { describeMcp, registerMcp, SERVER_PRESETS, unregisterMcp } from './mcp-register.js';
import { serve } from './mcp.js';
import { type ImportReport, importFrom } from './import.js';
import { describeJob, type JobRunner, jobRunners, proposals, releaseLock, review, runJob, runnerCtx, takeLock } from './job.js';
import { type CuratorRun, describeCurator, restoreItem, runCurator, setPinned } from './curator.js';
import { checkRunner, describeRunner, modelRows, modelsFor } from './models.js';
import { installSchedule, removeSchedule } from './schedule.js';
import { markIdeas, readIdeas, suggest } from './ideas.js';
import { HOOK_EVENTS, type HookInput, logHookError, runHook, runUserHook } from './hooks.js';
import type { HookEvent } from './adapters/types.js';
import { activityLines, describeActivity, pollActivity } from './activity.js';
import { approveTool, buildQueuedTools, describeQueue, readQueue, rejectTool, wantTool } from './toolqueue.js';
import { describeTools, getTool, runTool, scaffoldTool } from './tools.js';
import { describePrograms, digestLines, getProgram, loadPrograms, markDone, runProgram, runPrograms, setEnabled } from './programs.js';

const HELP = `friday: one personal AI across Devin, GitHub Copilot, Codex and Claude Code.

Setup
  friday init [--name <name>]          Create ~/.friday (soul, user, rules, memory, skills)
  friday install [tool...] [--all]     Add Friday to tools (asks which; --yes = every tool found;
                                       --no-mcp skips registering the MCP server;
                                       --import / --no-import answers the import question;
                                       --backfill <days|all> how far back the job reads sessions)
  friday uninstall [tool...] [--all]   Remove Friday cleanly (your own content is left untouched)
  friday sync [--diff]                 Re-render every installed tool after editing ~/.friday; lists what changed
  friday diff                          What a sync would change in each tool, line by line; writes nothing
  friday update [--check] [--branch]   Move to the newest release (vX.Y.Z tag), build and sync; --branch follows the tracked branch
  friday version                       Version, and the branch and commit this build came from
  friday status                        What runs in the background, what waits on you, what you built, where work stands
  friday doctor                        Check memory sizes and each tool's state
  friday adapters [--json]             List supported tools, paths and capabilities
  friday adapter new <id> [--like <tool>] [--name N]   Start an adapter for a tool Friday doesn't ship
  friday adapter check <id | file.json>   What each part of an adapter would do on this machine
  friday render <tool> [--model <id>]  Print exactly what a tool receives (and what a model adds at start)
  friday edit <soul|user|rules|...>    Open a memory file in your editor, then sync every tool
  friday template [--eject]            Print the instruction template (--eject: copy it to edit)

Memory
  friday remember [--tag <t>] "<fact>"                   Add a note to today's journal (tool + project detected)
  friday recall "<keywords>" [--limit n]                  Search everything Friday knows
  friday teach [--as user|rule|memory] "<text>"             Global: every tool, every session
  friday teach --project "<preference>"                   This repo only: shown at the start of its sessions
  friday teach --topic <name> "<preference>"              One subject: brought in when a prompt names it
  friday topic [list | show <name> | new <name> [--description D] [--when "a, b"] [--projects owner/repo]]
                                                          Topics: memory for a subject or concept, across repos
  friday teach --skill <name> --description "<when>" <steps | ->   Create a skill in every tool
  friday recall ... --deep                                 Also search the tools' local transcripts
  friday save-conversation [--title t] <--session | - | --file f>   Save a conversation verbatim (--session: copy it from this session's transcript)
  friday forget "<keywords>" [--yes]                      Show matches; --yes deletes them
  friday archive                                          Copy every tool's sessions (messages only) to ~/.friday/memory/sessions
  friday files                                            Everything Friday wrote outside ~/.friday
  friday backup [list|create|restore [n|id]]              Snapshots of those files (last 5 kept)
  friday mcp                                              MCP server over stdio (tools start it; registered at install)
  friday hook <start|prompt|end|compact> --tool <id>      Session hook (tools run it; installed with Friday)
  friday hook run <name> --tool <id>                      Your hook in ~/.friday/hooks/<name> (tools run it)
  friday import [tool...]                                 Copy what the tools already know into ~/.friday/memory/imports
  friday job [status | run | on [--backfill n] | off]     Background job: distills finished sessions into memory
  friday job use <tool>[/model[/effort|tier]] ...          Who does background work, tried in order
  friday models [tool...] [--refresh] [--json]            Models each tool takes: context, effort, tiers, price
  friday review [--accept 1,2] [--reject 3]               Keep or drop what the job proposes for USER and RULES
  friday activity [--days 7] | poll | status              What happened in your trackers and code hosts (logged without a model)
  friday program [list | run <name> [--force] | on <name> | off <name>]   Scheduled checks (~/.friday/programs)
  friday digest [--all] | done <n,...>                    What programs found; tick what's handled
  friday tool [list | run <name> [args...] | new <name> [--description D] [--system S] [--auth token|cookie|cli|none] [--secret-env VAR]]
                                                          Saved tools: one call that returns only what's needed
  friday tool want <name> "<system, calls made, fields needed>"   Note a tool idea; background work drafts it
  friday tool [queue | approve <name> | reject <name>]    Tool ideas and drafts waiting for you
  friday suggest <skill|tool|agent|subagent|hook> <name> "<why>"   Keep an idea for the user; session start asks
  friday ideas [list [--all] | done <n,...> | reject <n,...>]      Ideas waiting for the user's yes
  friday facts [--all] | facts scan                               Each project's memory: summary, preferences, learned and counted facts
  friday server [list | add <name> [-- <command...>] | remove <name>]
                                                          MCP servers for every tool (preset: browser)
  friday curator [status | run | restore <name> | pin <name> | unpin <name>]
                                                          Weekly tidy: unused skills, tools, topics archived, never deleted
  friday history [-n 20]                                  Recent memory changes
  friday undo                                             Revert the last memory change

Flags
  --dry-run   Show what would change without writing anything
  --from <x>  Override the detected source tool (rarely needed)
  FRIDAY_HOME overrides ~/.friday

Tools: devin, copilot (VS Code, Copilot CLI, Copilot app), codex, claude`;

const BOOL_FLAGS = new Set(['branch', 'check', 'diff', 'dry-run', 'project', 'all', 'yes', 'json', 'force', 'help', 'version', 'eject', 'deep', 'no-mcp', 'session', 'import', 'no-import']);

interface Args {
  cmd: string;
  pos: string[];
  flags: Record<string, string | boolean>;
  multi: Record<string, string[]>;
}

export function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const multi: Record<string, string[]> = {};
  let rest = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (rest || a === '-' || !a.startsWith('-')) {
      pos.push(a);
      continue;
    }
    if (a === '--') {
      rest = true;
      continue;
    }
    let name = a.replace(/^--?/, '');
    let value: string | boolean | undefined;
    const eq = name.indexOf('=');
    if (eq !== -1) {
      value = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (name === 'h') name = 'help';
    if (name === 'v') name = 'version';
    if (value === undefined) {
      if (BOOL_FLAGS.has(name)) value = true;
      else {
        const next = argv[i + 1];
        if (next === undefined) throw new FridayError(`--${name} needs a value`);
        value = next;
        i++;
      }
    }
    flags[name] = value;
    (multi[name] ??= []).push(String(value));
  }
  return { cmd: pos.shift() ?? 'help', pos, flags, multi };
}

function str(args: Args, name: string): string | undefined {
  const v = args.flags[name];
  return typeof v === 'string' ? v : undefined;
}

/** Longest line `recall` prints; the file and line it names hold the rest. */
const RECALL_LINE_MAX = 400;

function textArg(args: Args): string {
  const joined = args.pos.join(' ');
  if (joined === '-') return fs.readFileSync(0, 'utf8');
  return joined;
}

function version(): string {
  return versionLine();
}

/** The launcher line for install and sync: said when written, with the PATH line to add when its folder isn't on PATH. */
function describeLauncher(ctx: Ctx, r: LauncherReport): string[] {
  const lines: string[] = [];
  if (r.status === 'written') lines.push(`Launcher ${pretty(r.path, ctx)}: runs Friday with any Node version, so hooks and the MCP server keep working when you switch or remove one.`);
  if (r.status === 'foreign') lines.push(`! Launcher: ${pretty(r.path, ctx)} exists and isn't Friday's, so it was left alone; hooks use this Node directly.`);
  if (r.status === 'written' && r.pathHint) lines.push(`  Add its folder to PATH in your shell profile to run \`friday\` from anywhere: ${r.pathHint}`);
  return lines;
}

const BACKFILL_DAYS = 90;

/**
 * A hook's input from stdin. Read as a stream, not with readFileSync(0): a tool that hands over a non-blocking pipe
 * makes that throw EAGAIN (seen from VS Code on a work Mac), and the hook then ran with no input. A tool that never
 * closes stdin gets `ms` to send it.
 */
export function readHookInput(ms = 3000, stdin: NodeJS.ReadStream = process.stdin): Promise<string> {
  if (stdin.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    let data = '';
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stdin.removeAllListeners('data');
      stdin.destroy();
      resolve(data);
    };
    const timer = setTimeout(done, ms);
    stdin.setEncoding('utf8');
    stdin.on('data', (c: string) => (data += c));
    stdin.once('end', done);
    stdin.once('error', done);
  });
}

/** `--backfill` or an answer to the backfill question: a number of days or "all". */
function parseBackfill(v: string | undefined, fallback: number | 'all'): number | 'all' {
  const t = (v ?? '').trim().toLowerCase();
  if (!t) return fallback;
  if (t === 'all' || t === 'unlimited' || t === 'forever') return 'all';
  const n = Number(t);
  if (!Number.isInteger(n) || n < 0) throw new FridayError(`Backfill is a number of days or "all", not "${v}".`);
  return n;
}

function describeImport(ctx: Ctx, out: (l: string) => void, r: ImportReport): void {
  const fresh = r.files.filter((f) => f.status !== 'same');
  out(`Import from ${r.tool}: ${r.files.length ? `${r.files.length} file(s)${fresh.length < r.files.length ? `, ${fresh.length} changed` : ''}` : 'nothing found'}`);
  for (const f of fresh) out(`  ${f.status === 'new' ? 'copied ' : 'updated'}  ${pretty(f.source, ctx)}`);
  for (const f of r.removed) out(`  removed  ${pretty(f, ctx)} (its source is gone)`);
}

/**
 * `tool[/model[/setting]]` as a runner; the setting is a routing tier when the model is a router, else
 * an effort level. A number picks from `offered` (the install question).
 */
function parseRunner(ctx: Ctx, cfg: Config, spec: string, offered: JobRunner[] = []): JobRunner {
  const t = spec.trim();
  if (/^\d+$/.test(t)) {
    const r = offered[Number(t) - 1];
    if (!r) throw new FridayError(`${t} isn't one of the options.`);
    return r;
  }
  const [tool, model, setting] = t.split('/');
  const adapter = getAdapter(ctx, tool!);
  if (!adapter.headless) throw new FridayError(`${adapter.name} can't run headless, so it can't do background work.`);
  const r: JobRunner = { tool: adapter.id, ...(model ? { model } : {}) };
  if (setting) {
    const m = modelsFor(ctx, cfg, adapter).find((x) => x.id === model);
    if (m?.router || m?.tiers?.includes(setting)) r.tier = setting;
    else r.effort = setting;
  }
  return r;
}

/** Set job.runners, warning (not failing) when the catalog says a setting doesn't fit: catalogs lag. */
function useRunners(ctx: Ctx, cfg: Config, out: (l: string) => void, runners: JobRunner[]): void {
  for (const r of runners) {
    const problem = checkRunner(modelsFor(ctx, cfg, getAdapter(ctx, r.tool)), r);
    if (problem) out(`Note: ${problem}.`);
  }
  cfg.job.runners = runners;
  if (!ctx.dryRun) saveConfig(ctx, cfg);
}

/** Install or remove the scheduled background job to match friday.json. `backfill` sets how far back it reads. */
function setupJob(ctx: Ctx, cfg: Config, out: (l: string) => void, backfill?: number | 'all'): void {
  const runners = jobRunners(ctx, cfg);
  // The activity log and digest programs need no model, so they keep the schedule even without a runner.
  const modelFree = cfg.activity.enabled && cfg.harnesses.length > 0;
  if (!cfg.job.enabled || (!runners.length && !modelFree)) {
    // Not set up yet: still keep how far back it should read, so status and a later `job on` agree with what was asked.
    if (!cfg.job.liveFrom && (backfill !== undefined || cfg.job.backfillDays !== 0)) {
      cfg.job.backfillDays = backfill ?? 0;
      if (!ctx.dryRun) saveConfig(ctx, cfg);
    }
    for (const f of removeSchedule(ctx).files) out(`Background job: removed ${pretty(f, ctx)}`);
    if (cfg.job.enabled && cfg.harnesses.length) out('Background job: off, no installed tool can run headless (Claude Code or Codex).');
    return;
  }
  if (!cfg.job.liveFrom) {
    cfg.job.liveFrom = ctx.now().toISOString();
    cfg.job.backfillDays = backfill ?? 0;
  } else if (backfill !== undefined) cfg.job.backfillDays = backfill;
  cfg.job.path = ctx.env.PATH ?? cfg.job.path;
  if (!ctx.dryRun) saveConfig(ctx, cfg);
  const r = installSchedule(ctx, cfg);
  const back =
    cfg.job.backfillDays === 'all'
      ? ', reading all past sessions'
      : cfg.job.backfillDays
        ? `, reading the last ${cfg.job.backfillDays} days`
        : `, reading sessions since ${cfg.job.liveFrom!.slice(0, 10)} (\`friday job on --backfill <days|all>\` reads older ones)`;
  const what = runners.length
    ? `every ${cfg.job.every} min with ${runners.map((x) => describeRunner(x, x.adapter.name)).join(', then ')}${back}, at most ${cfg.job.callsPerDay} calls a day`
    : `every ${cfg.job.every} min for the activity log and programs; no installed tool can run headless, so sessions aren't distilled`;
  if (r.status === 'active') out(`Background job: on, ${what}. \`friday job\` shows progress, \`friday review\` what it proposes.`);
  else out(`Background job: set up (${what}), but not scheduled. Run:\n  ${r.manual ?? 'friday job run'}`);
}

/** After any memory change: re-render every tool so the next session anywhere sees it. */
function afterChange(ctx: Ctx, cfg: Config, message: string): void {
  syncAll(ctx, cfg, { tolerateDenied: true });
  if (cfg.git) gitCommit(ctx, message);
  const pending = pendingSync(ctx);
  if (pending.length) ctx.out(`Note: this sandbox can't write ${pending.join(', ')} config, so those tools refresh at the next \`friday sync\` run outside it.`);
}

function reportCurator(ctx: Ctx, cfg: Config, c: CuratorRun): void {
  const parts = [
    c.stale.length ? `stale ${c.stale.join(', ')}` : '',
    c.archived.length ? `archived ${c.archived.join(', ')}` : '',
    c.merged.length ? `merged ${c.merged.map((m) => `${m.fold.join('+')} into ${m.keep}`).join(', ')}` : '',
    c.error ? `! ${c.error}` : '',
  ].filter(Boolean);
  ctx.out(`Curator: ${parts.length ? parts.join('; ') : 'nothing to tidy'}.`);
  if (c.archived.length || c.merged.length) afterChange(ctx, cfg, `friday: curator${c.archived.length ? ` archive ${c.archived.length}` : ''}${c.merged.length ? ` merge ${c.merged.length}` : ''}`);
  else if (cfg.git && !ctx.dryRun && c.stale.length) gitCommit(ctx, 'friday: curator marks');
}

/** Turn a sandbox refusal on ~/.friday into a fix the user can apply. */
export function explainWriteDenied(ctx: Ctx, e: NodeJS.ErrnoException): string {
  const where = e.path ? pretty(e.path, ctx) : 'a file';
  const home = ctx.fridayHome.split('\\').join('/');
  const lines = [`can't write ${where} (${e.code}). The tool running this command is probably sandboxed.`];
  if (e.path && !path.relative(ctx.fridayHome, e.path).startsWith('..')) {
    lines.push(
      `  Codex: \`friday install codex\` adds ${pretty(ctx.fridayHome, ctx)} to [sandbox_workspace_write].writable_roots in ~/.codex/config.toml.`,
      `         With permission profiles, add \`"${home}" = "write"\` under [permissions.<profile>.filesystem] instead.`,
      `  Devin (only with --sandbox): add a Write(...) scope for ${pretty(ctx.fridayHome, ctx)} to permissions.allow in ~/.config/devin/config.json.`,
    );
  }
  return lines.join('\n');
}

/** Let the user choose which tools share Friday. Found tools are pre-selected. */
export async function pickAdapters(ctx: Ctx, cfg: Config): Promise<AdapterSpec[]> {
  const all = loadAdapters(ctx);
  const found = all.map((a) => detectAdapter(ctx, a).detected);
  ctx.out('Which tools should share Friday?');
  all.forEach((a, i) => {
    const tags = [found[i] ? 'found' : 'not found', cfg.harnesses.includes(a.id) ? 'installed' : ''].filter(Boolean).join(', ');
    ctx.out(`  ${i + 1}. [${found[i] ? 'x' : ' '}] ${a.name.padEnd(16)} ${tags}`);
  });
  const answer = (await ctx.prompt('Numbers or names, comma-separated. Enter = the [x] ones, a = all, q = cancel: ')).trim().toLowerCase();
  if (answer === 'q') return [];
  if (answer === 'a' || answer === 'all') return all;
  if (answer === '') {
    const picked = all.filter((_a, i) => found[i]);
    if (!picked.length) throw new FridayError('None of the supported tools were found. Type their numbers or names instead.');
    return picked;
  }
  const picked: AdapterSpec[] = [];
  for (const token of answer.split(/[\s,]+/).filter(Boolean)) {
    const n = Number(token);
    const a = Number.isInteger(n) ? all[n - 1] : all.find((x) => x.id === token || x.name.toLowerCase() === token);
    if (!a) throw new FridayError(`"${token}" isn't one of the options.`);
    if (!picked.includes(a)) picked.push(a);
  }
  return picked;
}

async function selectAdapters(ctx: Ctx, args: Args, cfg: Config, mode: 'install' | 'uninstall'): Promise<AdapterSpec[]> {
  const all = loadAdapters(ctx);
  if (args.pos.length) return args.pos.map((id) => getAdapter(ctx, id));
  if (mode === 'install' && !args.flags.all && !args.flags.yes && ctx.interactive) return pickAdapters(ctx, cfg);
  if (args.flags.all) return mode === 'install' ? all : all.filter((a) => cfg?.harnesses.includes(a.id));
  if (mode === 'uninstall') return all.filter((a) => cfg?.harnesses.includes(a.id));
  const found = all.filter((a) => detectAdapter(ctx, a).detected);
  if (!found.length) {
    throw new FridayError(`No supported tools found. Name them explicitly: friday install ${all.map((a) => a.id).join(' ')}`);
  }
  return found;
}

function readConfigSafe(ctx: Ctx): Config | undefined {
  try {
    return loadConfig(ctx);
  } catch {
    return undefined;
  }
}

export async function run(argv: string[], ctx: Ctx = createCtx()): Promise<number> {
  // `tool run <name> ...`: everything after the name belongs to the tool, flags included.
  let toolArgs: string[] = [];
  // `server add <name> -- <command...>`: the server's command is taken whole.
  if (argv[0] === 'server' && argv[1] === 'add' && argv.indexOf('--') > 2) {
    toolArgs = argv.slice(argv.indexOf('--') + 1);
    argv = argv.slice(0, argv.indexOf('--'));
  } else if (argv[0] === 'tool' && argv[1] === 'run' && argv.length > 3) {
    toolArgs = argv.slice(3);
    if (toolArgs[0] === '--') toolArgs = toolArgs.slice(1);
    argv = argv.slice(0, 3);
  }
  const args = parseArgs(argv);
  ctx.dryRun = !!args.flags['dry-run'];
  const homeFlag = typeof args.flags.home === 'string' ? args.flags.home : undefined;
  if (homeFlag) ctx = { ...ctx, fridayHome: path.resolve(ctx.cwd, homeFlag) };
  const out = ctx.out;
  if (args.flags.version || args.cmd === 'version') {
    out(version());
    return 0;
  }
  if (args.flags.help || args.cmd === 'help') {
    out(HELP);
    return 0;
  }
  // A home from an older layout is brought up to date first, once (layout.ts). Hooks and the MCP
  // server print nothing about it: their stdout belongs to the tool.
  const moved = migrateLayout(ctx);
  if (moved) {
    if (readConfigSafe(ctx)?.git) gitCommit(ctx, 'friday: move memory under memory/');
    if (args.cmd !== 'hook' && args.cmd !== 'mcp') out(`Friday moved its files to the new layout: ${[...moved.moved, ...moved.merged].join(', ')}${moved.removed.length ? `; removed unedited ${moved.removed.join(', ')}` : ''}.`);
  }

  switch (args.cmd) {
    case 'init': {
      const r = initHome(ctx, { name: str(args, 'name') });
      out(r.created.length ? `Created ${pretty(ctx.fridayHome, ctx)} (${r.created.length} files${r.git ? ', git history on' : ''}).` : `${pretty(ctx.fridayHome, ctx)} already set up.`);
      out('Next: fill in USER.md and SOUL.md, then run `friday install`.');
      return 0;
    }

    case 'install': {
      const cfg = loadConfig(ctx);
      const adapters = await selectAdapters(ctx, args, cfg, 'install');
      if (!adapters.length) {
        out('Nothing selected.');
        return 0;
      }
      // The launcher first, so hooks and the MCP server are written to start Friday through it.
      for (const l of describeLauncher(ctx, ensureLauncher(ctx))) out(l);
      const { backup } = withBackup(ctx, cfg, 'install', adapters, () => {
        for (const a of adapters) {
          out(`${a.name}`);
          // MCP first, so the rendered instructions already point at the MCP tools.
          const mcp = args.flags['no-mcp'] ? [] : registerMcp(ctx, cfg, a);
          for (const l of describeReport(ctx, installAdapter(ctx, cfg, a))) out(l);
          for (const l of describeMcp(mcp)) out(l);
          if (!ctx.dryRun) addHarness(ctx, cfg, a.id);
        }
      });
      if (backup) out(`Backup ${backup} (\`friday backup restore\` undoes this install).`);

      // Import what the chosen tools already know, and let the job learn from their past sessions.
      const withImport = args.flags['no-import']
        ? false
        : args.flags.import || args.flags.yes
          ? true
          : ctx.interactive
            ? !/^n/i.test(
                (await ctx.prompt(`\nImport what ${adapters.map((a) => a.name).join(', ')} already know, and learn from your past sessions? [Y/n] `)).trim(),
              )
            : false;
      if (withImport) for (const a of adapters) describeImport(ctx, out, importFrom(ctx, a));
      // How far back the job reads: --backfill, else asked when importing (people who keep every
      // transcript may want all of it), else only sessions from now on.
      let backfill: number | 'all' | undefined = str(args, 'backfill') !== undefined ? parseBackfill(str(args, 'backfill'), BACKFILL_DAYS) : undefined;
      if (backfill === undefined && withImport) {
        backfill = ctx.interactive && !args.flags.yes ? parseBackfill(await ctx.prompt(`How many days back should it read? (a number, or "all") [${BACKFILL_DAYS}] `), BACKFILL_DAYS) : BACKFILL_DAYS;
      }
      // Who does background work. Enter keeps the recommended order (the cheapest capable setting of
      // each tool); numbers reorder or drop, `tool/model/effort` picks anything `friday models` lists.
      if (ctx.interactive && !args.flags.yes && !cfg.job.runners.length && cfg.job.enabled) {
        const offered = jobRunners(ctx, cfg);
        if (offered.length) {
          out('\nBackground work runs on the first of these that works:');
          offered.forEach((r, i) => out(`  ${i + 1}. ${describeRunner(r, r.adapter.name)}`));
          const answer = (await ctx.prompt('Enter keeps this; or type numbers or tool/model/effort, comma-separated (`friday models` lists options): ')).trim();
          if (answer) {
            const plain = offered.map(({ adapter: _a, ...r }) => r);
            useRunners(ctx, cfg, out, answer.split(',').filter((x) => x.trim()).map((x) => parseRunner(ctx, cfg, x, plain)));
          }
        }
      }
      setupJob(ctx, cfg, out, backfill);
      if (!ctx.dryRun && cfg.git) gitCommit(ctx, `friday: install ${adapters.map((a) => a.id).join(', ')}`);
      return 0;
    }

    case 'import': {
      const cfg = loadConfig(ctx);
      const ids = args.pos.length ? args.pos : cfg.harnesses;
      if (!ids.length) throw new FridayError('Name a tool, or install Friday into one first.');
      for (const id of ids) describeImport(ctx, out, importFrom(ctx, getAdapter(ctx, id)));
      if (!ctx.dryRun && cfg.git) gitCommit(ctx, `friday: import ${ids.join(', ')}`);
      return 0;
    }

    case 'job': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'status';
      if (sub === 'run') {
        // A dry run shows what the job would work on; it calls no model and polls nothing.
        if (ctx.dryRun) {
          for (const l of describeJob(ctx, cfg)) out(l);
          out('[dry-run] nothing run: no model called, no source polled.');
          return 0;
        }
        // One run at a time, so background work never makes two model calls at once.
        if (!takeLock(ctx, 'run')) {
          out('Another background run is still going; this one stops.');
          return 0;
        }
        try {
          // Reconcile first (model-free), then the programs that read it, then distillation, then the curator.
          // Each stage on its own: one that throws is reported, and the ones after it still run.
          let failed = false;
          const stage = async (name: string, work: () => unknown) => {
            try {
              await work();
            } catch (e) {
              failed = true;
              out(`${name}: ! ${(e as Error).message}`);
            }
          };
          await stage('Activity', async () => {
            const a = await pollActivity(ctx, cfg);
            if (a.polled) out(`Activity: ${a.items} item(s), ${a.logged} new event(s).${Object.keys(a.errors).length ? ` ! ${Object.entries(a.errors).map(([k, v]) => `${k}: ${v}`).join('; ')}` : ''}`);
          });
          await stage('Programs', () => {
            for (const r of runPrograms(ctx, cfg).filter((x) => x.ran || x.error)) {
              out(`Program ${r.name}: ${r.ran ? `${r.raised.length} raised, ${r.resolved} resolved${r.prepared ? `, ${r.prepared} prepared` : ''}.` : 'skipped.'}${r.error ? ` ! ${r.error}` : ''}`);
            }
          });
          await stage('Tools', () => {
            const b = buildQueuedTools(ctx, cfg);
            const tb = [b.drafted.length ? `drafted ${b.drafted.join(', ')}` : '', b.blocked.length ? `blocked ${b.blocked.join(', ')}` : '', b.error ? `! ${b.error}` : ''].filter(Boolean);
            if (tb.length) out(`Tools: ${tb.join('; ')}.`);
          });
          let lastError: string | undefined;
          await stage('Distill', () => {
            const s = runJob(ctx, cfg, { limit: str(args, 'limit') ? Number(str(args, 'limit')) : undefined });
            out(`Distilled ${s.distilled} session(s) so far; ${s.pending} waiting.${s.lastError ? ` ! ${s.lastError}` : ''}`);
            lastError = s.lastError;
          });
          await stage('Curator', () => {
            const c = runCurator(ctx, cfg);
            if (c.ran) reportCurator(ctx, cfg, c);
          });
          return lastError || failed ? 1 : 0;
        } finally {
          releaseLock(ctx, 'run');
        }
      }
      if (sub === 'on' || sub === 'off') {
        cfg.job.enabled = sub === 'on';
        saveConfig(ctx, cfg);
        // `--backfill <days|all>` says how far back it reads; without it, a job never set up reads from now on.
        setupJob(ctx, cfg, out, sub === 'on' && str(args, 'backfill') !== undefined ? parseBackfill(str(args, 'backfill'), BACKFILL_DAYS) : undefined);
        return 0;
      }
      if (sub === 'status') {
        for (const l of describeJob(ctx, cfg)) out(l);
        for (const l of describeActivity(ctx, cfg)) out(l);
        for (const l of describePrograms(ctx)) out(l);
        for (const l of describeCurator(ctx, cfg)) out(l);
        return 0;
      }
      if (sub === 'use') {
        const specs = args.pos.slice(1).flatMap((x) => x.split(',')).filter((x) => x.trim());
        useRunners(ctx, cfg, out, specs.map((x) => parseRunner(ctx, cfg, x)));
        out(cfg.job.runners.length ? `Background work: ${cfg.job.runners.map((r) => describeRunner(r, getAdapter(ctx, r.tool).name)).join(', then ')}.` : 'Background work: each installed tool, with its recommended setting.');
        if (cfg.git && !ctx.dryRun) gitCommit(ctx, 'friday: job runners');
        return 0;
      }
      throw new FridayError('friday job [status | run [--limit n] | on [--backfill <days|all>] | off | use <tool>[/model[/effort|tier]] ...]');
    }

    case 'activity': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'log';
      if (sub === 'poll') {
        const a = await pollActivity(ctx, cfg, { force: true });
        out(`Polled ${a.items} item(s); ${a.logged} new event(s) logged.`);
        for (const [k, v] of Object.entries(a.errors)) out(`  ! ${k}: ${v}`);
        return Object.keys(a.errors).length ? 1 : 0;
      }
      if (sub === 'status') {
        for (const l of describeActivity(ctx, cfg)) out(l);
        return 0;
      }
      if (sub !== 'log') throw new FridayError('friday activity [--days n] | poll | status');
      const lines = activityLines(ctx, Number(str(args, 'days') ?? 7));
      if (!lines.length) out('No activity logged yet. `friday activity poll` reads every source in activity.sources now (`friday activity status` lists them).');
      for (const l of lines) out(l);
      return 0;
    }

    case 'program':
    case 'programs': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'list';
      if (sub === 'list') {
        for (const l of describePrograms(ctx)) out(l);
        return 0;
      }
      const name = args.pos[1];
      if (!name) throw new FridayError(`friday program ${sub} <name>`);
      const p = getProgram(ctx, name);
      if (sub === 'on' || sub === 'off') {
        setEnabled(ctx, p, sub === 'on');
        if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: program ${p.name} ${sub}`);
        out(`Program ${p.name}: ${sub}.${sub === 'on' && p.then === 'prepare' ? ' It spends model calls from the job\'s daily budget.' : ''}`);
        return 0;
      }
      if (sub === 'run') {
        // Run now: reconcile first, so the check reads the current state, then ignore the schedule.
        await pollActivity(ctx, cfg, { force: true });
        if (!takeLock(ctx, 'run')) throw new FridayError('A background run is going; try again when it ends.');
        let r: ReturnType<typeof runProgram>;
        try {
          r = runProgram(ctx, cfg, p, { force: true });
        } finally {
          releaseLock(ctx, 'run');
        }
        if (r.error) out(`! ${r.error}`);
        out(r.raised.length ? `Raised ${r.raised.length}:` : `Nothing new${r.resolved ? `; ${r.resolved} resolved` : ''}.`);
        for (const t of r.raised) out(`  - ${t}`);
        if (cfg.git && (r.raised.length || r.resolved)) gitCommit(ctx, `friday: program ${p.name}`);
        return r.error ? 1 : 0;
      }
      throw new FridayError('friday program [list | run <name> [--force] | on <name> | off <name>]');
    }

    case 'digest': {
      const cfg = loadConfig(ctx);
      if (args.pos[0] === 'done') {
        const ns = (args.pos[1] ?? '').split(',').map(Number).filter((n) => n > 0);
        if (!ns.length) throw new FridayError('friday digest done <n,...> (numbers from `friday digest`)');
        const done = markDone(ctx, ns);
        for (const t of done) out(`Done: ${t}`);
        if (cfg.git && done.length) gitCommit(ctx, 'friday: digest done');
        return 0;
      }
      const lines = digestLines(ctx).filter((l) => args.flags.all || !l.done);
      if (!lines.length) out(loadPrograms(ctx).some((p) => p.enabled) ? 'Nothing waiting.' : 'No program is on. `friday program list` shows them.');
      for (const l of lines) out(`${String(l.n).padStart(3)}. ${l.done ? '[x] ' : ''}${l.day} ${l.text}`);
      return 0;
    }

    case 'suggest': {
      const cfg = loadConfig(ctx);
      const [kind, name, ...why] = args.pos;
      if (!kind || !name) throw new FridayError('friday suggest <skill|tool|agent|subagent|hook> <name> "<why: the work it saves, how often it came up>"');
      const r = suggest(ctx, kind, name, why.join(' '));
      out(r.message);
      if (r.added && cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: idea ${kind} ${name}`);
      return 0;
    }

    case 'idea':
    case 'ideas': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'list';
      if (sub === 'list') {
        const all = readIdeas(ctx).filter((i) => args.flags.all || i.state === 'open');
        if (!all.length) out('No ideas waiting. Agents suggest one when work repeats; the background job does too.');
        const mark = { open: '', done: '[built] ', declined: '[declined] ' } as const;
        for (const i of all) out(`${String(i.n).padStart(3)}. ${mark[i.state]}${i.day} ${i.kind} ${i.name}: ${i.why}${i.from ? ` (from ${i.from})` : ''}`);
        return 0;
      }
      if (sub !== 'done' && sub !== 'reject') throw new FridayError('friday ideas [list [--all] | done <n,...> | reject <n,...>]');
      const ns = args.pos.slice(1).join(',').split(',').map(Number).filter((n) => n > 0);
      if (!ns.length) throw new FridayError(`friday ideas ${sub} <n,...> (numbers from \`friday ideas\`)`);
      const hit = markIdeas(ctx, ns, sub === 'done' ? 'done' : 'declined');
      out(hit.length ? `${sub === 'done' ? 'Built' : 'Declined, not suggested again'}: ${hit.map((i) => `${i.kind} ${i.name}`).join(', ')}.` : 'No open idea has that number.');
      if (hit.length && cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: ideas ${sub}`);
      return 0;
    }

    case 'fact':
    case 'topic':
    case 'topics': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'list';
      if (sub === 'list') {
        const all = listTopics(ctx);
        if (!all.length) out('No topics yet. `friday topic new <name>` starts one; `friday teach --topic <name> "<preference>"` adds to one; the background job adds what sessions show.');
        for (const t of all) {
          const facts = t.doc.learned.filter((x) => x.state === 'confirmed').length;
          out(`${t.name}${t.description ? `: ${t.description}` : ''}`);
          out(`  when ${t.when.join(', ')}${t.projects.length ? `; starts sessions in ${t.projects.join(', ')}` : ''}; ${t.doc.preferences.length} preference(s), ${facts} fact(s)`);
        }
        return 0;
      }
      if (sub === 'show') {
        const t = readTopic(ctx, topicName(args.pos[1] ?? ''));
        if (!t) throw new FridayError(`No topic "${args.pos[1] ?? ''}". \`friday topic\` lists them.`);
        out(topicContext(ctx, t, 20_000));
        return 0;
      }
      if (sub === 'new') {
        const name = topicName(args.pos[1] ?? '');
        if (readTopic(ctx, name)) throw new FridayError(`Topic "${name}" already exists: edit ${pretty(path.join(ctx.fridayHome, 'memory', 'topics', `${name}.md`), ctx)}.`);
        const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
        const t = ensureTopic(ctx, name, { description: str(args, 'description'), when: list(str(args, 'when')), projects: list(str(args, 'projects')) });
        if (cfg.git) gitCommit(ctx, `friday: topic ${name}`);
        out(`Topic "${name}" → ${pretty(t.file, ctx)}. Prompts that say ${t.when.map((w) => `"${w}"`).join(' or ')} bring it in.`);
        return 0;
      }
      throw new FridayError('friday topic [list | show <name> | new <name> [--description D] [--when "a, b"] [--projects owner/repo]]');
    }

    case 'facts': {
      const cfg = loadConfig(ctx);
      if (args.pos[0] === 'scan') {
        const r = scanRepeats(ctx, cfg);
        out(`Counted ${r.facts} repeated command(s) in ${r.projects} project(s)${r.tools.length ? `; tool ideas: ${r.tools.join(', ')}` : ''}.`);
        if ((r.facts || r.tools.length) && cfg.git && !ctx.dryRun) gitCommit(ctx, 'friday: count repeated commands');
        return 0;
      }
      if (args.pos[0]) throw new FridayError('friday facts [--all] | facts scan');
      const all = listFacts(ctx);
      if (!all.length) out(`No facts yet. The background job learns them from finished sessions; one is used at session start once ${cfg.facts.confirmAfter} sessions show it.`);
      for (const { project, facts } of all) {
        const learned = facts.learned.filter((f) => args.flags.all || f.state !== 'dropped');
        if (!learned.length && !facts.counted.length && !facts.summary.length && !facts.preferences.length) continue;
        out(`${project}:`);
        for (const l of facts.summary) out(`  summary ${l}`);
        for (const p of facts.preferences) out(`  prefers ${p}`);
        for (const f of learned) out(`  ${f.state === 'confirmed' ? 'used   ' : f.state === 'dropped' ? 'dropped' : `${f.seen}/${cfg.facts.confirmAfter}    `} ${f.text}`);
        for (const c of facts.counted) out(`  counted ${c}`);
      }
      return 0;
    }

    case 'tool':
    case 'tools': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'list';
      const name = args.pos[1];
      if (sub === 'list') {
        const lines = describeTools(ctx);
        if (!lines.length) out('No tools yet. When an agent queries the same system twice, it notes a tool idea (`friday tool want`), and background work drafts it.');
        else out('Tools:');
        for (const l of lines) out(l);
        const waiting = readQueue(ctx).filter((q) => q.status === 'proposed' || q.status === 'drafted' || q.status === 'blocked');
        if (waiting.length) out(`${waiting.length} idea(s) or draft(s) waiting: \`friday tool queue\``);
        return 0;
      }
      if (sub === 'queue') {
        const lines = describeQueue(ctx);
        if (!lines.length) out('No tool ideas yet.');
        for (const l of lines) out(l);
        return 0;
      }
      if (!name) throw new FridayError(`friday tool ${sub} <name>`);
      if (sub === 'run') {
        const r = runTool(ctx, getTool(ctx, name), toolArgs);
        if (r.output) out(r.output);
        if (r.cut) out(`[cut: ${r.cut} more characters. Narrow the question, or make the tool print less.]`);
        if (r.error) throw new FridayError(`${name}: ${r.error}`);
        return 0;
      }
      if (sub === 'new') {
        const dir = scaffoldTool(ctx, name, { description: str(args, 'description'), system: str(args, 'system'), auth: str(args, 'auth'), secretEnv: str(args, 'secret-env') });
        out(`Made ${pretty(dir, ctx)}: edit TOOL.md and ${name}.mjs, then \`friday tool run ${name}\`.`);
        return 0;
      }
      if (sub === 'want') {
        const note = args.pos.slice(2).join(' ');
        const r = wantTool(ctx, name, note);
        out(r.message);
        if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: tool idea ${name}`);
        return 0;
      }
      if (sub === 'approve') {
        approveTool(ctx, name);
        afterChange(ctx, cfg, `friday: approve tool ${name}`);
        out(`Kept ${name}. Every tool's agent now sees it, and background work may run it.`);
        return 0;
      }
      if (sub === 'reject') {
        const removed = rejectTool(ctx, name);
        if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: reject tool ${name}`);
        out(removed ? `Removed the draft of ${name}; it won't be proposed again.` : `${name} won't be proposed again.`);
        return 0;
      }
      throw new FridayError('friday tool [list | run <name> [args...] | new <name> | want <name> "<note>" | queue | approve <name> | reject <name>]');
    }

    case 'server':
    case 'servers': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'list';
      const name = args.pos[1];
      if (sub === 'list') {
        const servers = Object.entries(cfg.servers ?? {});
        out(servers.length ? 'MCP servers Friday adds to every tool (besides its own):' : 'Only Friday\'s own MCP server so far.');
        for (const [n, c] of servers) out(`  ${n.padEnd(14)} ${c.join(' ')}`);
        out(`Add one: friday server add <name> -- <command...>, or a preset: ${Object.entries(SERVER_PRESETS).map(([n, p]) => `${n} (${p.about})`).join(', ')}.`);
        return 0;
      }
      if (!name || !/^[a-z0-9][a-z0-9_-]{0,40}$/.test(name) || name === 'friday') throw new FridayError('friday server [list | add <name> [-- <command...>] | remove <name>] (lowercase name, not "friday")');
      if (sub === 'add') {
        const command = toolArgs.length ? toolArgs : SERVER_PRESETS[name]?.command;
        if (!command) throw new FridayError(`Give the command: friday server add ${name} -- <command...>. Presets: ${Object.keys(SERVER_PRESETS).join(', ')}.`);
        cfg.servers = { ...(cfg.servers ?? {}), [name]: command };
      } else if (sub === 'remove') {
        if (!cfg.servers?.[name]) throw new FridayError(`No server "${name}" in friday.json.`);
        const { [name]: _gone, ...rest } = cfg.servers;
        cfg.servers = rest;
      } else throw new FridayError('friday server [list | add <name> [-- <command...>] | remove <name>]');
      saveConfig(ctx, cfg);
      for (const id of cfg.harnesses) for (const l of describeMcp(registerMcp(ctx, cfg, getAdapter(ctx, id)))) out(`${id}: ${l.trim()}`);
      if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: server ${sub} ${name}`);
      out(sub === 'add' ? `Every installed tool now starts "${name}": ${cfg.servers![name]!.join(" ")}. Restart open sessions to pick it up.` : `Removed "${name}" from every installed tool.`);
      return 0;
    }

    case 'curator': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'status';
      const name = args.pos[1];
      if (sub === 'status') {
        for (const l of describeCurator(ctx, cfg)) out(l);
        return 0;
      }
      if (sub === 'run') {
        if (!takeLock(ctx, 'run')) throw new FridayError('A background run is going; try again when it ends.');
        try {
          reportCurator(ctx, cfg, runCurator(ctx, cfg, { force: true }));
        } finally {
          releaseLock(ctx, 'run');
        }
        return 0;
      }
      if (!name) throw new FridayError(`friday curator ${sub} <name>`);
      if (sub === 'restore') {
        const r = restoreItem(ctx, name);
        afterChange(ctx, cfg, `friday: restore ${r.kind} ${name}`);
        out(`Restored ${r.kind} ${name} to ${pretty(r.path, ctx)}.`);
        return 0;
      }
      if (sub === 'pin' || sub === 'unpin') {
        setPinned(cfg, name, sub === 'pin');
        saveConfig(ctx, cfg);
        if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: curator ${sub} ${name}`);
        out(sub === 'pin' ? `Pinned ${name}: the curator leaves it alone.` : `Unpinned ${name}.`);
        return 0;
      }
      throw new FridayError('friday curator [status | run | restore <name> | pin <name> | unpin <name>]');
    }

    case 'models': {
      const cfg = loadConfig(ctx);
      // The tools Friday is installed in, unless named: a tool you don't have has no models to offer.
      const ids = args.pos.length ? args.pos : loadAdapters(ctx).filter((a) => a.headless && cfg.harnesses.includes(a.id)).map((a) => a.id);
      if (!ids.length) {
        out('No installed tool can do background work. `friday install` adds one.');
        return 0;
      }
      const rctx = runnerCtx(ctx, cfg);
      const all = ids.map((id) => {
        const adapter = getAdapter(ctx, id);
        const bin = adapter.headless ? findBin(adapter.headless.argv[0]!, rctx) : null;
        return { adapter, bin, models: bin ? modelsFor(ctx, cfg, adapter, { refresh: !!args.flags.refresh }) : [] };
      });
      if (args.flags.json) {
        out(JSON.stringify(Object.fromEntries(all.map((x) => [x.adapter.id, x.models])), null, 2));
        return 0;
      }
      const usable: string[] = [];
      for (const { adapter, bin, models } of all) {
        if (!bin) {
          out(`${adapter.name}: can't do background work here: \`${adapter.headless?.argv[0] ?? adapter.id}\` isn't installed or isn't on PATH.`);
          out('');
          continue;
        }
        const rec = adapter.headless?.recommended;
        usable.push(rec ? `${adapter.id}/${[rec.model, rec.tier ?? rec.effort].filter(Boolean).join('/')}` : adapter.id);
        out(`${adapter.name}${rec ? `: recommended for background work ${describeRunner({ tool: adapter.id, ...rec }, '').trim()}` : ''}`);
        const listed = adapter.models?.discover ? `listed by \`${adapter.models.discover.argv.join(' ')}\` on this machine, cached a day` : "Friday's built-in list: this tool has no command that lists its models";
        if (models.length) out(`  ${listed}`);
        out(models.length ? `  ${'model'.padEnd(22)} ${'context'.padEnd(7)} ${'effort / tiers'.padEnd(34)} ${'$/M in/out'.padEnd(12)} about` : "  (no list: the tool uses its default model; name one with `friday job use`, or add it under `models` in friday.json)");
        for (const l of modelRows(models)) out(l);
        out('');
      }
      if (usable.length) out(`Use one or more, tried in order: \`friday job use ${usable.join(' ')}\`. Add prices or private models under \`models\` in friday.json.`);
      return 0;
    }

    case 'review': {
      const cfg = loadConfig(ctx);
      const all = proposals(ctx);
      if (!all.length) {
        out('Nothing to review.');
        return 0;
      }
      const nums = (v: string | undefined) => (v === 'all' ? all.map((_p, i) => i + 1) : (v ?? '').split(',').map(Number).filter((n) => n > 0));
      let accept = nums(str(args, 'accept'));
      let reject = nums(str(args, 'reject'));
      if (!accept.length && !reject.length) {
        all.forEach((p, i) => {
          out(`${i + 1}. ${p.kind === 'rules' ? 'rule' : 'user'}: ${p.text}  (from ${p.from})`);
          if (p.said) out(`   you said: "${p.said}"`);
        });
        if (!ctx.interactive) {
          out('\nAccept or reject with --accept 1,2 / --reject 3 (or "all").');
          return 0;
        }
        for (const [i, p] of all.entries()) {
          const a = (await ctx.prompt(`Keep "${p.text}" in ${p.kind === 'rules' ? 'RULES' : 'USER'}.md? [y/n/s=skip/q] `)).trim().toLowerCase();
          if (a === 'q') break;
          if (a === 'y') accept.push(i + 1);
          else if (a === 'n') reject.push(i + 1);
        }
      }
      accept = accept.filter((n) => !reject.includes(n));
      const r = review(ctx, cfg, accept, reject);
      if (r.accepted.length) afterChange(ctx, cfg, `friday: review (${r.accepted.length} kept)`);
      else if (cfg.git) gitCommit(ctx, 'friday: review');
      out(`Kept ${r.accepted.length}, dropped ${r.rejected.length}.`);
      return 0;
    }

    case 'uninstall': {
      const cfg = loadConfig(ctx);
      const adapters = await selectAdapters(ctx, args, cfg, 'uninstall');
      if (!adapters.length) out('Nothing installed.');
      const { backup } = withBackup(ctx, cfg, 'uninstall', adapters, () => {
        for (const a of adapters) {
          // Remove from config first so shared skill folders are cleaned when the last user goes.
          const before = [...cfg.harnesses];
          cfg.harnesses = cfg.harnesses.filter((h) => h !== a.id);
          const touched = uninstallAdapter(ctx, cfg, a);
          cfg.harnesses = before;
          out(`${a.name}: ${touched.length ? touched.map((t) => pretty(t, ctx)).join(', ') : 'nothing to remove'}`);
          for (const l of describeMcp(unregisterMcp(ctx, cfg, a))) out(l);
          if (!ctx.dryRun) removeHarness(ctx, cfg, a.id);
        }
      });
      if (!cfg.harnesses.length) {
        for (const f of removeSchedule(ctx).files) out(`Background job: removed ${pretty(f, ctx)}`);
        if (isOurLauncher(ctx) && removePath(ctx, launcherPath(ctx))) out(`Launcher: removed ${pretty(launcherPath(ctx), ctx)}`);
      }
      if (backup) out(`Backup ${backup} (\`friday backup restore\` puts it back).`);
      if (!ctx.dryRun && cfg.git) gitCommit(ctx, `friday: uninstall ${adapters.map((a) => a.id).join(', ')}`);
      return 0;
    }

    case 'update': {
      // Fetch the newest release (or the tracked branch), install and build in the clone Friday runs from, then sync.
      const cfg = loadConfig(ctx);
      const channel = args.flags.branch ? 'branch' : (cfg.update?.channel ?? 'release');
      out(versionLine());
      const r = updateSelf(ctx, undefined, undefined, { channel, check: !!args.flags.check });
      if (r.note) out(`  (${r.note})`);
      for (const st of r.steps) out(`  ${st}`);
      if (!r.newer) {
        out(r.channel === 'release' ? `Up to date: ${r.target} is the newest release.` : `Up to date with ${r.target}.`);
        return 0;
      }
      if (args.flags.check) {
        out(r.channel === 'release' ? `${r.target} is available. \`friday update\` installs it.` : `${r.target} has new commits. \`friday update\` pulls them.`);
        return 0;
      }
      if (ctx.dryRun) return 0;
      const after = spawnSync(process.execPath, [fileURLToPath(new URL('./cli.js', import.meta.url)), 'sync', ...(ctx.fridayHome !== path.join(ctx.home, '.friday') ? ['--home', ctx.fridayHome] : [])], { stdio: 'inherit' });
      return after.status ?? 1;
    }

    case 'diff':
    case 'sync': {
      const cfg = loadConfig(ctx);
      if (!cfg.harnesses.length) {
        out('Nothing installed yet. Run `friday install`.');
        return 0;
      }
      // `friday diff` is `friday sync --dry-run --diff`: what a sync would change, line by line, writing nothing.
      const preview = args.cmd === 'diff';
      const sctx: Ctx = { ...ctx, dryRun: ctx.dryRun || preview, changes: [] };
      const showDiff = preview || !!args.flags.diff;
      out(versionLine());
      const launcher = ensureLauncher(sctx);
      const installed = loadAdapters(ctx).filter((a) => cfg.harnesses.includes(a.id));
      const { result, backup } = withBackup(sctx, cfg, 'sync', installed, () =>
        // MCP first: the instructions mention the MCP tools only once they're registered.
        installed.map((a) => {
          const from = sctx.changes!.length;
          const mcp = registerMcp(sctx, cfg, a);
          const reports = syncAll(sctx, { ...cfg, harnesses: [a.id] });
          return { mcp, reports, changes: sctx.changes!.slice(from) };
        }),
      );
      let any = false;
      for (const [i, r] of result.entries()) {
        const a = installed[i]!;
        // MCP lines in the same columns as the rest.
        const mcp = describeMcp(r.mcp).map((l) => l.replace(/^ {2}mcp {8}/, `  ${'mcp'.padEnd(13)}`).replace(/^ {2}\[dry-run\] /, `  ${'mcp'.padEnd(13)}would run: `));
        const files = describeChanges(sctx, a, r.changes, { diff: showDiff });
        any ||= files.length > 0 || mcp.some((l) => /registered|removed|would run/.test(l));
        out(a.name);
        for (const l of files.length ? files : [preview ? '  nothing would change' : '  no changes']) out(l);
        for (const l of mcp) out(l);
        // Warnings from the render (a skill or subagent left alone, a hook file that isn't JSON) still show.
        for (const rep of r.reports) for (const l of describeReport(sctx, rep).filter((x) => x.includes('!'))) out(l);
      }
      for (const l of describeLauncher(sctx, launcher)) out(l);
      if (preview) out(any || launcher.status === 'written' ? 'Nothing was written. `friday sync` applies it.' : 'Every tool is current.');
      if (backup) out(`Backup ${backup} (\`friday backup restore\` undoes this sync).`);
      if (cfg.git) gitCommit(ctx, 'friday: sync');
      return 0;
    }

    case 'status': {
      for (const l of statusLines(ctx, loadConfig(ctx))) out(l);
      return 0;
    }

    case 'doctor': {
      const cfg = loadConfig(ctx);
      const r = doctor(ctx, cfg);
      for (const l of r.lines) out(l);
      return r.problems ? 1 : 0;
    }

    case 'adapters': {
      const adapters = loadAdapters(ctx);
      if (args.flags.json) {
        out(JSON.stringify(adapters, null, 2));
        return 0;
      }
      for (const a of adapters) {
        const det = detectAdapter(ctx, a);
        out(`${a.id}  ${a.name}${det.detected ? '  (found)' : ''}`);
        out(`  instructions  ${pretty(resolvePath(a.instructions.path, ctx), ctx)}  [${a.instructions.mode === 'block' ? 'managed block' : 'own file'}]`);
        if (a.skills) out(`  skills        ${pretty(resolvePath(a.skills.dir, ctx), ctx)}`);
        const caps = Object.entries(a.capabilities).filter(([, v]) => v).map(([c]) => c);
        out(`  capabilities  ${caps.join(', ')}`);
        for (const n of a.notes ?? []) out(`  note          ${n}`);
      }
      return 0;
    }

    case 'adapter': {
      const [sub, id] = args.pos;
      if (sub === 'new' && id) {
        const file = newAdapter(ctx, id, { name: str(args, 'name'), like: str(args, 'like') });
        out(`Wrote ${pretty(file, ctx)}. Fill it in from the tool's docs (skill friday-add-harness), then: friday adapter check ${id}`);
        return 0;
      }
      if (sub === 'check' && id) {
        const r = checkAdapter(ctx, loadConfig(ctx), id);
        for (const l of r.lines) out(l);
        out(r.problems ? `${r.problems} problem${r.problems === 1 ? '' : 's'} to fix before install.` : `Ready: friday install ${r.id} --dry-run, then without --dry-run.${r.warnings ? ` ${r.warnings} thing${r.warnings === 1 ? '' : 's'} to check first.` : ''}`);
        return r.problems ? 1 : 0;
      }
      throw new FridayError('Usage: friday adapter new <id> [--like <tool>] [--name N] | friday adapter check <id | file.json>');
    }

    case 'render': {
      const cfg = loadConfig(ctx);
      const id = args.pos[0];
      if (!id) throw new FridayError('Usage: friday render <tool> [--model <id>]');
      const adapter = getAdapter(ctx, id);
      out(renderInstructions(ctx, cfg, adapter).trimEnd());
      const model = str(args, 'model');
      if (model) {
        const m = modelInstructions(ctx, adapter.id, model);
        out(`\n---\nAdded at session start for ${m.key ?? model}${m.files.length ? ` (${m.files.map((f) => pretty(f, ctx)).join(', ')})` : ''}:`);
        out(m.text || '(nothing: no file in instructions/model/ or instructions/harness/' + adapter.id + '/model/ matches)');
      }
      return 0;
    }

    case 'template': {
      const target = path.join(ctx.fridayHome, 'instructions', 'base.md');
      if (!args.flags.eject) {
        out((readText(target) ?? BASE_TEMPLATE).trimEnd());
        return 0;
      }
      if (readText(target) !== null) throw new FridayError(`${pretty(target, ctx)} already exists.`);
      writeText(ctx, target, BASE_TEMPLATE);
      out(`Wrote ${pretty(target, ctx)}. Friday now renders from your copy (delete it to get built-in upgrades again).`);
      return 0;
    }

    case 'edit': {
      const cfg = loadConfig(ctx);
      const name = (args.pos[0] ?? '').toLowerCase().replace(/\.md$/, '');
      const extra: Record<string, string> = { identity: 'SOUL.md', template: 'instructions/base.md' };
      const key = Object.keys(CURATED).find((k) => k === name) as keyof typeof CURATED | undefined;
      const file = key ? curatedPath(ctx, key) : extra[name] ? path.join(ctx.fridayHome, extra[name]!) : null;
      if (!file) throw new FridayError(`Usage: friday edit <${[...Object.keys(CURATED), ...Object.keys(extra)].join('|')}>`);
      if (name === 'template' && readText(file) === null) writeText(ctx, file, BASE_TEMPLATE);
      const editor = ctx.env.VISUAL || ctx.env.EDITOR || (ctx.platform === 'win32' ? 'notepad' : ctx.platform === 'darwin' ? 'open -W -t' : 'vi');
      const r = spawnSync(`${editor} "${file}"`, { stdio: 'inherit', shell: true });
      if (r.status !== 0) throw new FridayError(`Editor exited with status ${r.status}.`);
      afterChange(ctx, cfg, `friday: edit ${path.basename(file)}`);
      out(`Saved ${pretty(file, ctx)} and synced ${cfg.harnesses.length} tool(s).`);
      return 0;
    }

    case 'remember': {
      const cfg = loadConfig(ctx);
      const file = remember(ctx, textArg(args), { from: str(args, 'from'), tags: args.multi.tag });
      afterChange(ctx, cfg, 'friday: remember');
      out(`Saved to ${pretty(file, ctx)}`);
      return 0;
    }

    case 'recall': {
      loadConfig(ctx);
      const limit = Number(str(args, 'limit') ?? 20);
      const query = textArg(args);
      const hits = recall(ctx, query, limit);
      // A saved conversation can hold a whole paragraph on one line; every character here costs the agent context.
      const clip = (t: string) => (t.length > RECALL_LINE_MAX ? `${t.slice(0, RECALL_LINE_MAX - 1).trimEnd()}…` : t);
      for (const h of hits) out(`${path.relative(ctx.fridayHome, h.file).split(path.sep).join('/')}:${h.line}  ${clip(h.text)}`);
      // Fallback: past sessions of every tool (Claude Code, Codex, Copilot, Devin CLI), from the archive
      // in ~/.friday/memory/sessions, refreshed first; straight from the tools' transcripts where ~/.friday is read-only.
      // Also when memory only has partial matches (a stray "friday" in SOUL.md shouldn't hide a real answer).
      const full = hits.some((h) => h.matched >= h.total);
      if (!full || args.flags.deep) {
        let th;
        try {
          archiveSessions(ctx);
          th = searchArchive(ctx, query, Math.min(limit, 10));
        } catch (e) {
          if (!isWriteDenied(e)) throw e;
          th = searchTranscripts(ctx, query, Math.min(limit, 10));
        }
        if (th.length) out(hits.length ? '\nAlso in past sessions:' : "Not in Friday's memory. Found in past sessions:");
        for (const h of th) {
          out(`[${h.tool} · ${dayKey(h.mtime)}] ${h.role}: ${h.snippet}`);
          out(`  ${pretty(h.file, ctx)}:${h.line}`);
        }
        if (!hits.length && !th.length) {
          out('Nothing found.');
          return 1;
        }
      }
      return 0;
    }

    case 'teach': {
      const cfg = loadConfig(ctx);
      const skill = str(args, 'skill');
      if (skill) {
        const r = teachSkill(ctx, skill, str(args, 'description') ?? '', textArg(args));
        afterChange(ctx, cfg, `friday: teach skill ${r.name}`);
        out(`Skill "${r.name}" saved to ${pretty(r.file, ctx)} and installed into: ${cfg.harnesses.join(', ') || '(no tools yet)'}`);
        return 0;
      }
      const topic = str(args, 'topic');
      if (args.flags.project || topic) {
        if (args.flags.project && topic) throw new FridayError('Pass --project or --topic, not both.');
        let r: { file: string; status: 'added' | 'exists' };
        let where: string;
        if (topic) {
          r = teachTopic(ctx, topic, textArg(args));
          where = `topic ${topicName(topic)}`;
        } else {
          const project = projectInfo(ctx.cwd, ctx.home)?.name;
          if (!project) throw new FridayError('Not in a repo: run it from the repo the preference is for, or use --topic.');
          r = teachProject(ctx, cfg.facts.confirmAfter, project, textArg(args));
          where = project;
        }
        if (r.status === 'exists') {
          out(`Already known (${pretty(r.file, ctx)}).`);
          return 0;
        }
        if (cfg.git) gitCommit(ctx, `friday: teach ${where}`);
        out(`Learned for ${where} → ${pretty(r.file, ctx)}. ${topic ? 'Sessions get it when a prompt names the topic.' : 'Sessions in this repo start with it.'}`);
        return 0;
      }
      const r = teach(ctx, cfg, textArg(args), { as: str(args, 'as'), from: str(args, 'from'), force: !!args.flags.force });
      if (r.status === 'exists') {
        out(`Already known (${path.basename(r.file)}).`);
        return 0;
      }
      afterChange(ctx, cfg, `friday: teach ${r.target}`);
      out(`Learned → ${path.basename(r.file)}. Every installed tool now has it.`);
      return 0;
    }

    case 'save-conversation': {
      const cfg = loadConfig(ctx);
      const fileArg = str(args, 'file');
      let from = str(args, 'from');
      let copiedFrom: string[] = [];
      let body: string;
      if (args.flags.session) {
        const s = sessionConversation(ctx, detectSource(ctx, from).tool);
        if (!s) {
          throw new FridayError(
            "Can't find this session's transcript (only Claude Code, Codex and Copilot CLI sessions can be copied). Write the conversation out word for word and pipe it to `friday save-conversation --title \"<title>\" -` instead.",
          );
        }
        ({ markdown: body, files: copiedFrom } = s);
        from ??= s.tool;
      } else {
        body = fileArg ? (readText(path.resolve(ctx.cwd, fileArg)) ?? (() => { throw new FridayError(`No such file: ${fileArg}`); })()) : textArg(args);
      }
      const file = saveConversation(ctx, body, { title: str(args, 'title'), from, copiedFrom: copiedFrom.map((f) => pretty(f, ctx)) });
      afterChange(ctx, cfg, 'friday: save conversation');
      out(`Saved to ${pretty(file, ctx)}`);
      return 0;
    }

    case 'archive': {
      const r = archiveSessions(ctx);
      out(`${r.total} sessions in ${pretty(sessionsDir(ctx), ctx)} (${r.created} new, ${r.updated} updated).`);
      return 0;
    }

    case 'files': {
      const cfg = loadConfig(ctx);
      const files = footprint(ctx, cfg);
      if (!files.length) {
        out('Friday has nothing installed outside ' + pretty(ctx.fridayHome, ctx) + '.');
        return 0;
      }
      for (const f of files) out(`${f.tool.padEnd(8)} ${f.kind.padEnd(26)} ${pretty(f.path, ctx)}`);
      out(`\n\`friday uninstall --all\` removes all of these (shared files keep your own content).`);
      return 0;
    }

    case 'forget': {
      const cfg = loadConfig(ctx);
      const yes = !!args.flags.yes;
      const hits = forget(ctx, textArg(args), yes && !ctx.dryRun);
      if (!hits.length) {
        out('Nothing matches (every keyword must appear in the line).');
        return 1;
      }
      for (const h of hits) out(`${path.relative(ctx.fridayHome, h.file)}:${h.line}  ${h.text}`);
      if (!yes || ctx.dryRun) {
        out(`\n${hits.length} line(s) match. Rerun with --yes to delete them.`);
        return 0;
      }
      afterChange(ctx, cfg, `friday: forget ${hits.length} line(s)`);
      out(`\nForgot ${hits.length} line(s). \`friday undo\` brings them back.`);
      return 0;
    }

    case 'backup':
    case 'backups': {
      const cfg = loadConfig(ctx);
      const sub = args.pos[0] ?? 'list';
      if (sub === 'list') {
        const sets = listBackups(ctx);
        if (!sets.length) {
          out('No backups yet. Friday makes one whenever install, uninstall or sync changes files outside ~/.friday.');
          return 0;
        }
        sets.forEach((b, i) => out(`${String(i + 1).padStart(2)}  ${b.id}  ${b.reason.padEnd(9)} ${b.tools.join(', ')}  (${b.entries.length} paths)`));
        out(`\nKeeping the last ${cfg.backups.keep} (backups.keep in friday.json). \`friday backup restore [n|id]\` restores one (default: 1, the newest).`);
        return 0;
      }
      if (sub === 'create') {
        const installed = loadAdapters(ctx).filter((a) => cfg.harnesses.includes(a.id));
        if (!installed.length) throw new FridayError('Nothing installed to back up.');
        const { backup } = withBackup(ctx, cfg, 'manual', installed, () => undefined, { always: true });
        out(backup ? `Backup ${backup}.` : 'Nothing to back up.');
        return 0;
      }
      if (sub === 'restore') {
        const set = findBackup(ctx, args.pos[1]);
        const tools = loadAdapters(ctx).filter((a) => set.tools.includes(a.id) || cfg.harnesses.includes(a.id));
        // The restore is itself backed up, so it can be undone the same way.
        const { result, backup } = withBackup(ctx, cfg, 'restore', tools, () => restoreBackup(ctx, set));
        if (!ctx.dryRun) {
          cfg.harnesses = [...set.harnesses];
          if (set.mcp) cfg.mcp = { ...set.mcp };
          saveConfig(ctx, cfg);
          if (cfg.git) gitCommit(ctx, `friday: restore backup ${set.id}`);
        }
        out(`Restored ${set.id} (from before that ${set.reason}): ${result.length ? '' : 'nothing differed.'}`);
        for (const p of result) out(`  ${pretty(p, ctx)}`);
        if (backup) out(`Backup ${backup} holds what was there just now.`);
        out('Memory in ~/.friday is unchanged; use `friday history` / `friday undo` for that.');
        return 0;
      }
      throw new FridayError('Usage: friday backup [list|create|restore [n|id]]');
    }

    case 'mcp': {
      // Started by the tools themselves (registered at install). Speaks MCP on stdin/stdout.
      loadConfig(ctx);
      await serve({ ...ctx, out: (l) => process.stderr.write(l + '\n') }, run, version());
      return 0;
    }

    case 'hook': {
      // Run by the tools at session start, end and compaction, with the event as JSON on stdin.
      // Never fails the session: errors go to ~/.friday/.cache/hooks.log and the exit code is always 0.
      if (args.pos[0] === 'run') {
        // One of the user's own hooks: its output and exit code are the tool's answer, so pass them through.
        try {
          if (!fs.existsSync(path.join(ctx.fridayHome, 'friday.json'))) return 0;
          const raw = await readHookInput();
          const r = runUserHook(ctx, args.pos[1] ?? '', str(args, 'tool') ?? 'cli', raw);
          if (r.stdout) process.stdout.write(r.stdout);
          if (r.stderr) process.stderr.write(r.stderr);
          return r.code;
        } catch (e) {
          logHookError(ctx, e);
          return 0;
        }
      }
      try {
        const event = args.pos[0] as HookEvent;
        if (!HOOK_EVENTS.includes(event)) throw new FridayError(`friday hook: unknown event "${args.pos[0] ?? ''}"`);
        if (!fs.existsSync(path.join(ctx.fridayHome, 'friday.json'))) return 0;
        const raw = await readHookInput();
        let input: HookInput = {};
        try {
          input = raw.trim() ? (JSON.parse(raw) as HookInput) : {};
        } catch {
          /* not JSON: run with what the environment says */
        }
        const printed = runHook(ctx, loadConfig(ctx), event, str(args, 'tool') ?? 'cli', input, str(args, 'on'));
        if (printed) process.stdout.write(`${printed}\n`);
      } catch (e) {
        logHookError(ctx, e);
      }
      return 0;
    }

    case 'history': {
      loadConfig(ctx);
      out(gitLog(ctx, Number(str(args, 'n') ?? 20)) || 'No history (git is off or not installed).');
      return 0;
    }

    case 'undo': {
      loadConfig(ctx);
      const undone = gitUndo(ctx);
      if (!undone) {
        out('Nothing to undo.');
        return 1;
      }
      // Re-read config: the revert may have changed which tools are installed.
      if (!ctx.dryRun) syncAll(ctx, loadConfig(ctx));
      out(`Reverted: ${undone}`);
      return 0;
    }

    default:
      throw new FridayError(`Unknown command "${args.cmd}". Run \`friday help\`.`);
  }
}

const isMain = (() => {
  try {
    return fs.realpathSync(process.argv[1] ?? '') === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      if (e instanceof FridayError) {
        process.stderr.write(`friday: ${e.message}\n`);
        process.exit(2);
      }
      if (isWriteDenied(e)) {
        process.stderr.write(`friday: ${explainWriteDenied(createCtx(), e)}\n`);
        process.exit(3);
      }
      throw e;
    },
  );
}
