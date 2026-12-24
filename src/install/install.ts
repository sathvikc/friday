import path from 'node:path';
import { type Ctx, FridayError, pretty, resolvePath } from '../lib/context.js';
import { type Config, saveConfig } from '../home/config.js';
import { exists, isDir, isWriteDenied, listDir, readText, removePath, writeText } from '../lib/fsx.js';
import { hasBlock, removeBlock, upsertBlock } from '../lib/block.js';
import { fileModeContent, instructionTarget, renderInstructions, renderSkill, sharers } from './instructions.js';
import { skillsSourceDir } from '../memory/memory.js';
import { brokenHarness, getHarness, loadHarnesses } from '../harnesses/registry.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { ensureWritableRoot, profileSnippet, removeWritableRoot } from './codex-sandbox.js';
import { scheduleFiles } from '../background/schedule.js';
import { isOurLauncher, launcherPath, pathFiles } from '../app/self.js';
import { type HookReport, hasOurHooks, installHooks, uninstallHooks } from './hooks.js';
import { pullBack, pulledWords } from './pullback.js';
import { type SubagentReport, installSubagents, installedSubagents, removeSubagents } from './subagents.js';

/**
 * Putting Friday into a harness, taking it out, and bringing every harness up to date (`friday sync`).
 */

const MANAGED_MARKER = '.friday-managed';

export interface InstallReport {
  id: string;
  target: string;
  changed: boolean;
  /** Lines found in Friday's part of the file that it hadn't written, now waiting in review. */
  pulled?: string[];
  skillsDir?: string;
  skills: string[];
  skippedSkills: string[];
  sandbox?: { file: string; status: 'added' | 'present' | 'profile-mode' | 'manual'; snippet?: string };
  hooks?: HookReport;
  agents?: SubagentReport;
}

function walk(dir: string, rel = ''): string[] {
  const out: string[] = [];
  for (const name of listDir(path.join(dir, rel))) {
    const r = path.join(rel, name);
    if (isDir(path.join(dir, r))) out.push(...walk(dir, r));
    else out.push(r);
  }
  return out;
}

function sourceSkills(ctx: Ctx): string[] {
  const dir = skillsSourceDir(ctx);
  return listDir(dir).filter((n) => exists(path.join(dir, n, 'SKILL.md')));
}

function installSkills(ctx: Ctx, cfg: Config, harness: HarnessSpec): Pick<InstallReport, 'skillsDir' | 'skills' | 'skippedSkills'> {
  if (!harness.skills || !harness.capabilities.skills) return { skills: [], skippedSkills: [] };
  const dir = resolvePath(harness.skills.dir, ctx);
  const names = sourceSkills(ctx);
  const skills: string[] = [];
  const skippedSkills: string[] = [];
  for (const name of names) {
    const dest = path.join(dir, name);
    if (exists(dest) && !exists(path.join(dest, MANAGED_MARKER))) {
      skippedSkills.push(name); // someone else's skill with the same name: never clobber it
      continue;
    }
    const src = path.join(skillsSourceDir(ctx), name);
    for (const rel of walk(src)) {
      const raw = readText(path.join(src, rel)) ?? '';
      writeText(ctx, path.join(dest, rel), rel === 'SKILL.md' ? renderSkill(ctx, cfg, raw) : raw);
    }
    writeText(ctx, path.join(dest, MANAGED_MARKER), 'Installed by friday. Edit the source in ~/.friday/skills instead.\n');
    skills.push(name);
  }
  // Remove skills Friday installed earlier that no longer exist in ~/.friday/skills.
  for (const name of listDir(dir)) {
    if (!names.includes(name) && exists(path.join(dir, name, MANAGED_MARKER))) removePath(ctx, path.join(dir, name));
  }
  return { skillsDir: dir, skills, skippedSkills };
}

/** Write everything a harness gets. `tell` hears of each part as it is in place: what it is, and how much of it where. */
export function installHarness(ctx: Ctx, cfg: Config, harness: HarnessSpec, tell: (part: string, where: string) => void = () => {}): InstallReport {
  const target = instructionTarget(ctx, harness);
  const body = renderInstructions(ctx, cfg, harness);
  const existing = readText(target);
  const next = harness.instructions.mode === 'file' ? fileModeContent(harness, body) : upsertBlock(existing, body);
  // Before it is written over: lines someone added to Friday's part, there.
  const pulled = pullBack(ctx, harness, existing, next);
  const changed = writeText(ctx, target, next);
  tell('Instructions', pretty(target, ctx));
  const skills = installSkills(ctx, cfg, harness);
  if (skills.skills.length) tell('Skills', `${skills.skills.length} in ${pretty(skills.skillsDir!, ctx)}`);
  const sandbox = allowSandboxWrites(ctx, harness);
  const hooks = installHooks(ctx, cfg, harness);
  if (hooks && (hooks.events.length || hooks.user.length)) tell('Hooks', `${hooks.events.length + hooks.user.length} in ${pretty(hooks.file, ctx)}`);
  const agents = installSubagents(ctx, harness);
  if (agents?.written.length) tell('Subagents', `${agents.written.length} in ${pretty(resolvePath(harness.agents!.dir, ctx), ctx)}`);
  return { id: harness.id, target, changed, pulled, ...skills, sandbox, hooks, agents };
}

/** Let the tool's sandbox write to ~/.friday, or say exactly what to add when Friday shouldn't edit the config itself. */
function allowSandboxWrites(ctx: Ctx, harness: HarnessSpec): InstallReport['sandbox'] {
  if (harness.sandbox?.format !== 'codex-toml') return undefined;
  const file = resolvePath(harness.sandbox.config, ctx);
  const existing = readText(file);
  const edit = ensureWritableRoot(existing ?? '', ctx.fridayHome);
  if (edit.status === 'added') writeText(ctx, file, edit.text);
  const snippet =
    edit.status === 'profile-mode'
      ? profileSnippet(ctx.fridayHome)
      : edit.status === 'manual'
        ? `Add ${JSON.stringify(ctx.fridayHome.split('\\').join('/'))} to writable_roots under [sandbox_workspace_write].`
        : undefined;
  return { file, status: edit.status, snippet };
}

export function uninstallHarness(ctx: Ctx, cfg: Config, harness: HarnessSpec): string[] {
  const touched: string[] = [];
  const rest = sharers(ctx, cfg, harness).filter((a) => a.id !== harness.id);
  const shared = rest.length ? instructionTarget(ctx, harness) : undefined;
  const candidates = [resolvePath(harness.instructions.path, ctx), ...(harness.instructions.preferExisting ?? []).map((p) => resolvePath(p, ctx))];
  for (const file of candidates) {
    const text = readText(file);
    if (!hasBlock(text)) continue;
    if (file === shared) {
      // Another harness still reads it: the part stays, worded without this one.
      writeText(ctx, file, upsertBlock(text, renderInstructions(ctx, cfg, rest[0]!)));
      continue;
    }
    if (harness.instructions.mode === 'file') {
      removePath(ctx, file);
    } else {
      const rest = removeBlock(text!);
      if (rest.trim() === '') removePath(ctx, file);
      else writeText(ctx, file, rest);
    }
    touched.push(file);
  }

  if (harness.sandbox?.format === 'codex-toml') {
    const file = resolvePath(harness.sandbox.config, ctx);
    const text = readText(file);
    if (text !== null) {
      const rest = removeWritableRoot(text, ctx.fridayHome);
      if (rest !== text) {
        if (rest.trim() === '') removePath(ctx, file);
        else writeText(ctx, file, rest);
        touched.push(file);
      }
    }
  }

  if (uninstallHooks(ctx, harness)) touched.push(resolvePath(harness.hooks!.file, ctx));
  touched.push(...removeSubagents(ctx, harness));

  if (harness.skills) {
    const dir = resolvePath(harness.skills.dir, ctx);
    const sharedWith = cfg.harnesses
      .filter((id) => id !== harness.id)
      .map((id) => loadHarnesses(ctx).find((a) => a.id === id))
      .filter((a): a is HarnessSpec => !!a?.skills && resolvePath(a.skills.dir, ctx) === dir);
    if (!sharedWith.length) {
      for (const name of listDir(dir)) {
        if (exists(path.join(dir, name, MANAGED_MARKER)) && removePath(ctx, path.join(dir, name))) touched.push(path.join(dir, name));
      }
    }
  }
  return touched;
}

export function addHarness(ctx: Ctx, cfg: Config, id: string): void {
  if (cfg.harnesses.includes(id)) return;
  cfg.harnesses.push(id);
  const order = loadHarnesses(ctx).map((a) => a.id);
  cfg.harnesses.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  saveConfig(ctx, cfg);
}

export function removeHarness(ctx: Ctx, cfg: Config, id: string): void {
  cfg.harnesses = cfg.harnesses.filter((h) => h !== id);
  saveConfig(ctx, cfg);
}

const PENDING_SYNC = '.pending-sync';

/**
 * Re-render every installed harness. Called after any memory change so all tools stay current.
 *
 * From inside a sandboxed agent (Codex) the memory write succeeds but other harnesses' config files
 * are read-only. That's expected: the note is saved, and the next sync from anywhere else
 * (any friday command that changes memory, or `friday sync`) catches the tools up.
 */
export function syncAll(ctx: Ctx, cfg: Config, opts: { tolerateDenied?: boolean; only?: string } = {}): InstallReport[] {
  const reports: InstallReport[] = [];
  const denied: string[] = [];
  for (const id of cfg.harnesses.filter((h) => !opts.only || h === opts.only)) {
    let harness: HarnessSpec;
    try {
      harness = getHarness(ctx, id);
    } catch (e) {
      if (e instanceof FridayError) {
        ctx.out(`  ! ${brokenHarness(ctx, id) ?? `${id} was skipped: Friday doesn't know this harness. Its file in ~/.friday/harnesses may be gone.`}`);
        continue;
      }
      throw e;
    }
    try {
      reports.push(installHarness(ctx, cfg, harness));
    } catch (e) {
      if (!opts.tolerateDenied || !isWriteDenied(e)) throw e;
      denied.push(harness.id);
    }
  }
  const marker = path.join(ctx.fridayHome, PENDING_SYNC);
  if (denied.length) writeText(ctx, marker, `${denied.join('\n')}\n`);
  else removePath(ctx, marker);
  return reports;
}

/** Tools whose last re-render was blocked by a sandbox. */
export function pendingSync(ctx: Ctx): string[] {
  return (readText(path.join(ctx.fridayHome, PENDING_SYNC)) ?? '').split('\n').filter(Boolean);
}

/** What Friday left alone, and what the user has to do themselves. */
export function installWarnings(ctx: Ctx, r: InstallReport): string[] {
  const out = [
    ...r.skippedSkills.map((s) => `Skill ${s} was left alone: you have one with that name that isn't Friday's.`),
    ...(r.agents?.skipped ?? []).map((a) => `Subagent ${a} was left alone: you have one with that name that isn't Friday's.`),
  ];
  if (r.pulled?.length) out.push(`${pulledWords(r.pulled.length, getHarness(ctx, r.id).name)}.`);
  if (r.hooks?.status === 'unreadable') out.push(`Hooks were left out: ${r.hooks.problem ?? `${pretty(r.hooks.file, ctx)} isn't valid JSON`}. Fix it, then run \`friday sync\`.`);
  if (r.hooks?.notice) out.push(r.hooks.notice);
  if (r.sandbox?.snippet) out.push(`To let this harness save memory, add this to ${pretty(r.sandbox.file, ctx)}:\n${r.sandbox.snippet.split('\n').map((l) => `      ${l}`).join('\n')}`);
  return out;
}

export interface FootprintEntry {
  tool: string;
  /** instructions, managed block, skill, sandbox root, hooks, mcp server (joined with " + " when one file holds several). */
  kind: string;
  path: string;
}

/**
 * Everything Friday has written outside ~/.friday, found by its markers rather than by config, so
 * leftovers from a tool that's no longer in friday.json still show up.
 */
export function footprint(ctx: Ctx, cfg: Config): FootprintEntry[] {
  const out: FootprintEntry[] = [];
  const add = (e: FootprintEntry) => {
    const same = out.find((x) => x.path === e.path);
    if (same) {
      if (!same.kind.split(' + ').includes(e.kind)) same.kind += ` + ${e.kind}`;
      return;
    }
    out.push(e);
  };
  // Tools that have Friday first: a skills folder can be shared with one that doesn't.
  const inUse = (a: HarnessSpec) => cfg.harnesses.includes(a.id);
  for (const a of loadHarnesses(ctx).sort((x, y) => Number(inUse(y)) - Number(inUse(x)))) {
    for (const file of [resolvePath(a.instructions.path, ctx), ...(a.instructions.preferExisting ?? []).map((p) => resolvePath(p, ctx))]) {
      if (hasBlock(readText(file))) add({ tool: a.id, kind: a.instructions.mode === 'file' ? 'instructions' : 'managed block', path: file });
    }
    if (a.skills) {
      const dir = resolvePath(a.skills.dir, ctx);
      for (const name of listDir(dir)) if (exists(path.join(dir, name, MANAGED_MARKER))) add({ tool: a.id, kind: 'skill', path: path.join(dir, name) });
    }
    if (a.sandbox?.format === 'codex-toml') {
      const file = resolvePath(a.sandbox.config, ctx);
      const text = readText(file);
      if (text !== null && removeWritableRoot(text, ctx.fridayHome) !== text) add({ tool: a.id, kind: 'sandbox root', path: file });
    }
    for (const f of installedSubagents(ctx, a)) add({ tool: a.id, kind: 'subagent', path: f });
    if (a.hooks) {
      const file = resolvePath(a.hooks.file, ctx);
      if (hasOurHooks(readText(file))) add({ tool: a.id, kind: 'hooks', path: file });
    }
    // Registered through the tool's CLI as "friday"; the file is the tool's, shared with its other servers.
    if (a.mcp && cfg.mcp?.[a.id]) add({ tool: a.id, kind: 'mcp server', path: resolvePath(a.mcp.config, ctx) });
  }
  for (const f of scheduleFiles(ctx)) if (readText(f) !== null) add({ tool: 'friday', kind: 'background job', path: f });
  if (isOurLauncher(ctx)) add({ tool: 'friday', kind: 'launcher', path: launcherPath(ctx) });
  for (const f of pathFiles(ctx)) add({ tool: 'friday', kind: 'PATH line', path: f });
  return out;
}
