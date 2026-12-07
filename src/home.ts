import path from 'node:path';
import type { Ctx } from './context.js';
import { DEFAULT_CONFIG, configPath, saveConfig } from './config.js';
import { ensureDir, exists, writeText } from './fsx.js';
import { gitCommit, gitInit } from './git.js';
import { BASE_TEMPLATE, HOME_FILES, SKILLS } from './templates.js';

export interface InitResult {
  created: string[];
  git: boolean;
}

/** Create ~/.friday. Safe to re-run: only missing files are created, nothing is overwritten. */
export function initHome(ctx: Ctx, opts: { name?: string } = {}): InitResult {
  const created: string[] = [];
  const put = (rel: string, content: string) => {
    const full = path.join(ctx.fridayHome, rel);
    if (exists(full)) return;
    writeText(ctx, full, content);
    created.push(rel);
  };

  for (const [rel, content] of Object.entries(HOME_FILES)) {
    put(rel, rel === 'IDENTITY.md' && opts.name ? content.replace('Name: Friday', `Name: ${opts.name}`) : content);
  }
  put('instructions/base.md', BASE_TEMPLATE);
  for (const [name, body] of Object.entries(SKILLS)) put(`skills/${name}/SKILL.md`, body);
  for (const dir of ['journal', 'backups']) ensureDir(ctx, path.join(ctx.fridayHome, dir));
  if (!exists(configPath(ctx))) {
    saveConfig(ctx, DEFAULT_CONFIG);
    created.push('friday.json');
  }

  const git = DEFAULT_CONFIG.git && gitInit(ctx);
  if (created.length) gitCommit(ctx, created.length > 3 ? 'friday: init' : `friday: add ${created.join(', ')}`);
  return { created, git };
}
