import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Ctx, resolvePath } from './context.js';
import type { Config } from './config.js';
import { exists, findBin, readText } from './fsx.js';
import { cleanForPrompt, identityName, readCurated, recentNotes } from './memory.js';
import { renderTemplate } from './render.js';
import { BASE_TEMPLATE } from './templates.js';
import type { AdapterSpec } from './adapters/types.js';
import { wrapBlock } from './block.js';

/** The command agents should run. `friday` if it's on PATH, otherwise this exact install. */
export function resolveCommand(ctx: Ctx, cfg: Config): string {
  if (cfg.command) return cfg.command;
  if (findBin('friday', ctx)) return 'friday';
  const self = fileURLToPath(new URL('./cli.js', import.meta.url));
  return `node "${self}"`;
}

export function homeLabel(ctx: Ctx): string {
  const rel = path.relative(ctx.home, ctx.fridayHome);
  return rel && !rel.startsWith('..') ? `~/${rel.split(path.sep).join('/')}` : ctx.fridayHome;
}

/** Render the instructions one tool receives: base template + memory + that tool's overlay. */
export function renderInstructions(ctx: Ctx, cfg: Config, adapter: AdapterSpec): string {
  const tpl = readText(path.join(ctx.fridayHome, 'instructions', 'base.md')) ?? BASE_TEMPLATE;
  const overlayFile = cleanForPrompt(readText(path.join(ctx.fridayHome, 'instructions', 'harness', `${adapter.id}.md`)) ?? '');
  const overlay = [adapter.overlay?.trim(), overlayFile].filter(Boolean).join('\n\n');
  const data = {
    name: identityName(ctx),
    harness: { id: adapter.id, name: adapter.name },
    caps: adapter.capabilities,
    cmd: resolveCommand(ctx, cfg),
    home: homeLabel(ctx),
    identity: readCurated(ctx, 'identity').replace(/^\s*-?\s*Name:.*$/im, '').trim(),
    soul: readCurated(ctx, 'soul'),
    user: readCurated(ctx, 'user'),
    rules: readCurated(ctx, 'rules'),
    memory: readCurated(ctx, 'memory'),
    recent: recentNotes(ctx, cfg),
    overlay,
  };
  // Render overlay first so it can use the same variables.
  data.overlay = overlay ? renderTemplate(overlay, data).trim() : '';
  return renderTemplate(tpl, data);
}

/** Where this tool's instructions go (honours preferExisting, e.g. Codex's AGENTS.override.md). */
export function instructionTarget(ctx: Ctx, adapter: AdapterSpec): string {
  for (const p of adapter.instructions.preferExisting ?? []) {
    const full = resolvePath(p, ctx);
    if (exists(full) && (readText(full) ?? '').trim() !== '') return full;
  }
  return resolvePath(adapter.instructions.path, ctx);
}

/** Full content for a file-mode target. */
export function fileModeContent(adapter: AdapterSpec, body: string): string {
  return `${adapter.instructions.frontmatter ?? ''}${wrapBlock(body)}`;
}

export function renderSkill(ctx: Ctx, cfg: Config, raw: string): string {
  return raw.replace(/\{\{cmd\}\}/g, resolveCommand(ctx, cfg));
}
