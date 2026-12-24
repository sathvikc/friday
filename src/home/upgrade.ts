import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import { type Config, configPath, loadConfig, saveConfig, tryConfig } from './config.js';
import { cacheFile, exists, readJson, readText, writeText } from '../lib/fsx.js';
import { gitChanges, gitCommit } from '../lib/git.js';
import { migrateLayout } from './layout.js';
import { skillsSourceDir } from '../memory/memory.js';
import { describeRunner } from '../harnesses/models.js';
import { jobState, suggestedRunners } from '../background/runner.js';
import { harnessName } from '../harnesses/registry.js';
import { SKILLS } from '../install/templates.js';

/**
 * Bring a home made by an older Friday up to date, once, before the first command that needs it. Returns what
 * to tell the user. Memory and settings are moved, never dropped.
 */
export function upgradeHome(ctx: Ctx): string[] {
  if (ctx.dryRun || !exists(configPath(ctx))) return [];
  const notes: string[] = [];
  const moved = migrateLayout(ctx);
  if (moved) notes.push(`Your files moved to the new layout: ${[...moved.moved, ...moved.merged].join(', ')}${moved.removed.length ? `; removed unedited ${moved.removed.join(', ')}` : ''}.`);
  const skills = refreshSkills(ctx);
  const settings = upgradeConfig(ctx);
  if (settings) notes.push(settings);
  if ((notes.length || skills) && tryConfig(ctx)?.git) gitCommit(ctx, 'friday: upgrade');
  return notes;
}

/**
 * Version 1 ran background work with every installed harness unless the user chose. Version 2 runs only on tools in
 * `job.runners`. A home where that work is already running keeps it, with the tools it was using written down so
 * the user can see and change them; one where it never ran starts with it off.
 */
function upgradeConfig(ctx: Ctx): string | undefined {
  type Old = Partial<Omit<Config, 'version'>> & { version?: number; job?: Partial<Config['job']> & { tool?: string; since?: string; perRun?: number } };
  const old = readJson<Old | null>(configPath(ctx), null);
  if (!old || (old.version ?? 1) >= 2) return undefined;
  const cfg = loadConfig(ctx);
  const running = old.job?.enabled !== false && !!(old.job?.liveFrom ?? old.job?.since ?? jobState(ctx).lastRun);
  // The first configs named one harness and a cutoff date.
  if (old.job?.tool && !cfg.job.runners.length) cfg.job.runners = [{ tool: old.job.tool }];
  if (old.job?.since && !cfg.job.liveFrom) Object.assign(cfg.job, { liveFrom: old.job.since, backfillDays: 0 });
  for (const gone of ['tool', 'since', 'perRun']) delete (cfg.job as Record<string, unknown>)[gone];
  const chose = cfg.job.runners.length > 0;
  cfg.job.enabled = running;
  if (running && !chose) cfg.job.runners = suggestedRunners(ctx, cfg.harnesses);
  cfg.version = 2;
  saveConfig(ctx, cfg);
  if (!running || chose || !cfg.job.runners.length) return undefined;
  const who = cfg.job.runners.map((r) => describeRunner(r, harnessName(ctx, r.tool))).join(', then ');
  return `Background learning was already on, with ${who}. It stays that way. \`friday agent update learning\` picks other harnesses or models, \`friday agent off learning\` turns it off.`;
}

const hash = (t: string) => createHash('sha1').update(t).digest('hex');
const shipped = () => hash(JSON.stringify(SKILLS));
const skillsRecord = (ctx: Ctx) => cacheFile(ctx, 'skills.json');

/** Remember the skills a new home starts with, as Friday wrote them. */
export function recordSkills(ctx: Ctx): void {
  writeText(ctx, skillsRecord(ctx), `${JSON.stringify({ all: shipped(), skills: Object.fromEntries(Object.entries(SKILLS).map(([n, t]) => [n, hash(t)])) })}\n`);
}

/**
 * Friday's own skills live in ~/.friday/skills so the user can change them, which means a newer Friday has to bring
 * its newer ones. A skill the user edited or deleted is left as they want it.
 */
function refreshSkills(ctx: Ctx): boolean {
  const all = shipped();
  const file = skillsRecord(ctx);
  const written = readJson<{ all?: string; skills?: Record<string, string> }>(file, {});
  if (written.all === all) return false;
  let changed = false;
  // Homes from before this record: what the history says. One change means Friday wrote it and nobody touched it.
  const changes = written.skills ? new Map<string, number>() : gitChanges(ctx, 'skills');
  const seen = { ...written.skills };
  for (const [name, text] of Object.entries(SKILLS)) {
    const target = path.join(skillsSourceDir(ctx), name, 'SKILL.md');
    const now = readText(target);
    const times = changes.get(`skills/${name}/SKILL.md`) ?? 0;
    const untouched = now === null ? !seen[name] && !times : now === text || (seen[name] ? hash(now) === seen[name] : times === 1);
    if (!untouched) continue;
    changed = writeText(ctx, target, text) || changed;
    seen[name] = hash(text);
  }
  writeText(ctx, file, `${JSON.stringify({ all, skills: seen })}\n`);
  return changed;
}
