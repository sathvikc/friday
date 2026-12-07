#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Ctx, createCtx, FridayError, pretty, resolvePath } from './context.js';
import { type Config, loadConfig } from './config.js';
import { initHome } from './home.js';
import { detectAdapter, getAdapter, loadAdapters } from './adapters/registry.js';
import { addHarness, describeReport, installAdapter, removeHarness, syncAll, uninstallAdapter } from './install.js';
import { forget, recall, remember, teach, teachSkill } from './memory.js';
import { renderInstructions } from './instructions.js';
import { doctor } from './doctor.js';
import { gitCommit, gitLog, gitUndo } from './git.js';

const HELP = `friday: one personal AI across Devin, GitHub Copilot, Codex and Claude Code.

Setup
  friday init [--name <name>]          Create ~/.friday (soul, identity, user, rules, memory, skills)
  friday install [tool...] [--all]     Add Friday to tools (default: every tool found on this machine)
  friday uninstall [tool...] [--all]   Remove Friday cleanly (your own content is left untouched)
  friday sync                          Re-render every installed tool after editing ~/.friday
  friday doctor                        Check memory sizes and each tool's state
  friday adapters [--json]             List supported tools, paths and capabilities
  friday render <tool>                 Print exactly what a tool receives

Memory
  friday remember [--from <tool>] [--tag <t>] "<fact>"    Add a note to today's journal
  friday recall "<keywords>" [--limit n]                  Search everything Friday knows
  friday teach [--as user|rule|memory] [--from <tool>] "<text>"
  friday teach --skill <name> --description "<when>" <steps | ->   Create a skill in every tool
  friday forget "<keywords>" [--yes]                      Show matches; --yes deletes them
  friday history [-n 20]                                  Recent memory changes
  friday undo                                             Revert the last memory change

Flags
  --dry-run   Show what would change without writing anything
  FRIDAY_HOME overrides ~/.friday

Tools: devin, copilot (VS Code + CLI), codex, claude`;

const BOOL_FLAGS = new Set(['dry-run', 'all', 'yes', 'json', 'force', 'help', 'version']);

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

function textArg(args: Args): string {
  const joined = args.pos.join(' ');
  if (joined === '-') return fs.readFileSync(0, 'utf8');
  return joined;
}

function version(): string {
  const pkg = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
  try {
    return (JSON.parse(fs.readFileSync(pkg, 'utf8')) as { version: string }).version;
  } catch {
    return 'unknown';
  }
}

/** After any memory change: re-render every tool so the next session anywhere sees it. */
function afterChange(ctx: Ctx, cfg: Config, message: string): void {
  syncAll(ctx, cfg);
  if (cfg.git) gitCommit(ctx, message);
}

function selectAdapters(ctx: Ctx, args: Args, cfg: Config | null, mode: 'install' | 'uninstall') {
  const all = loadAdapters(ctx);
  if (args.pos.length) return args.pos.map((id) => getAdapter(ctx, id));
  if (args.flags.all) return mode === 'install' ? all : all.filter((a) => cfg?.harnesses.includes(a.id));
  if (mode === 'uninstall') return all.filter((a) => cfg?.harnesses.includes(a.id));
  const found = all.filter((a) => detectAdapter(ctx, a).detected);
  if (!found.length) {
    throw new FridayError(`No supported tools found. Name them explicitly: friday install ${all.map((a) => a.id).join(' ')}`);
  }
  return found;
}

export async function run(argv: string[], ctx: Ctx = createCtx()): Promise<number> {
  const args = parseArgs(argv);
  ctx.dryRun = !!args.flags['dry-run'];
  const out = ctx.out;
  if (args.flags.version || args.cmd === 'version') {
    out(version());
    return 0;
  }
  if (args.flags.help || args.cmd === 'help') {
    out(HELP);
    return 0;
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
      const adapters = selectAdapters(ctx, args, cfg, 'install');
      for (const a of adapters) {
        out(`${a.name}`);
        for (const l of describeReport(ctx, installAdapter(ctx, cfg, a))) out(l);
        if (!ctx.dryRun) addHarness(ctx, cfg, a.id);
      }
      if (!ctx.dryRun && cfg.git) gitCommit(ctx, `friday: install ${adapters.map((a) => a.id).join(', ')}`);
      return 0;
    }

    case 'uninstall': {
      const cfg = loadConfig(ctx);
      const adapters = selectAdapters(ctx, args, cfg, 'uninstall');
      if (!adapters.length) out('Nothing installed.');
      for (const a of adapters) {
        // Remove from config first so shared skill folders are cleaned when the last user goes.
        const before = [...cfg.harnesses];
        cfg.harnesses = cfg.harnesses.filter((h) => h !== a.id);
        const touched = uninstallAdapter(ctx, cfg, a);
        cfg.harnesses = before;
        out(`${a.name}: ${touched.length ? touched.map((t) => pretty(t, ctx)).join(', ') : 'nothing to remove'}`);
        if (!ctx.dryRun) removeHarness(ctx, cfg, a.id);
      }
      if (!ctx.dryRun && cfg.git) gitCommit(ctx, `friday: uninstall ${adapters.map((a) => a.id).join(', ')}`);
      return 0;
    }

    case 'sync': {
      const cfg = loadConfig(ctx);
      if (!cfg.harnesses.length) {
        out('Nothing installed yet. Run `friday install`.');
        return 0;
      }
      for (const r of syncAll(ctx, cfg)) {
        out(getAdapter(ctx, r.id).name);
        for (const l of describeReport(ctx, r)) out(l);
      }
      if (cfg.git) gitCommit(ctx, 'friday: sync');
      return 0;
    }

    case 'doctor':
    case 'status': {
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

    case 'render': {
      const cfg = loadConfig(ctx);
      const id = args.pos[0];
      if (!id) throw new FridayError('Usage: friday render <tool>');
      out(renderInstructions(ctx, cfg, getAdapter(ctx, id)).trimEnd());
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
      const hits = recall(ctx, textArg(args), limit);
      if (!hits.length) {
        out('Nothing found.');
        return 1;
      }
      for (const h of hits) out(`${path.relative(ctx.fridayHome, h.file)}:${h.line}  ${h.text}`);
      return 0;
    }

    case 'teach': {
      const cfg = loadConfig(ctx);
      const skill = str(args, 'skill');
      if (skill) {
        const file = teachSkill(ctx, skill, str(args, 'description') ?? '', textArg(args));
        afterChange(ctx, cfg, `friday: teach skill ${skill}`);
        out(`Skill "${skill}" saved to ${pretty(file, ctx)} and installed into: ${cfg.harnesses.join(', ') || '(no tools yet)'}`);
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
      throw e;
    },
  );
}
