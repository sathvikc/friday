import path from 'node:path';
import { toolsForInstructions } from '../tools/tools.js';
import { fileURLToPath } from 'node:url';
import { type Ctx, resolvePath } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { exists, listDir, readText } from '../lib/fsx.js';
import { CURATED, type CuratedKey, cleanForPrompt, curatedPath, identityName, readCurated, recentNotes } from '../memory/memory.js';
import { renderTemplate } from '../lib/render.js';
import { BASE_TEMPLATE, DETAIL_TEMPLATE } from './templates.js';
import { loadHarnesses } from '../harnesses/registry.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { wrapBlock } from '../lib/block.js';
import { splitLearned } from '../memory/learned.js';
import { fridayOnPath, isOurLauncher, launcherPath, pathFiles } from '../app/self.js';

/**
 * The command agents should run: `friday` where a new terminal finds it, else the launcher, else this exact
 * install. A PATH line setup just added counts, or the files would differ between this terminal and the next.
 */
export function resolveCommand(ctx: Ctx, cfg: Config): string {
  if (cfg.command) return cfg.command;
  if (fridayOnPath(ctx) || (isOurLauncher(ctx) && pathFiles(ctx).length)) return 'friday';
  if (ctx.platform !== 'win32' && isOurLauncher(ctx)) return /\s/.test(launcherPath(ctx)) ? `"${launcherPath(ctx)}"` : launcherPath(ctx);
  const self = fileURLToPath(new URL('../cli.js', import.meta.url));
  return `node "${self}"`;
}

export function homeLabel(ctx: Ctx): string {
  const rel = path.relative(ctx.home, ctx.fridayHome);
  return rel && !rel.startsWith('..') ? `~/${rel.split(path.sep).join('/')}` : ctx.fridayHome;
}

/** Render the instructions one harness receives: base template + memory + that harness's overlay. */
export function renderInstructions(ctx: Ctx, cfg: Config, harness: HarnessSpec): string {
  const custom = readText(path.join(ctx.fridayHome, 'instructions', 'base.md'));
  const data = templateData(ctx, cfg, harness);
  // Tools in `lean.harnesses` get the core alone; the rest get the longer guidance in the same file.
  const detail = sharers(ctx, cfg, harness).every((a) => isLean(cfg, a)) ? '' : renderTemplate(DETAIL_TEMPLATE, data).trim();
  return renderTemplate(custom ?? BASE_TEMPLATE, { ...data, detail });
}

/** True when this harness gets only the core instructions (`lean.harnesses`). */
export function isLean(cfg: Config, harness: HarnessSpec): boolean {
  return cfg.lean.harnesses.includes(harness.id);
}

/**
 * The harnesses that read the same instruction file as this one, itself included. They share one part in it, worded for
 * all of them: one each would be read twice, and one that each rewrote its own way would never stay the same.
 */
export function sharers(ctx: Ctx, cfg: Config, harness: HarnessSpec): HarnessSpec[] {
  const file = instructionTarget(ctx, harness);
  return loadHarnesses(ctx).filter((a) => a.id === harness.id || (cfg.harnesses.includes(a.id) && a.instructions.mode === 'block' && instructionTarget(ctx, a) === file));
}

function templateData(ctx: Ctx, cfg: Config, harness: HarnessSpec) {
  const all = sharers(ctx, cfg, harness);
  const overlay = [...new Set(all.flatMap((a) => [a.overlay?.trim(), cleanForPrompt(readText(path.join(ctx.fridayHome, 'instructions', 'harness', `${a.id}.md`)) ?? '')]))].filter(Boolean).join('\n\n');
  const can = (what: keyof HarnessSpec['capabilities']) => all.every((a) => a.capabilities[what]);
  const data = {
    name: identityName(ctx),
    harness: { id: all[0]!.id, name: all.map((a) => a.name).join(' or ') },
    caps: { mcp: can('mcp'), hooks: can('hooks'), skills: can('skills'), headless: can('headless'), transcripts: can('transcripts') },
    mcp: all.every((a) => cfg.mcp?.[a.id]),
    cmd: resolveCommand(ctx, cfg),
    home: homeLabel(ctx),
    soul: readCurated(ctx, 'soul'),
    user: readCurated(ctx, 'user'),
    rules: readCurated(ctx, 'rules'),
    memory: readCurated(ctx, 'memory'),
    recent: recentNotes(ctx, cfg),
    tools: toolsForInstructions(ctx, resolveCommand(ctx, cfg)),
    overlay,
    imports: importLines(ctx, harness),
  };
  // Render overlay first so it can use the same variables.
  data.overlay = overlay ? renderTemplate(overlay, data).trim() : '';
  return data;
}

/** For tools that resolve imports themselves: one import line per memory file that exists. */
function importLines(ctx: Ctx, harness: HarnessSpec): string {
  const syntax = harness.instructions.imports?.syntax;
  if (!syntax) return '';
  const order: CuratedKey[] = ['soul', 'user', 'rules', 'memory'];
  const home = homeLabel(ctx);
  const files = order.filter((k) => exists(curatedPath(ctx, k)));
  // Inlined memory says this where the learned part starts; an imported file is read as it is.
  const learned = files.some((k) => splitLearned(readText(curatedPath(ctx, k)) ?? '').learned.length);
  return [
    ...files.map((k) => syntax.replace('{path}', `${home}/${CURATED[k]}`)),
    ...(learned ? ['', 'In these files, lines under "Learned from your chats" were picked up from earlier sessions. Where one disagrees with a line above it, the line above wins.'] : []),
  ].join('\n');
}

/** Where this harness's instructions go (honours preferExisting, e.g. Codex's AGENTS.override.md). */
export function instructionTarget(ctx: Ctx, harness: HarnessSpec): string {
  for (const p of harness.instructions.preferExisting ?? []) {
    const full = resolvePath(p, ctx);
    if (exists(full) && (readText(full) ?? '').trim() !== '') return full;
  }
  return resolvePath(harness.instructions.path, ctx);
}

/** Full content for a file-mode target. */
export function fileModeContent(harness: HarnessSpec, body: string): string {
  return `${harness.instructions.frontmatter ?? ''}${wrapBlock(body)}`;
}

export function renderSkill(ctx: Ctx, cfg: Config, raw: string): string {
  return raw.replace(/\{\{cmd\}\}/g, resolveCommand(ctx, cfg));
}

// ---------- per-model instructions ----------

/**
 * A model id as the tools report it, reduced to what files are matched against:
 * "anthropic/claude-opus-4-5[1m]" → "claude-opus-4-5". Claude Code may send an object.
 */
export function modelKey(model: unknown): string | undefined {
  const raw = typeof model === 'string' ? model : model && typeof model === 'object' ? (model as { id?: unknown }).id : undefined;
  if (typeof raw !== 'string') return undefined;
  const key = raw.trim().toLowerCase().split('/').pop()!.replace(/\[[^\]]*\]$/, '').trim();
  return key || undefined;
}

/** Most-specific match in one folder: the longest file name (without .md) that the model id starts with. */
function pickByPrefix(dir: string, key: string): string | undefined {
  const names = listDir(dir)
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .map((f) => f.slice(0, -3))
    .filter((n) => n && key.startsWith(n.toLowerCase()))
    .sort((a, b) => b.length - a.length);
  return names[0] ? path.join(dir, `${names[0]}.md`) : undefined;
}

/** Characters of model instructions a session start may add. Codex honours ~2,500 tokens, Claude Code 10,000 characters. */
export const MODEL_CONTEXT_MAX = 4000;

/**
 * Instructions the user wrote for one model, in any harness (`instructions/model/<prefix>.md`) and in one
 * tool (`instructions/harness/<harness>/model/<prefix>.md`), the second last so it can refine the first.
 * A tool's instruction file is shared by every model, so these reach the session through the start hook,
 * which knows the model.
 */
export function modelInstructions(ctx: Ctx, toolId: string, model: unknown): { key?: string; text: string; files: string[] } {
  const key = modelKey(model);
  if (!key) return { text: '', files: [] };
  const base = path.join(ctx.fridayHome, 'instructions');
  const files = [pickByPrefix(path.join(base, 'model'), key), pickByPrefix(path.join(base, 'harness', toolId, 'model'), key)].filter((f): f is string => !!f);
  let text = files
    .map((f) => cleanForPrompt(readText(f) ?? ''))
    .filter(Boolean)
    .join('\n\n');
  if (text.length > MODEL_CONTEXT_MAX) text = `${text.slice(0, MODEL_CONTEXT_MAX - 1).trimEnd()}…`;
  return { key, text, files };
}
