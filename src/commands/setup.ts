import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import type { Call, Handler } from '../ui/args.js';
import { type Ctx, FridayError, pretty } from '../lib/context.js';
import {
  appliedConfig, configPath, configProblems, DEFAULT_CONFIG, editedByHand, getSetting, loadConfig, markApplied, parseSetting, saveConfig,
  setSetting, SETTINGS, tryConfig,
} from '../home/config.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { brokenHarnesses, harnessName, loadHarnesses } from '../harnesses/registry.js';
import { findBackup, listBackups, removeBackup, restoreBackup, withBackup } from '../install/backup.js';
import { describeChanges } from '../install/changes.js';
import { openEditor } from '../ui/editor.js';
import { isDir, removeMadeFolders, removePath } from '../lib/fsx.js';
import { gitCommit } from '../lib/git.js';
import { closest } from '../ui/help.js';
import { initHome } from '../home/home.js';
import { importFrom } from '../memory/import.js';
import { installWarnings, syncAll } from '../install/install.js';
import { purposeState, updateSoul } from '../memory/soul.js';
import { mcpChanges, mcpWarnings, registerMcp, restoreMcp } from '../install/mcp-register.js';
import { dayKey } from '../memory/memory.js';
import { newer, noteUpdate } from '../app/notice.js';
import { detectHarness, listed } from '../harnesses/presence.js';
import { confirm, pickOne } from '../ui/prompts.js';
import { runnerName } from '../background/runner.js';
import { findTool, parseRunner, settle } from './shared.js';
import { applySchedule, removeSchedule, scheduleProblem } from '../background/schedule.js';
import { buildInfo, buildOrigin, cliPath, ensureLauncher, fetchOrigin, type Follow, isOurLauncher, launcherPath, otherNote, pathCommand, removeFromPath, remoteBranches, staleBuild, updateSelf } from '../app/self.js';
import { addSchedules } from '../background/app-schedule.js';
import { addArrived, addTool, applySetup, askSetup, type Choices, defaultChoices, ensureHome, parseBackfill, takeOut } from '../app/setup.js';
import { ago, list, plural, step, style, title } from '../ui/ui.js';

// ---------- install ----------

/** Setup answers given as options, for people and scripts that don't want the questions. */
function choicesFrom(c: Call): Choices {
  const d = defaultChoices(c.ctx);
  if (c.flag('all')) Object.assign(d, sortOut(c, listed(c.ctx, tryConfig(c.ctx))));
  d.name = c.str('name') ?? d.name;
  d.about = c.str('about') ?? d.about;
  if (c.flag('import')) d.notes = true;
  if (c.flag('no-import')) d.notes = false;
  if (c.flag('old-chats')) d.oldChats = true;
  if (c.flag('no-old-chats')) d.oldChats = false;
  if (c.flag('no-mcp')) d.mcp = false;
  const learn = (c.args.multi.learn ?? []).flatMap((x) => x.split(',')).filter(Boolean);
  if (learn.length) {
    const cfg = tryConfig(c.ctx) ?? DEFAULT_CONFIG;
    d.learn = { ...d.learn, on: true, runners: learn.map((x) => parseRunner(c.ctx, cfg, x)) };
  }
  const back = c.str('backfill');
  if (back !== undefined && !d.learn.on) c.usage('--backfill needs --learn <harness>: it says how far back that harness reads.');
  if (back !== undefined) d.learn.backfill = parseBackfill(back) ?? c.usage(`--backfill takes a number of days or "all", not "${back}".`);
  return d;
}

/** The harnesses that are here, and the ones to wait for. `--anyway`, or being in one already, counts as here. */
function sortOut(c: Call, picked: HarnessSpec[]): Pick<Choices, 'tools' | 'waiting'> {
  const in_ = tryConfig(c.ctx)?.harnesses ?? [];
  const here = (a: HarnessSpec) => c.flag('anyway') || in_.includes(a.id) || detectHarness(c.ctx, a).detected;
  return { tools: picked.filter(here), waiting: picked.filter((a) => !here(a)) };
}

const install: Handler = async (c) => {
  const { ctx } = c;
  // `friday install codex`: just that, no questions.
  const named = c.pos.map((id) => findTool(ctx, id));
  const settings = ['about', 'old-chats', 'no-old-chats', 'learn', 'backfill'].some((f) => c.args.flags[f] !== undefined);
  if (named.length && !settings) {
    const { tools, waiting } = sortOut(c, named);
    const cfg = ensureHome(ctx, c.str('name'));
    if (waiting.length) {
      cfg.waiting = [...new Set([...cfg.waiting, ...waiting.map((a) => a.id)])];
      if (!ctx.dryRun) saveConfig(ctx, cfg);
      const them = waiting.length > 1;
      c.say(`${list(waiting.map((a) => a.name))} ${them ? "aren't" : "isn't"} on this computer, so nothing was written.`);
      c.say(`  Once ${them ? 'they are' : 'it is'}, run this again or \`friday sync\`. ${them ? 'They are' : 'It is'} here after all? Add \`--anyway\`.`);
      if (!tools.length) return 0;
      c.say();
    }
    ensureLauncher(ctx);
    withBackup(ctx, cfg, 'install', tools, () => tools.forEach((a) => addTool(ctx, cfg, a, !c.flag('no-mcp'))));
    if (c.flag('import')) for (const a of tools) describeImport(c, a);
    applySchedule(ctx, cfg);
    if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: install ${tools.map((a) => a.id).join(', ')}`);
    const other = otherNote(ctx);
    const path = other ? undefined : pathCommand(ctx);
    if (other) c.say(`\n  ! ${other}`);
    if (path) c.say(`\nTo run \`friday\` from any terminal, add its folder to your PATH:\n      ${path}`);
    if (!ctx.dryRun) c.say(`\nStart a new chat in ${list(tools.map((a) => a.name))} to use it. \`friday install\` alone walks through the other settings.`);
    return 0;
  }
  const choices = choicesFrom(c);
  if (named.length) Object.assign(choices, sortOut(c, loadHarnesses(ctx).filter((a) => named.some((t) => t.id === a.id) || tryConfig(ctx)?.harnesses.includes(a.id))));
  if (named.length || c.flag('yes') || c.flag('all')) {
    if (!choices.tools.length && !choices.waiting.length) {
      throw new FridayError(`None of the harnesses Friday works with is on this computer. Name one to have it added once it is: \`friday install ${listed(ctx).map((a) => a.id).join('|')}\``);
    }
    applySetup(ctx, choices);
    await addSchedules(ctx, tryConfig(ctx) ?? DEFAULT_CONFIG);
    return 0;
  }
  if (!ctx.interactive) throw new FridayError('Setup asks questions, and nobody is at this terminal. `friday install --yes` sets it up with the defaults; `friday install --help` lists the options.');
  const answers = await askSetup(ctx, choices);
  if (!answers) {
    c.say('\nStopped. Nothing was changed. Start again with `friday install`.');
    return 0;
  }
  c.say();
  applySetup(ctx, answers);
  await addSchedules(ctx, tryConfig(ctx) ?? DEFAULT_CONFIG);
  return 0;
};

function describeImport(c: Call, a: HarnessSpec): void {
  const r = importFrom(c.ctx, a);
  const fresh = r.files.filter((f) => f.status !== 'same');
  c.say(r.files.length ? `  ✓ ${a.name}: ${plural(r.files.length, 'file')}${fresh.length < r.files.length ? `, ${fresh.length || 'none'} changed since the last time` : ' copied'}` : `  · ${a.name}: nothing of yours to copy`);
  for (const f of fresh) c.say(`      ${pretty(f.source, c.ctx)}`);
  for (const f of r.removed) c.say(`      ${pretty(f, c.ctx)} removed, because its original is gone`);
}

const importTools: Handler = (c) => {
  const cfg = loadConfig(c.ctx);
  const tools = c.pos.length ? c.pos.map((id) => findTool(c.ctx, id)) : loadHarnesses(c.ctx).filter((a) => cfg.harnesses.includes(a.id));
  if (!tools.length) c.usage('Friday isn\'t in any harness yet, so name the ones to copy from.');
  c.say(title(c.ctx, 'What your harnesses know'));
  for (const a of tools) describeImport(c, a);
  if (!c.ctx.dryRun && cfg.git) gitCommit(c.ctx, `friday: import ${tools.map((a) => a.id).join(', ')}`);
  return 0;
};

const init: Handler = (c) => {
  const r = initHome(c.ctx, { name: c.str('name') });
  c.say(r.created.length ? `✓ Created ${pretty(c.ctx.fridayHome, c.ctx)}` : `${pretty(c.ctx.fridayHome, c.ctx)} is already there.`);
  c.say('Next: `friday install` adds it to your harnesses.');
  return 0;
};

// ---------- uninstall ----------

/** What Friday set up on the computer besides the harnesses: the schedule, the launcher and the PATH line. */
function leaveComputer(c: Call): void {
  const { ctx } = c;
  if (removeSchedule(ctx).files.length) c.say('  ✓ Background learning: stopped');
  for (const f of removeFromPath(ctx)) c.say(`  ✓ PATH: line removed from ${pretty(f, ctx)}`);
  if (isOurLauncher(ctx) && removePath(ctx, launcherPath(ctx))) c.say(`  ✓ ${pretty(launcherPath(ctx), ctx)}: removed`);
}

const uninstall: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const purge = c.flag('purge');
  const named = c.pos.length && !purge ? c.pos.map((id) => findTool(ctx, id).id) : undefined;
  const all = loadHarnesses(ctx);
  const tools = all.filter((a) => (named ? named.includes(a.id) && !cfg.waiting.includes(a.id) : cfg.harnesses.includes(a.id)));
  const waiting = all.filter((a) => cfg.waiting.includes(a.id) && (!named || named.includes(a.id)));
  if (!named) for (const l of brokenHarnesses(ctx)) c.say(`! ${l}. Until then I can't take Friday out of it.`);
  if (!tools.length && !waiting.length && !purge) {
    c.say("Friday isn't in any harness.");
    return 0;
  }
  if (ctx.interactive && !c.flag('yes') && !ctx.dryRun) {
    c.say(tools.length ? `This takes Friday out of ${list(tools.map((a) => a.name))}. Your own settings in them stay.` : 'Friday is in no harness.');
    c.say(purge ? `Your memory in ${pretty(ctx.fridayHome, ctx)} is moved aside, not deleted.` : `Your memory in ${pretty(ctx.fridayHome, ctx)} stays.`);
    if (!(await confirm(ctx, 'Go ahead?', false))) {
      c.say('Nothing was changed.');
      return 0;
    }
  }
  const { backup } = withBackup(ctx, cfg, 'uninstall', tools, () => {
    for (const a of tools) {
      const r = takeOut(ctx, cfg, a);
      c.say(`  ✓ ${a.name}: ${r.files.length ? `taken out of ${plural(r.files.length, 'file')}` : 'nothing of Friday was there'}`);
      for (const w of r.warnings) c.say(`    ! ${w}`);
    }
  });
  if (waiting.length) {
    cfg.waiting = cfg.waiting.filter((id) => !waiting.some((a) => a.id === id));
    if (!ctx.dryRun) saveConfig(ctx, cfg);
    c.say(`  ✓ ${list(waiting.map((a) => a.name))}: off the list. Nothing had been written for ${waiting.length > 1 ? 'them' : 'it'}`);
  }
  const last = (!cfg.harnesses.length && !cfg.waiting.length) || purge;
  if (last) leaveComputer(c);
  removeMadeFolders(ctx);
  if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: uninstall ${[...tools, ...waiting].map((a) => a.id).join(', ')}`);
  if (purge && !ctx.dryRun) {
    const aside = asideFolder(ctx);
    fs.renameSync(ctx.fridayHome, aside);
    c.say(`  ✓ Your memory: moved to ${pretty(aside, ctx)}`);
    c.say(`\nTo start fresh:\n      ${comeBack()}`);
    c.say(`To get your old memory back, before a new install:\n      mv ${pretty(aside, ctx)} ${pretty(ctx.fridayHome, ctx)}`);
    return 0;
  }
  // Without the launcher `friday` may not be a command anymore, so the way back is spelled out.
  if (last) c.say(`\nYour memory is still in ${pretty(ctx.fridayHome, ctx)}. To bring Friday back with it:\n      ${comeBack()}`);
  else if (backup) c.say('\n`friday backup restore` puts it back.');
  return 0;
};

const comeBack = () => `node "${cliPath()}" install`;

/** A free name beside ~/.friday for the memory set aside. */
function asideFolder(ctx: Ctx): string {
  const base = `${ctx.fridayHome}-removed-${dayKey(ctx.now())}`;
  let aside = base;
  for (let i = 2; isDir(aside); i++) aside = `${base}-${i}`;
  return aside;
}

// ---------- sync and settings ----------

/** Put everything friday.json and ~/.friday say into the tools and the scheduler, a line per tool that changed. */
function applyAll(c: Call, opts: { diff?: boolean; preview?: boolean; only?: string[] } = {}): boolean {
  const cfg = loadConfig(c.ctx);
  const ctx: Ctx = { ...c.ctx, dryRun: c.ctx.dryRun || !!opts.preview, changes: [] };
  const all = loadHarnesses(ctx);
  // Tools the user took out of `harnesses` by hand leave as if uninstalled.
  const leaving = opts.only?.length ? [] : all.filter((a) => appliedConfig(ctx).harnesses?.includes(a.id) && !cfg.harnesses.includes(a.id));
  const tools = all.filter((a) => cfg.harnesses.includes(a.id) && (!opts.only?.length || opts.only.includes(a.id)));
  let any = false;
  const launcher = ensureLauncher(ctx);
  withBackup(ctx, cfg, 'sync', [...tools, ...leaving], () => {
    for (const a of leaving) {
      takeOut(ctx, cfg, a);
      any = true;
      c.say(`  ✓ ${a.name}: Friday taken out, as friday.json says`);
    }
    for (const a of tools) {
      const from = ctx.changes!.length;
      // MCP first: the instructions mention the MCP tools only once they're registered.
      const mcp = cfg.noMcp?.includes(a.id) ? [] : registerMcp(ctx, cfg, a);
      const reports = syncAll(ctx, cfg, { only: a.id });
      const files = describeChanges(ctx, a, ctx.changes!.slice(from));
      const lines = [...files.summary, ...mcpChanges(mcp).map((m) => `MCP server     ${m}`)];
      any ||= lines.length > 0;
      c.say(lines.length ? `  ${opts.preview ? '·' : '✓'} ${a.name}` : `  · ${a.name}: ${opts.preview ? 'nothing would change' : 'already up to date'}`);
      for (const l of lines) c.say(`    ${l}`);
      if (opts.diff) for (const l of files.diff) c.out(`      ${l.startsWith('+ ') ? style(ctx, 'green', l) : l.startsWith('- ') ? style(ctx, 'red', l) : style(ctx, 'dim', l)}`);
      for (const w of [...reports.flatMap((r) => installWarnings(ctx, r)), ...mcpWarnings(mcp, { sync: true })]) c.say(`    ! ${w}`);
    }
  });
  if (launcher.status === 'written') any = true;
  if (!opts.preview && !c.ctx.dryRun) {
    const s = applySchedule(c.ctx, cfg);
    if (s.manual) c.say(`  ${scheduleProblem(s)}`);
    if (!opts.only?.length) markApplied(c.ctx);
    if (cfg.git) gitCommit(c.ctx, 'friday: sync');
  }
  return any;
}

const sync: Handler = (c) => {
  const cfg = loadConfig(c.ctx);
  const only = c.pos.map((id) => findTool(c.ctx, id));
  const out = only.find((a) => !cfg.harnesses.includes(a.id));
  if (out) throw new FridayError(`Friday isn't in ${out.name}: \`friday harness add ${out.id}\``);
  c.say(title(c.ctx, 'Sync', `Friday ${buildInfo().version}${buildOrigin() ? `, ${buildOrigin()}` : ''}`));
  const stale = staleBuild(c.ctx);
  if (stale) c.say(`  ! ${stale}`);
  for (const p of configProblems(c.ctx)) c.say(`  ! friday.json: ${p}`);
  for (const p of brokenHarnesses(c.ctx)) c.say(`  ! ${p}`);
  if (!c.flag('diff') && !c.ctx.dryRun) {
    addArrived(c.ctx, cfg);
    // Before the harnesses, so they get it in the same go.
    const soul = updateSoul(c.ctx);
    if (soul) c.say(`  · ${soul}`);
  } else if (purposeState(c.ctx) === 'starter') c.say('  · SOUL.md would get what your AI is here for');
  if (!cfg.harnesses.length && !appliedConfig(c.ctx).harnesses?.length) {
    if (cfg.waiting.length) {
      c.say(`  Nothing to do: ${list(cfg.waiting.map((id) => harnessName(c.ctx, id)))} ${cfg.waiting.length > 1 ? "aren't" : "isn't"} on this computer yet.`);
      return 0;
    }
    c.say("  Friday isn't in any harness yet. Start with `friday install`.");
    return 0;
  }
  applyAll(c, { diff: c.flag('diff'), only: only.map((a) => a.id) });
  return 0;
};

const diff: Handler = (c) => {
  loadConfig(c.ctx);
  c.say(title(c.ctx, 'What `friday sync` would change'.replace(/`/g, '')));
  const any = applyAll(c, { diff: true, preview: true });
  c.say(any ? '\nNothing was changed. `friday sync` applies it.' : '\nEverything is up to date.');
  return 0;
};

const shown = (v: unknown): string => (v === true ? 'on' : v === false ? 'off' : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(', ') || 'none' : typeof v === 'string' ? v : v === undefined ? 'none' : JSON.stringify(v) === '[]' || JSON.stringify(v) === '{}' ? 'none' : JSON.stringify(v));

const config: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const [first, second] = c.pos;
  if (first === 'path') {
    c.out(configPath(ctx));
    return 0;
  }
  if (c.flag('json')) {
    c.out(JSON.stringify(first ? getSetting(cfg, first) : cfg, null, 2));
    return 0;
  }
  if (!first || first === 'list') {
    c.say(title(ctx, 'Settings', pretty(configPath(ctx), ctx)));
    for (const p of configProblems(ctx)) c.say(`  ! ${p}`);
    const keys = SETTINGS.map((s) => s.key.length);
    let section = '';
    for (const s of SETTINGS) {
      const v = getSetting(cfg, s.key);
      const changed = JSON.stringify(v) !== JSON.stringify(getSetting(DEFAULT_CONFIG, s.key));
      if (s.group !== section) c.say(`\n${style(ctx, 'bold', s.group)}`);
      section = s.group;
      const value = s.key === 'job.runners' && cfg.job.runners.length ? cfg.job.runners.map(runnerName).join(', ') : shown(v);
      c.say(`  ${s.key.padEnd(Math.max(...keys))}  ${changed ? style(ctx, 'green', value) : value}`);
      c.say(`  ${' '.repeat(Math.max(...keys))}  ${style(ctx, 'dim', `${s.about}${s.command ? `. Set with ${s.command}` : ''}`)}`);
    }
    c.say(`\nChange one: \`friday config <setting> <value>\`. Edit the file: \`friday config edit\`.${ctx.look.color ? ' Green values are yours, the rest are defaults.' : ''}`);
    return 0;
  }
  if (first === 'edit') {
    openEditor(ctx, configPath(ctx));
    loadConfig(ctx); // says what's wrong when it can't be read, before anything is applied
    if (!editedByHand(ctx)) {
      c.say('No changes.');
      return 0;
    }
    for (const p of configProblems(ctx)) c.say(`! ${p}`);
    c.say(title(ctx, 'Applying your settings'));
    applyAll(c);
    return 0;
  }
  const reset = first === 'reset' || first === 'unset';
  // `config set key value` and `config get key` work too: other CLIs' commands are written that way.
  const key = reset || first === 'set' || first === 'get' ? second : first;
  const value = reset ? undefined : (first === 'set' ? c.pos.slice(2) : first === 'get' ? [] : c.pos.slice(1)).join(' ');
  if (!key) return c.usage(`\`friday config ${first}\` needs the name of a setting.`);
  const s = SETTINGS.find((x) => x.key === key);
  if (!s) {
    const near = closest(key, SETTINGS.map((x) => x.key));
    throw new FridayError(`There's no setting "${key}".${near ? ` Did you mean ${near}?` : ''} \`friday config\` lists them.`);
  }
  if (!reset && !value) {
    if (first === 'set') return c.usage(`Give the value too: \`friday config ${key} <value>\``);
    c.say(`${style(ctx, 'bold', key)}  ${shown(getSetting(cfg, key))}`);
    c.say(`  ${s.about}. Default: ${shown(getSetting(DEFAULT_CONFIG, key))}.${s.choices ? ` Takes ${s.choices.join(' or ')}.` : ''}`);
    return 0;
  }
  if (key === 'harnesses') throw new FridayError('`friday harness add` and `friday harness remove` change which harnesses Friday is in.');
  const before = shown(getSetting(cfg, key));
  setSetting(cfg, key, reset ? structuredClone(getSetting(DEFAULT_CONFIG, key)) : parseSetting(key, value!));
  saveConfig(ctx, cfg);
  c.say(`✓ ${key}: ${shown(getSetting(cfg, key))}${before === shown(getSetting(cfg, key)) ? ' (as it was)' : ` (was ${before})`}`);
  if (key === 'job.enabled' && cfg.job.enabled && !cfg.job.runners.length) c.say('! No model is called until you pick a harness: `friday agent update learning`');
  settle(ctx, cfg);
  return 0;
};

// ---------- update ----------

const update: Handler = async (c) => {
  const { ctx } = c;
  const cfg = tryConfig(ctx);
  const build = buildInfo();
  const back = c.flag('default');
  let branch = c.args.flags.branch;
  if (back && branch) c.usage('Pick one: --branch or --default.');
  if (branch === true) {
    step(ctx, 'Looking for branches', () => fetchOrigin(ctx), () => 'Branches, newest first');
    const all = remoteBranches();
    if (!ctx.interactive) {
      for (const b of all) c.out(b);
      c.say('\nSwitch to one: `friday update --branch <name>`');
      return 0;
    }
    branch = await pickOne(ctx, all.slice(0, 15).map((b, i) => ({ label: b, hint: b === cfg?.update.branch ? 'you follow this one' : '', value: b, on: i === 0 })));
  }
  const follow: Follow = back ? { channel: 'release' } : typeof branch === 'string' ? { channel: 'branch', branch } : { channel: cfg?.update.channel ?? 'release', branch: cfg?.update.branch };
  const r = updateSelf(ctx, follow, { switching: back || !!branch, check: c.flag('check'), step: (label, work, done) => step(ctx, label, work, () => done ?? label) });
  const where = r.release ? r.target.slice(1) : r.target;
  const following = follow.channel === 'branch';
  if (!c.flag('check') && !ctx.dryRun && cfg) {
    cfg.update = { check: cfg.update.check, ...(following ? { channel: 'branch' as const, branch: r.target } : { channel: 'release' as const }) };
    saveConfig(ctx, cfg);
  }
  noteUpdate(ctx, c.flag('check') || ctx.dryRun ? r : undefined);
  const wayBack = 'Go back to the main version any time: `friday update --default`';
  if (c.flag('check') || ctx.dryRun) {
    c.say(r.newer ? `\n${newer(build.version, r) ? `Update available: ${newer(build.version, r)}.` : `This would switch to ${where}.`} \`friday update${branch ? ` --branch ${where}` : back ? ' --default' : ''}\` gets it.` : `\nYou have the newest ${r.release ? 'version' : `of ${where}`}: ${build.version}.`);
    if (following && !branch) c.say(wayBack);
    return 0;
  }
  if (!r.newer) {
    c.say(`\n✓ You have the newest ${r.release ? 'version' : `of ${where}`}: ${build.version}${buildOrigin() ? ` (${buildOrigin()})` : ''}`);
    if (following) c.say(`  You follow ${where}. ${wayBack}`);
    return 0;
  }
  const next = buildInfo();
  c.say(`\n✓ Friday is now ${next.version}${buildOrigin(next) ? ` (${buildOrigin(next)})` : ''}, from ${build.version}${build.commit ? ` (${build.commit})` : ''}`);
  if (following) c.say(`  \`friday update\` follows ${where} from now on. ${wayBack}`);
  if (!following && !r.release) c.say(`  There's no release yet, so Friday follows ${where}.`);
  if (!cfg) return 0;
  c.say();
  // The new build writes the tools' files, so they match what it does.
  return spawnSync(process.execPath, [cliPath(), 'sync', '--home', ctx.fridayHome], { stdio: 'inherit' }).status ?? 1;
};

const version: Handler = (c) => {
  const cfg = tryConfig(c.ctx);
  const b = buildInfo();
  c.say(`friday ${b.version}${buildOrigin(b) ? ` (${buildOrigin(b)})` : ''}`);
  const stale = staleBuild(c.ctx);
  if (stale) c.say(`! ${stale}`);
  if (cfg?.update.channel === 'branch') c.say(`Follows ${cfg.update.branch ?? 'the branch its clone tracks'}. Back to the main version: \`friday update --default\``);
  return 0;
};

// ---------- backups ----------

const backup: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const part = c.part(['list', 'add', 'create', 'restore', 'remove'], 'list');
  if (part === 'list') {
    const sets = listBackups(ctx);
    c.say(title(ctx, 'Backups', `of your harnesses' files; the last ${cfg.backups.keep} are kept`));
    if (!sets.length) c.say('  None yet. Friday makes one before it changes your harnesses.');
    sets.forEach((b, i) => c.say(`  ${String(i + 1).padStart(2)}  ${ago(ctx, b.created).padEnd(16)}  ${(b.reason === 'manual' ? 'made by you' : `before a${/^[aeiou]/.test(b.reason) ? 'n' : ''} ${b.reason}`).padEnd(19)}  ${style(ctx, 'dim', list(b.tools.map((id) => loadHarnesses(ctx).find((a) => a.id === id)?.name ?? id)))}`));
    if (sets.length) c.say('\nPut one back: `friday backup restore <number>`. Your memory has its own history: `friday undo --list`.');
    return 0;
  }
  if (part === 'create' || part === 'add') {
    const tools = loadHarnesses(ctx).filter((a) => cfg.harnesses.includes(a.id));
    if (!tools.length) throw new FridayError("Friday isn't in any harness, so there is nothing to back up.");
    const made = withBackup(ctx, cfg, 'manual', tools, () => undefined, { always: true }).backup;
    c.say(made ? `✓ Backed up the files of ${list(tools.map((a) => a.name))}` : 'Nothing to back up.');
    return 0;
  }
  if (part === 'remove') {
    if (!c.pos[1]) return c.usage('Give the number `friday backup` shows.');
    const old = findBackup(ctx, c.pos[1]);
    if (ctx.interactive && !c.flag('yes') && !ctx.dryRun && !(await confirm(ctx, `Delete the backup from ${ago(ctx, old.created)}? This one can't be undone.`, false))) {
      c.say('Nothing was changed.');
      return 0;
    }
    if (!ctx.dryRun) removeBackup(ctx, old);
    c.say(`✓ Deleted the backup from ${ago(ctx, old.created)}`);
    return 0;
  }
  const set = findBackup(ctx, c.pos[1]);
  const tools = loadHarnesses(ctx).filter((a) => set.tools.includes(a.id) || cfg.harnesses.includes(a.id));
  // The restore is backed up too, so it can be undone the same way.
  const { result, backup: undo } = withBackup(ctx, cfg, 'restore', tools, () => {
    // Before the files: the harness's own command changes its settings, and those may be in the set.
    for (const w of set.mcp ? mcpWarnings(tools.flatMap((a) => restoreMcp(ctx, cfg, a, set.mcp!))) : []) c.say(`  ! ${w}`);
    return restoreBackup(ctx, set);
  });
  if (!ctx.dryRun) {
    cfg.harnesses = [...set.harnesses];
    if (set.mcp) cfg.mcp = { ...set.mcp };
    saveConfig(ctx, cfg);
    if (cfg.harnesses.length) {
      ensureLauncher(ctx);
      applySchedule(ctx, cfg);
    } else leaveComputer(c);
    removeMadeFolders(ctx);
    markApplied(ctx);
    if (cfg.git) gitCommit(ctx, `friday: restore backup ${set.id}`);
  }
  c.say(result.length ? `✓ Put back ${plural(result.length, 'file or folder', 'files and folders')} from before that ${set.reason}` : 'Nothing was different, so nothing changed.');
  for (const p of result) c.say(`    ${pretty(p, ctx)}`);
  if (!cfg.harnesses.length && !ctx.dryRun) c.say(`  Friday is in no harness now. Your memory is still in ${pretty(ctx.fridayHome, ctx)}. To bring Friday back:\n      ${comeBack()}`);
  else if (undo) c.say('  Changed your mind? `friday backup restore` undoes this one.');
  return 0;
};

export const setupCommands: Record<string, Handler> = { install, import: importTools, init, uninstall, sync, diff, config, update, version, backup };
