/**
 * Onboarding a harness Friday doesn't ship: `friday harness new` writes a JSON file to start from,
 * `friday harness check` says what each part of it would do on this machine, before `install` writes
 * anything. The `friday-add-harness` skill walks an agent through filling it in from the harness's docs.
 */
import path from 'node:path';
import { type Ctx, FridayError, type PathSpec, pretty, resolvePath } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { exists, findBin, localCommand, readText, writeText } from '../lib/fsx.js';
import { tryHookScript } from '../install/hooks.js';
import { renderInstructions, renderSkill } from '../install/instructions.js';
import { isOurLauncher, launcherPath, otherFriday, ownCommand } from '../app/self.js';
import { SKILLS } from '../install/templates.js';
import { harnessSources } from '../memory/transcripts.js';
import { BUILTIN_HARNESSES } from './builtin.js';
import { harnessesDir, harnessFile, harnessProblems, loadHarnesses } from './registry.js';
import { scriptChats, scriptMessages } from './script.js';
import type { HarnessSpec } from './types.js';

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

/** The starting point for a new tool: every part Friday can use, pointing under `~/.<id>`, all off. */
function skeleton(id: string, name: string): HarnessSpec & { _todo: string[] } {
  const home = `~/.${id}`;
  return {
    id,
    name,
    detect: { paths: [home], bins: [id] },
    instructions: { mode: 'file', path: `${home}/rules/friday.md` },
    skills: { dir: '~/.agents/skills' },
    capabilities: { mcp: false, hooks: false, skills: false, headless: false, transcripts: false },
    sources: [],
    notes: [],
    _todo: [
      'Replace every path with the one the tool documents for user-level (global) config, never a project file.',
      'instructions: "file" when the tool reads every .md in a folder, else "block" in its one global file.',
      'Add skills, agents, hooks, mcp, transcripts and headless only once verified; set the matching capability true.',
      'List the docs pages and CLI versions you checked in sources. Delete _todo when done.',
    ],
  };
}

/** A built-in's spec as a starting point: its shape, with every path moved under `~/.<id>` so nothing points at the other tool. */
function likeBuiltin(id: string, name: string, like: HarnessSpec): HarnessSpec & { _todo: string[] } {
  // A path is moved from the segment that names the other tool (`.codex`, `devin`, `.claude.json`) on.
  const names = new Set([like.id, ...(like.detect.bins ?? [])]);
  const one = (raw: string) => {
    const parts = raw.replace(/^\$\{[A-Za-z0-9_]+:-([^}]*)\}/, '$1').split('/');
    const i = parts.findIndex((seg) => names.has(seg.replace(/^\./, '').replace(/\.json$/, '')));
    if (i === -1) return raw;
    if (i === parts.length - 1 && parts[i]!.endsWith('.json')) return `~/.${id}.json`;
    return [`~/.${id}`, ...parts.slice(i + 1)].join('/');
  };
  const move = (p: PathSpec): PathSpec => one(typeof p === 'string' ? p : p.default);
  const bin = like.detect.bins?.[0];
  const argv = (a: string[]) => a.map((x, i) => (i === 0 && x === bin ? id : x));
  const spec: HarnessSpec = {
    id,
    name,
    detect: { paths: [`~/.${id}`], bins: [id] },
    instructions: { ...like.instructions, path: move(like.instructions.path), ...(like.instructions.preferExisting ? { preferExisting: like.instructions.preferExisting.map(move) } : {}) },
    ...(like.skills ? { skills: { dir: move(like.skills.dir) } } : {}),
    ...(like.agents ? { agents: { ...like.agents, dir: move(like.agents.dir) } } : {}),
    ...(like.hooks ? { hooks: { ...like.hooks, file: move(like.hooks.file), notice: undefined } } : {}),
    ...(like.mcp ? { mcp: { add: argv(like.mcp.add), remove: argv(like.mcp.remove), config: move(like.mcp.config) } } : {}),
    ...(like.transcripts ? { transcripts: { ...like.transcripts, dir: move(like.transcripts.dir), sources: undefined } } : {}),
    ...(like.headless ? { headless: { argv: argv(like.headless.argv), ...(like.headless.older ? { older: { ...like.headless.older, argv: argv(like.headless.older.argv) } } : {}), ...(like.headless.model ? { model: like.headless.model } : {}) } } : {}),
    capabilities: { ...like.capabilities },
    sources: [],
    notes: [`Started from ${like.name}'s file; every part is unverified for ${name} until checked.`],
  };
  return JSON.parse(JSON.stringify({ ...spec, _todo: [`Copied from ${like.id}: check each path, event name, flag and format against ${name}'s own docs or CLI help, and delete what it doesn't have.`, ...skeleton(id, name)._todo.slice(1)] }));
}

export function newHarness(ctx: Ctx, id: string, opts: { name?: string; like?: string } = {}): string {
  if (!ID_RE.test(id)) throw new FridayError('The id is lowercase letters, digits and dashes, like "acme-agent".');
  const file = harnessFile(ctx, id) ?? path.join(harnessesDir(ctx), `${id}.json`);
  if (exists(file)) throw new FridayError(`${pretty(file, ctx)} already exists. Edit it, then \`friday harness check ${id}\`.`);
  const name = opts.name ?? id.replace(/(^|-)(\w)/g, (_m, s: string, c: string) => `${s ? ' ' : ''}${c.toUpperCase()}`);
  let spec: object;
  if (opts.like) {
    const like = BUILTIN_HARNESSES.find((a) => a.id === opts.like);
    if (!like) throw new FridayError(`--like takes a built-in harness: ${BUILTIN_HARNESSES.map((a) => a.id).join(', ')}`);
    if (like.id === id) throw new FridayError(`To change ${like.name} itself, copy its entry from \`friday harness --json\``);
    spec = likeBuiltin(id, name, like);
  } else spec = skeleton(id, name);
  writeText(ctx, file, JSON.stringify(spec, null, 2) + '\n');
  return file;
}

/** What to paste into an AI that can run commands, so it adds a harness Friday doesn't know. The guide it points to holds the steps. */
export function harnessPrompt(ctx: Ctx, name?: string): string {
  const friday = isOurLauncher(ctx) ? launcherPath(ctx) : otherFriday(ctx) ? ownCommand(ctx) : 'friday';
  return `Add ${name || 'the AI harness you run in'} to Friday, my personal AI. Run this in the terminal and follow the steps it prints: ${/\s/.test(friday) && !friday.startsWith('node ') ? `"${friday}"` : friday} harness guide`;
}

/** The steps for adding a harness: the friday-add-harness skill, for an AI that doesn't have Friday's skills yet. */
export function harnessGuide(ctx: Ctx, cfg: Config): string {
  const own = readText(path.join(ctx.fridayHome, 'skills', 'friday-add-harness', 'SKILL.md'));
  return renderSkill(ctx, cfg, own ?? SKILLS['friday-add-harness']!).replace(/^---\n[\s\S]*?\n---\n/, '').trim();
}

export interface HarnessCheck {
  id?: string;
  lines: string[];
  problems: number;
  warnings: number;
}

/** What each part of a harness would do here: paths, programs, collisions with other harnesses, the rendered size. */
export function checkHarness(ctx: Ctx, cfg: Config, idOrFile: string): HarnessCheck {
  const lines: string[] = [];
  let problems = 0;
  let warnings = 0;
  const problem = (s: string) => (problems++, lines.push(`  ✗ ${s}`));
  const warn = (s: string) => (warnings++, lines.push(`  ! ${s}`));
  const ok = (s: string) => lines.push(`  ✓ ${s}`);

  const asFile = idOrFile.endsWith('.json') ? path.resolve(ctx.cwd, idOrFile) : (harnessFile(ctx, idOrFile) ?? path.join(harnessesDir(ctx), `${idOrFile}.json`));
  let spec: HarnessSpec & { _todo?: unknown };
  let source: string;
  const text = readText(asFile);
  if (text !== null) {
    source = pretty(asFile, ctx);
    try {
      spec = JSON.parse(text);
    } catch (e) {
      return { lines: [`${source}`, `  ✗ not valid JSON: ${(e as Error).message}`], problems: 1, warnings: 0 };
    }
    for (const p of harnessProblems(spec)) problem(p);
    if (problems) return { lines: [source, ...lines], problems, warnings };
    spec = { ...spec, detect: spec.detect ?? {}, file: asFile };
  } else {
    const builtin = BUILTIN_HARNESSES.find((a) => a.id === idOrFile);
    if (!builtin) throw new FridayError(`There's no harness "${idOrFile}": start one with \`friday harness new ${idOrFile}\`.`);
    spec = builtin;
    source = 'built-in';
  }
  lines.unshift(`${spec.id}  ${spec.name}  (${source})`);
  const where = (p: PathSpec) => resolvePath(p, ctx);
  const shown = (p: string) => pretty(p, ctx);
  if (spec._todo) warn('_todo is still in the file: finish those steps, then delete it');

  // Paths another harness already uses: installing would write into that harness's files.
  const others = loadHarnesses(ctx).filter((a) => a.id !== spec.id);
  const owner = (p: string, pick: (a: HarnessSpec) => PathSpec | undefined) => others.find((a) => {
    const q = pick(a);
    return q && where(q) === p;
  });

  const det = [...(spec.detect.paths ?? []).map((p) => where(p)).filter(exists).map(shown), ...(spec.detect.bins ?? []).map((b) => findBin(b, ctx)).filter((b): b is string => !!b)];
  if (det.length) ok(`detect        found ${det[0]}`);
  else warn(`detect        nothing found on this machine (${[...(spec.detect.paths ?? []).map((p) => shown(where(p))), ...(spec.detect.bins ?? [])].join(', ') || 'no paths or bins'}); install needs the id named`);

  const instr = where(spec.instructions.path);
  const taken = owner(instr, (a) => a.instructions.path);
  const folder = exists(path.dirname(instr));
  if (taken && spec.instructions.mode === 'block' && taken.instructions.mode === 'block') (spec.file ? warn : ok)(`instructions  ${shown(instr)}  [managed block]  (${taken.name} reads it too: one part for both${spec.file ? `. Give ${spec.name} its own if it doesn't read this one` : ''})`);
  else if (taken) problem(`instructions  ${shown(instr)} is ${taken.name}'s file; give this harness its own`);
  else if (spec.instructions.mode === 'file' && exists(instr) && !(readText(instr) ?? '').includes('friday:start')) problem(`instructions  ${shown(instr)} exists and isn't Friday's: use mode "block" for a file the user also writes`);
  else (folder ? ok : warn)(`instructions  ${shown(instr)}  [${spec.instructions.mode === 'block' ? 'managed block' : 'own file'}]${folder ? '' : '  (its folder doesn\'t exist yet: is this where the tool looks?)'}`);
  try {
    const words = renderInstructions(ctx, cfg, spec).split(/\s+/).filter(Boolean).length;
    ok(`render        ${words} words${cfg.lean.harnesses.includes(spec.id) ? ' (lean core)' : ''}`);
    if (spec.instructions.maxBytes && Buffer.byteLength(renderInstructions(ctx, cfg, spec)) > spec.instructions.maxBytes) warn(`render        over maxBytes (${spec.instructions.maxBytes})`);
  } catch (e) {
    problem(`render        ${(e as Error).message}`);
  }

  if (spec.skills) {
    const d = where(spec.skills.dir);
    const shared = others.filter((a) => a.skills && where(a.skills.dir) === d).map((a) => a.name);
    if (!spec.capabilities.skills) warn('skills        a folder is set but capabilities.skills is false');
    else ok(`skills        ${shown(d)}${shared.length ? `  (shared with ${shared.join(', ')}: fine when the tool reads it)` : ''}`);
  } else if (spec.capabilities.skills) problem('skills        capabilities.skills is true but there is no skills.dir');

  if (spec.agents) {
    const d = where(spec.agents.dir);
    const t = owner(d, (a) => a.agents?.dir);
    if (t) problem(`agents        ${shown(d)} is ${t.name}'s folder`);
    else ok(`agents        ${shown(d)}  [${spec.agents.format}, *${spec.agents.ext}]`);
  }

  if (spec.hooks) {
    const f = where(spec.hooks.file);
    const t = owner(f, (a) => a.hooks?.file);
    const events = Object.entries(spec.hooks.events).map(([k, v]) => `${k}=${v}`).join(', ');
    if (t) problem(`hooks         ${shown(f)} is ${t.name}'s file: its hooks would run twice`);
    else if (!spec.capabilities.hooks) warn('hooks         hooks are set but capabilities.hooks is false');
    else if (!events) warn('hooks         no events mapped: nothing would be installed');
    else ok(`hooks         ${shown(f)}  [${spec.hooks.format}: ${events}]`);
  } else if (spec.capabilities.hooks) problem('hooks         capabilities.hooks is true but there are no hooks');

  if (spec.script) {
    const [bin] = localCommand(ctx, path.dirname(asFile), spec.script);
    const file = spec.script.find((w) => /^\.[\\/]/.test(w));
    if (!bin) problem(`script        ${spec.script[0]} isn't on this computer`);
    else if (file && !exists(path.join(path.dirname(asFile), file))) problem(`script        ${shown(path.join(path.dirname(asFile), file))} isn't there`);
    else {
      const wrong = tryHookScript(ctx, spec);
      if (wrong) problem(`script        ${wrong}`);
      else if (spec.hooks?.format === 'script') ok("script        `hooks`: puts Friday's in and takes them out again. `event` and `answer` are asked once a chat starts; `friday doctor` says if they fail");
      if (spec.transcripts?.format === 'script') {
        try {
          const chats = scriptChats(ctx, spec).sort((a, b) => b.updated.getTime() - a.updated.getTime());
          const n = chats[0] ? scriptMessages(ctx, spec, chats[0].id).length : 0;
          (n ? ok : warn)(`script        \`chats\`: ${chats.length} found${chats[0] ? `, ${n} message${n === 1 ? '' : 's'} in the newest` : ''}`);
        } catch (e) {
          problem(`script        ${(e as Error).message}`);
        }
      }
    }
  }

  if (spec.mcp) {
    const add = spec.mcp.add.join(' ');
    if (!add.includes('{name}') || !add.includes('{command}')) problem('mcp           add must contain {name} and {command}');
    else if (!spec.mcp.remove.join(' ').includes('{name}')) problem('mcp           remove must contain {name}');
    else if (!findBin(spec.mcp.add[0]!, ctx)) warn(`mcp           ${spec.mcp.add[0]} isn't on PATH here; registration will be skipped`);
    else ok(`mcp           ${add}`);
    const t = owner(where(spec.mcp.config), (a) => a.mcp?.config);
    if (t) problem(`mcp           ${shown(where(spec.mcp.config))} is ${t.name}'s config`);
  } else if (spec.capabilities.mcp) problem('mcp           capabilities.mcp is true but there is no mcp');

  if (spec.transcripts && spec.transcripts.format !== 'script') {
    const dirs = [spec.transcripts, ...(spec.transcripts.sources ?? [])].map((t) => where(t.dir));
    const present = dirs.filter(exists);
    const n = harnessSources(ctx, spec).length;
    if (!present.length) warn(`transcripts   no source folders exist here (${dirs.map(shown).join(', ')})`);
    else {
      const location = present.length === 1 ? `in ${shown(present[0]!)}` : `across ${present.map(shown).join(', ')}`;
      (n ? ok : warn)(`transcripts   ${n} session file${n === 1 ? '' : 's'} ${location}${n || present.length > 1 ? '' : ' match transcripts.match'}`);
      const missing = dirs.filter((d) => !exists(d));
      if (missing.length) warn(`transcripts   source folders missing (${missing.map(shown).join(', ')})`);
    }
  }

  if (spec.headless) {
    const bin = spec.headless.argv[0];
    if (!spec.capabilities.headless) warn('headless      set but capabilities.headless is false');
    else if (!bin || !findBin(bin, ctx)) warn(`headless      ${bin ?? '(empty argv)'} isn't on PATH here`);
    else ok(`headless      ${spec.headless.argv.join(' ')}`);
  }
  if (!(spec.sources ?? []).length) warn('sources       none listed: add the docs pages or CLI version each path came from');
  return { id: spec.id, lines, problems, warnings };
}
