import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, FridayError, pretty, resolvePath } from './context.js';
import { type Config, saveConfig } from './config.js';
import { exists, isDir, listDir, readText, removePath, writeText } from './fsx.js';
import { hasBlock, removeBlock, upsertBlock } from './block.js';
import { fileModeContent, instructionTarget, renderInstructions, renderSkill } from './instructions.js';
import { skillsSourceDir } from './memory.js';
import { getAdapter, loadAdapters } from './adapters/registry.js';
import type { AdapterSpec } from './adapters/types.js';

export const MANAGED_MARKER = '.friday-managed';

export interface InstallReport {
  id: string;
  target: string;
  changed: boolean;
  backup?: string;
  skillsDir?: string;
  skills: string[];
  skippedSkills: string[];
}

function backup(ctx: Ctx, adapter: AdapterSpec, file: string): string | undefined {
  if (ctx.dryRun) return undefined;
  const stamp = ctx.now().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(ctx.fridayHome, 'backups', `${adapter.id}-${path.basename(file)}-${stamp}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
  return dest;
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

export function sourceSkills(ctx: Ctx): string[] {
  const dir = skillsSourceDir(ctx);
  return listDir(dir).filter((n) => exists(path.join(dir, n, 'SKILL.md')));
}

function installSkills(ctx: Ctx, cfg: Config, adapter: AdapterSpec): Pick<InstallReport, 'skillsDir' | 'skills' | 'skippedSkills'> {
  if (!adapter.skills || !adapter.capabilities.skills) return { skills: [], skippedSkills: [] };
  const dir = resolvePath(adapter.skills.dir, ctx);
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

export function installAdapter(ctx: Ctx, cfg: Config, adapter: AdapterSpec): InstallReport {
  const target = instructionTarget(ctx, adapter);
  const body = renderInstructions(ctx, cfg, adapter);
  const existing = readText(target);
  let next: string;
  let bak: string | undefined;

  if (adapter.instructions.mode === 'file') {
    next = fileModeContent(adapter, body);
    if (existing !== null && !hasBlock(existing)) bak = backup(ctx, adapter, target);
  } else {
    next = upsertBlock(existing, body);
    if (existing !== null && existing.trim() !== '' && !hasBlock(existing)) bak = backup(ctx, adapter, target);
  }
  const changed = writeText(ctx, target, next);
  return { id: adapter.id, target, changed, backup: bak, ...installSkills(ctx, cfg, adapter) };
}

export function uninstallAdapter(ctx: Ctx, cfg: Config, adapter: AdapterSpec): string[] {
  const touched: string[] = [];
  const candidates = [resolvePath(adapter.instructions.path, ctx), ...(adapter.instructions.preferExisting ?? []).map((p) => resolvePath(p, ctx))];
  for (const file of candidates) {
    const text = readText(file);
    if (!hasBlock(text)) continue;
    if (adapter.instructions.mode === 'file') {
      removePath(ctx, file);
    } else {
      const rest = removeBlock(text!);
      if (rest.trim() === '') removePath(ctx, file);
      else writeText(ctx, file, rest);
    }
    touched.push(file);
  }

  if (adapter.skills) {
    const dir = resolvePath(adapter.skills.dir, ctx);
    const sharedWith = cfg.harnesses
      .filter((id) => id !== adapter.id)
      .map((id) => loadAdapters(ctx).find((a) => a.id === id))
      .filter((a): a is AdapterSpec => !!a?.skills && resolvePath(a.skills.dir, ctx) === dir);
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
  const order = loadAdapters(ctx).map((a) => a.id);
  cfg.harnesses.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  saveConfig(ctx, cfg);
}

export function removeHarness(ctx: Ctx, cfg: Config, id: string): void {
  cfg.harnesses = cfg.harnesses.filter((h) => h !== id);
  saveConfig(ctx, cfg);
}

/** Re-render every installed tool. Called after any memory change so all tools stay current. */
export function syncAll(ctx: Ctx, cfg: Config): InstallReport[] {
  const reports: InstallReport[] = [];
  for (const id of cfg.harnesses) {
    let adapter: AdapterSpec;
    try {
      adapter = getAdapter(ctx, id);
    } catch (e) {
      if (e instanceof FridayError) {
        ctx.out(`  ! skipped "${id}": adapter not found (removed from ~/.friday/adapters?)`);
        continue;
      }
      throw e;
    }
    reports.push(installAdapter(ctx, cfg, adapter));
  }
  return reports;
}

export function describeReport(ctx: Ctx, r: InstallReport): string[] {
  const lines = [`  ${r.changed ? 'wrote' : 'up to date'}  ${pretty(r.target, ctx)}`];
  if (r.backup) lines.push(`  backup     ${pretty(r.backup, ctx)}`);
  if (r.skillsDir) lines.push(`  skills     ${pretty(r.skillsDir, ctx)}: ${r.skills.join(', ') || '(none)'}`);
  for (const s of r.skippedSkills) lines.push(`  ! skipped skill "${s}": a skill with that name already exists and isn't Friday's`);
  return lines;
}
