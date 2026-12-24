/**
 * Where things live in ~/.friday, and the move from the layout before 2026-12-16.
 *
 *   SOUL.md USER.md RULES.md MEMORY.md   global memory, in every harness's instructions
 *   friday.json .env                     settings and secrets
 *   memory/
 *     projects/<repo>.md                 one repo: where work stands, preferences, learned and counted facts
 *     topics/<name>.md                   a subject or concept: notes, preferences, learned facts; picked up
 *                                        when a prompt or repo matches it
 *     journal/<day>.md                   dated notes from every harness
 *     activity/<day>.md                  what happened in trackers and code hosts
 *     sessions/<harness>/<month>/…          every conversation, word for word; saved ones in sessions/saved/
 *     imports/<harness>/                    what each harness knew before Friday
 *   inbox/                               what waits on the user or the next session (prep/ holds plans)
 *   skills/ tools/ agents/ hooks/ programs/   what the user or their agents built
 *   instructions/ harnesses/             only when the user customises them
 *
 * Old homes are moved on the next run (`migrateLayout`), once, without losing a line.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import { readText, writeText } from '../lib/fsx.js';

export const memoryDir = (ctx: Ctx) => path.join(ctx.fridayHome, 'memory');
export const journalDir = (ctx: Ctx) => path.join(memoryDir(ctx), 'journal');
export const activityDir = (ctx: Ctx) => path.join(memoryDir(ctx), 'activity');
export const sessionsDir = (ctx: Ctx) => path.join(memoryDir(ctx), 'sessions');
/** Conversations an agent wrote out (`save-conversation`), by day. */
export const savedDir = (ctx: Ctx) => path.join(sessionsDir(ctx), 'saved');
export const topicsDir = (ctx: Ctx) => path.join(memoryDir(ctx), 'topics');
export const projectsDir = (ctx: Ctx) => path.join(memoryDir(ctx), 'projects');
export const importsDir = (ctx: Ctx) => path.join(memoryDir(ctx), 'imports');
export const prepDir = (ctx: Ctx) => path.join(ctx.fridayHome, 'inbox', 'prep');

/** Bumped when the layout changes; recorded in .cache/layout. */
export const LAYOUT_VERSION = 2;

/** Old place → new place, relative to ~/.friday. */
const MOVES: Array<[string, string]> = [
  ['journal', 'memory/journal'],
  ['activity', 'memory/activity'],
  ['sessions', 'memory/sessions'],
  ['conversations', 'memory/sessions/saved'],
  ['topics', 'memory/topics'],
  ['facts', 'memory/projects'],
  ['imports', 'memory/imports'],
  ['prep', 'inbox/prep'],
];

/** Files `friday init` used to create that hold only guidance: removed when still as shipped. */
const STUBS: Record<string, RegExp> = {
  'HEARTBEAT.md': /^# Heartbeat\s*$/,
  'memory/topics/README.md': /^# Topics\s*$/,
  'programs/README.md': /^# Programs\s*$/,
  'agents/README.md': /^# Subagents\s*$/,
  'hooks/README.md': /^# Hooks\s*$/,
  'tools/README.md': /^# Tools\s*$/,
  'adapters/README.md': /^# Custom adapters\s*$/,
  'instructions/README.md': /^# Instructions\s*$/,
};

export interface Migration {
  moved: string[];
  removed: string[];
  merged: string[];
}

const stripComments = (s: string) => s.replace(/<!--[\s\S]*?-->/g, '').trim();

/** Move one file; when the target exists, a dated Markdown file is appended to it, anything else is kept beside it. */
function moveFile(ctx: Ctx, from: string, to: string): void {
  if (!fs.existsSync(to)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    return;
  }
  const a = readText(from) ?? '';
  const b = readText(to) ?? '';
  if (a === b) {
    fs.rmSync(from);
    return;
  }
  if (/^\d{4}-\d{2}-\d{2}\.md$/.test(path.basename(from))) {
    const lines = a.split('\n').filter((l) => l.startsWith('- '));
    writeText(ctx, to, `${b.replace(/\n*$/, '\n')}${lines.join('\n')}\n`);
    fs.rmSync(from);
    return;
  }
  const ext = path.extname(to);
  let alt = `${to.slice(0, to.length - ext.length)}.old${ext}`;
  for (let i = 2; fs.existsSync(alt); i++) alt = `${to.slice(0, to.length - ext.length)}.old-${i}${ext}`;
  fs.renameSync(from, alt);
}

function moveTree(ctx: Ctx, from: string, to: string): void {
  if (!fs.existsSync(to)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    return;
  }
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) moveTree(ctx, a, b);
    else moveFile(ctx, a, b);
  }
  fs.rmSync(from, { recursive: true, force: true });
}

/**
 * IDENTITY.md (name and vibe) becomes the top of SOUL.md: both say who the AI is, and both are the
 * user's to write. Its lines go in as they are, so nothing the user wrote is lost.
 */
function foldIdentity(ctx: Ctx): boolean {
  const idFile = path.join(ctx.fridayHome, 'IDENTITY.md');
  const id = readText(idFile);
  if (id === null) return false;
  const lines = stripComments(id)
    .split('\n')
    .filter((l) => l.trim() && !/^#\s/.test(l));
  const soulFile = path.join(ctx.fridayHome, 'SOUL.md');
  const soul = readText(soulFile) ?? '# Soul\n';
  if (lines.length && !lines.every((l) => soul.includes(l.trim()))) {
    const at = /^# .*\n/.exec(soul);
    const head = at ? soul.slice(0, at[0].length) : '# Soul\n';
    const rest = at ? soul.slice(at[0].length) : soul;
    writeText(ctx, soulFile, `${head}${lines.join('\n')}\n${rest.startsWith('\n') ? '' : '\n'}${rest}`);
  }
  fs.rmSync(idFile);
  return true;
}

function removeIfEmpty(dir: string): void {
  try {
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {
    /* gone or not a folder */
  }
}

/**
 * Bring a home from an older layout to this one. Cheap when there is nothing to do (a few stats),
 * so it runs before every command. Never deletes what the user wrote: only stubs still as shipped.
 */
export function migrateLayout(ctx: Ctx): Migration | undefined {
  if (ctx.dryRun) return undefined;
  const marker = path.join(ctx.fridayHome, '.cache', 'layout');
  if (readText(marker)?.trim() === String(LAYOUT_VERSION)) return undefined;
  if (!fs.existsSync(path.join(ctx.fridayHome, 'friday.json'))) return undefined;
  const r: Migration = { moved: [], removed: [], merged: [] };
  for (const [from, to] of MOVES) {
    const a = path.join(ctx.fridayHome, from);
    if (!fs.existsSync(a)) continue;
    moveTree(ctx, a, path.join(ctx.fridayHome, to));
    r.moved.push(`${from}/ → ${to}/`);
  }
  if (foldIdentity(ctx)) r.merged.push('IDENTITY.md → SOUL.md');
  for (const [rel, shipped] of Object.entries(STUBS)) {
    const file = path.join(ctx.fridayHome, rel);
    const body = readText(file);
    if (body === null || !shipped.test(stripComments(body))) continue;
    fs.rmSync(file);
    removeIfEmpty(path.dirname(file));
    r.removed.push(rel);
  }
  for (const d of ['programs', 'agents', 'hooks', 'tools', 'adapters', 'instructions/harness', 'instructions']) removeIfEmpty(path.join(ctx.fridayHome, d));
  if (readText(path.join(ctx.fridayHome, '.cache', '.gitignore')) === null) writeText(ctx, path.join(ctx.fridayHome, '.cache', '.gitignore'), '*\n');
  writeText(ctx, marker, `${LAYOUT_VERSION}\n`);
  return r.moved.length || r.removed.length || r.merged.length ? r : undefined;
}
