import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, FridayError, pretty } from '../lib/context.js';
import { DEFAULT_CONFIG, configPath, saveConfig } from './config.js';
import { exists, listDir, writeText } from '../lib/fsx.js';
import { CURATED } from '../memory/memory.js';
import { list } from '../ui/ui.js';
import { gitCommit, gitInit } from '../lib/git.js';
import { ensureEnvFile } from '../lib/envfile.js';
import { HOME_FILES, SKILLS } from '../install/templates.js';
import { LAYOUT_VERSION } from './layout.js';
import { settlePurpose } from '../memory/soul.js';
import { recordSkills } from './upgrade.js';

/**
 * Making `~/.friday`: its folders and starter files, closed to other users, and never in a folder somebody else
 * made.
 */

export interface InitResult {
  created: string[];
  git: boolean;
}

/**
 * Keep ~/.friday readable by its owner only: it holds verbatim conversations. macOS and Linux get
 * 0700 on the folder (files inside inherit nothing, but a closed folder can't be traversed). On
 * Windows the user profile is already private to the user, so nothing is changed there.
 */
export function protectHome(ctx: Ctx): void {
  if (ctx.dryRun || ctx.platform === 'win32') return;
  try {
    if ((fs.statSync(ctx.fridayHome).mode & 0o777) !== 0o700) fs.chmodSync(ctx.fridayHome, 0o700);
  } catch {
    /* not created yet, or not ours to change */
  }
}

/** What Friday makes or keeps in its folder. One of these in it means it is Friday's, or being set up by hand for it. */
const ours = () => new Set(['friday.json', ...Object.values(CURATED), 'memory', 'inbox', 'programs', 'harnesses', 'adapters', 'instructions', '.env']);

/** What is in ~/.friday when it is there, not empty, and not Friday's: another program uses the same folder. */
function foreignHome(ctx: Ctx): string | undefined {
  const names = listDir(ctx.fridayHome).filter((n) => !['.DS_Store', '.git', '.cache'].includes(n));
  if (!names.length || names.some((n) => ours().has(n))) return undefined;
  return `${list(names.slice(0, 3))}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;
}

/** Create ~/.friday. Safe to re-run: only missing files are created, nothing is overwritten. */
export function initHome(ctx: Ctx, opts: { name?: string } = {}): InitResult {
  const theirs = foreignHome(ctx);
  if (theirs) {
    throw new FridayError(
      `${pretty(ctx.fridayHome, ctx)} is already there, and I didn't make it: it has ${theirs}. I wrote nothing.\n` +
        `It may belong to another program called Friday. To keep my memory somewhere else, set FRIDAY_HOME in your shell, like \`export FRIDAY_HOME=~/.friday-memory\`, and install again. If the folder isn't needed, move it away first.`,
    );
  }
  const created: string[] = [];
  const put = (rel: string, content: string) => {
    const full = path.join(ctx.fridayHome, rel);
    if (exists(full)) return;
    writeText(ctx, full, content);
    created.push(rel);
  };

  const newSoul = !exists(path.join(ctx.fridayHome, 'SOUL.md'));
  for (const [rel, content] of Object.entries(HOME_FILES)) {
    put(rel, rel === 'SOUL.md' && opts.name ? content.replace('Name: Friday', `Name: ${opts.name}`) : content);
  }
  for (const [name, body] of Object.entries(SKILLS)) put(`skills/${name}/SKILL.md`, body);
  // A new home is already in the current layout: nothing for migrateLayout to move.
  if (!ctx.dryRun) writeText(ctx, path.join(ctx.fridayHome, '.cache', 'layout'), `${LAYOUT_VERSION}\n`);
  if (!exists(path.join(ctx.fridayHome, '.cache', '.gitignore'))) writeText(ctx, path.join(ctx.fridayHome, '.cache', '.gitignore'), '*\n');
  // A new soul has the lines about what it's here for: taken out later, they stay out.
  if (newSoul && !ctx.dryRun) settlePurpose(ctx);
  protectHome(ctx);
  if (ensureEnvFile(ctx)) created.push('.env');
  if (!exists(configPath(ctx))) {
    saveConfig(ctx, DEFAULT_CONFIG);
    created.push('friday.json');
    if (!ctx.dryRun) recordSkills(ctx);
  }

  const git = DEFAULT_CONFIG.git && gitInit(ctx);
  if (created.length) gitCommit(ctx, created.length > 3 ? 'friday: init' : `friday: add ${created.join(', ')}`);
  return { created, git };
}
