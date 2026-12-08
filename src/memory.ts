import path from 'node:path';
import { type Ctx, FridayError } from './context.js';
import type { Config } from './config.js';
import { appendText, listDir, readText, writeText } from './fsx.js';
import { detectSource, formatSource } from './source.js';

export const CURATED = {
  identity: 'IDENTITY.md',
  soul: 'SOUL.md',
  user: 'USER.md',
  rules: 'RULES.md',
  memory: 'MEMORY.md',
} as const;
export type CuratedKey = keyof typeof CURATED;

export function curatedPath(ctx: Ctx, key: CuratedKey): string {
  return path.join(ctx.fridayHome, CURATED[key]);
}

/** Strip guidance comments and the file's own H1 before content reaches a model. */
export function cleanForPrompt(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*# .*\r?\n/, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function readCurated(ctx: Ctx, key: CuratedKey): string {
  return cleanForPrompt(readText(curatedPath(ctx, key)) ?? '');
}

export function identityName(ctx: Ctx): string {
  const m = /^\s*-?\s*Name:\s*(.+)$/im.exec(readText(curatedPath(ctx, 'identity')) ?? '');
  return m?.[1]?.trim() || 'Friday';
}

// ---------- dates & journal ----------

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeKey = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function journalDir(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'journal');
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function guard(text: string): string {
  const line = oneLine(text);
  if (!line) throw new FridayError('Nothing to save: the text is empty.');
  return line;
}

function journalAppend(ctx: Ctx, entry: string): string {
  const now = ctx.now();
  const file = path.join(journalDir(ctx), `${dayKey(now)}.md`);
  const header = readText(file) === null ? `# ${dayKey(now)}\n\n` : '';
  appendText(ctx, file, `${header}- ${timeKey(now)} ${entry}\n`);
  return file;
}

export function remember(ctx: Ctx, text: string, opts: { from?: string; tags?: string[] } = {}): string {
  const line = guard(text);
  const tags = (opts.tags ?? []).map((t) => ` #${t.replace(/^#/, '')}`).join('');
  return journalAppend(ctx, `${formatSource(detectSource(ctx, opts.from))} ${line}${tags}`);
}

/** Newest journal entries within the window, returned oldest-first, capped by characters. */
export function recentNotes(ctx: Ctx, cfg: Config): string {
  const cutoff = new Date(ctx.now());
  cutoff.setDate(cutoff.getDate() - (cfg.recent.days - 1));
  const minKey = dayKey(cutoff);
  const files = listDir(journalDir(ctx))
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f) && f.slice(0, 10) >= minKey)
    .sort()
    .reverse();
  const picked: string[] = [];
  let used = 0;
  outer: for (const f of files) {
    const day = f.slice(0, 10);
    const lines = (readText(path.join(journalDir(ctx), f)) ?? '').split('\n').filter((l) => l.startsWith('- ') && !/^- \d\d:\d\d \[[^\]]*\] taught /.test(l)).reverse();
    for (const l of lines) {
      const entry = `- ${day} ${l.slice(2)}`;
      if (used + entry.length + 1 > cfg.recent.maxChars) break outer;
      picked.push(entry);
      used += entry.length + 1;
    }
  }
  return picked.reverse().join('\n');
}

// ---------- teach ----------

export type TeachTarget = 'user' | 'rules' | 'memory';

/** Route a teaching to the right file when the caller didn't say. */
export function routeTeaching(text: string): TeachTarget {
  const t = text.trim().toLowerCase();
  if (/^(i|i'm|i am|i've|i'd|my|me|we|our)\b/.test(t)) return 'user';
  if (/^(always|never|don't|do not|dont|avoid|prefer|use|stop|from now on|when|before|after|make sure|remember to|no )\b/.test(t)) return 'rules';
  if (/\b(always|never)\b/.test(t)) return 'rules';
  return 'memory';
}

export function normalizeTarget(as: string | undefined, text: string): TeachTarget {
  if (!as) return routeTeaching(text);
  const a = as.toLowerCase();
  if (a === 'user' || a === 'profile') return 'user';
  if (a === 'rule' || a === 'rules') return 'rules';
  if (a === 'memory' || a === 'fact') return 'memory';
  throw new FridayError(`--as must be one of: user, rule, memory (got "${as}")`);
}

export interface TeachResult {
  target: TeachTarget;
  file: string;
  status: 'added' | 'exists';
}

export function teach(ctx: Ctx, cfg: Config, text: string, opts: { as?: string; from?: string; force?: boolean } = {}): TeachResult {
  const line = guard(text);
  const target = normalizeTarget(opts.as, line);
  const file = curatedPath(ctx, target);
  const raw = readText(file) ?? `# ${target[0]!.toUpperCase()}${target.slice(1)}\n`;
  const clean = cleanForPrompt(raw);
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (clean.split('\n').some((l) => norm(l.replace(/^-\s*/, '')) === norm(line))) {
    return { target, file, status: 'exists' };
  }
  const cap = cfg.caps[target === 'rules' ? 'rules' : target];
  const projected = clean.length + line.length + 3;
  if (projected > cap && !opts.force) {
    throw new FridayError(
      `${CURATED[target]} would grow to ${projected}/${cap} chars. Tighten it first (edit the file, or \`friday forget\`), raise caps.${target} in friday.json, or pass --force.`,
    );
  }
  const sep = raw.endsWith('\n') ? '' : '\n';
  writeText(ctx, file, `${raw}${sep}- ${line}\n`);
  journalAppend(ctx, `${formatSource(detectSource(ctx, opts.from))} taught (${CURATED[target]}): ${line}`);
  return { target, file, status: 'added' };
}

export function skillsSourceDir(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'skills');
}

/** Skills Friday installs all start with `friday-`, so they're easy to spot (and clean up) among a tool's other skills. */
export const SKILL_PREFIX = 'friday-';

export function skillName(name: string): string {
  return name.startsWith(SKILL_PREFIX) ? name : `${SKILL_PREFIX}${name}`;
}

export function teachSkill(ctx: Ctx, rawName: string, description: string, body: string): { name: string; file: string } {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(rawName)) {
    throw new FridayError('Skill names must be lowercase letters, digits and single dashes, e.g. deploy-payments.');
  }
  const name = skillName(rawName);
  if (name.length > 64) throw new FridayError(`"${name}" is longer than 64 characters (the skill name limit).`);
  const desc = oneLine(description);
  if (!desc) throw new FridayError('A skill needs --description "<what it does and when to use it>".');
  if (desc.length > 1024) throw new FridayError('Skill descriptions are limited to 1024 characters.');
  if (!body.trim()) throw new FridayError('The skill body is empty. Pass the steps as text, or "-" to read them from stdin.');
  const file = path.join(skillsSourceDir(ctx), name, 'SKILL.md');
  const yamlDesc = JSON.stringify(desc);
  writeText(ctx, file, `---\nname: ${name}\ndescription: ${yamlDesc}\n---\n${body.trim()}\n`);
  journalAppend(ctx, `${formatSource(detectSource(ctx))} taught skill: ${name}: ${desc}`);
  return { name, file };
}

// ---------- conversations ----------

export function conversationsDir(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'conversations');
}

/**
 * Save a conversation the agent wrote out verbatim (user and assistant turns, no tool noise).
 * This is the capture path for tools whose transcripts Friday can't read locally (Devin keeps them
 * encrypted in its cloud). Saved under conversations/YYYY-MM-DD/, searchable by recall.
 */
export function saveConversation(ctx: Ctx, body: string, opts: { title?: string; from?: string; copiedFrom?: string[] } = {}): string {
  const text = body.replace(/\r\n/g, '\n').trim();
  if (!text) throw new FridayError('The conversation is empty. Pass it on stdin with "-", or with --file <path>.');
  const now = ctx.now();
  const src = detectSource(ctx, opts.from);
  const title = oneLine(opts.title ?? '') || `${src.tool} session`;
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'conversation';
  const dir = path.join(conversationsDir(ctx), dayKey(now));
  const base = path.join(dir, `${timeKey(now).replace(':', '')}-${src.tool}-${slug}`);
  let file = `${base}.md`;
  for (let i = 2; readText(file) !== null; i++) file = `${base}-${i}.md`;
  const copied = opts.copiedFrom?.length ? `- Copied from: ${opts.copiedFrom.join(', ')}\n` : '';
  const header = `# ${title}\n\n- Saved: ${dayKey(now)} ${timeKey(now)}\n- From: ${formatSource(src)}\n${copied}\n`;
  writeText(ctx, file, `${header}${text}\n`);
  journalAppend(ctx, `${formatSource(src)} saved conversation "${title}": ${path.relative(ctx.fridayHome, file).split(path.sep).join('/')}`);
  return file;
}

// ---------- recall & forget ----------

export interface Hit {
  file: string;
  line: number;
  text: string;
  score: number;
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'what', 'how', 'did', 'we', 'i', 'my', 'about', 'with', 'do']);

export function terms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}_.-]+/u).filter((t) => t.length > 1 && !STOP.has(t)))];
}

/** Everything searchable. SOUL.md is excluded from forget (hand-written) but included in recall. */
function searchableFiles(ctx: Ctx, includeSoul: boolean): string[] {
  const keys: CuratedKey[] = includeSoul ? ['identity', 'soul', 'user', 'rules', 'memory'] : ['user', 'rules', 'memory'];
  const files = keys.map((k) => curatedPath(ctx, k));
  const topics = path.join(ctx.fridayHome, 'topics');
  for (const f of listDir(topics)) if (f.endsWith('.md') && f !== 'README.md') files.push(path.join(topics, f));
  for (const f of listDir(journalDir(ctx)).reverse()) if (f.endsWith('.md')) files.push(path.join(journalDir(ctx), f));
  if (includeSoul) {
    // Saved conversations are recalled but never edited by forget (they're verbatim records).
    for (const day of listDir(conversationsDir(ctx)).reverse()) {
      for (const f of listDir(path.join(conversationsDir(ctx), day)).reverse()) if (f.endsWith('.md')) files.push(path.join(conversationsDir(ctx), day, f));
    }
  }
  return files;
}

function scan(ctx: Ctx, query: string, includeSoul: boolean, requireAll: boolean): Hit[] {
  const ts = terms(query);
  if (!ts.length) throw new FridayError('Give at least one keyword.');
  const hits: Hit[] = [];
  for (const file of searchableFiles(ctx, includeSoul)) {
    const raw = readText(file);
    if (!raw) continue;
    const noComments = raw.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
    noComments.split('\n').forEach((text, i) => {
      if (!text.trim() || /^\s*#/.test(text)) return;
      const lower = text.toLowerCase();
      const score = ts.filter((t) => lower.includes(t)).length;
      if (score === 0 || (requireAll && score < ts.length)) return;
      hits.push({ file, line: i + 1, text: raw.split('\n')[i]!.trim(), score });
    });
  }
  return hits;
}

export function recall(ctx: Ctx, query: string, limit = 20): Hit[] {
  // Stable sort keeps file order (curated first, then newest journal) within equal scores.
  return scan(ctx, query, true, false)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function forget(ctx: Ctx, query: string, yes: boolean): Hit[] {
  // Every term must match, so a vague query can't wipe unrelated lines.
  const hits = scan(ctx, query, false, true);
  if (!yes || !hits.length) return hits;
  const byFile = new Map<string, Set<number>>();
  for (const h of hits) {
    if (!byFile.has(h.file)) byFile.set(h.file, new Set());
    byFile.get(h.file)!.add(h.line);
  }
  for (const [file, lines] of byFile) {
    const kept = (readText(file) ?? '').split('\n').filter((_l, i) => !lines.has(i + 1));
    writeText(ctx, file, kept.join('\n'));
  }
  return hits;
}

// ---------- caps ----------

export function capStatus(ctx: Ctx, cfg: Config): Array<{ file: string; used: number; cap: number }> {
  return (Object.keys(CURATED) as CuratedKey[]).map((k) => ({ file: CURATED[k], used: readCurated(ctx, k).length, cap: cfg.caps[k] }));
}
