import path from 'node:path';
import { scrub } from './scrub.js';
import { type Ctx, FridayError } from './context.js';
import { type Config, tryConfig } from './config.js';
import { appendText, listDir, readText, writeText } from './fsx.js';
import { detectSource, formatSource } from './source.js';
import { queryTerms, rank, recencyWeight, type Scored } from './search.js';
import { noteUse } from './usage.js';
import { fitLearned, joinLearned, splitLearned } from './learned.js';
import { activityDir, importsDir, journalDir, projectsDir, savedDir, topicsDir } from './layout.js';

export { journalDir };

export const CURATED = {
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
    .replace(/^## Learned from your chats\s*$/m, 'Learned from earlier chats. Where one of these and a line above it disagree, the line above wins:')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function readCurated(ctx: Ctx, key: CuratedKey): string {
  return cleanForPrompt(readText(curatedPath(ctx, key)) ?? '');
}

export function identityName(ctx: Ctx): string {
  const m = /^\s*-?\s*Name:\s*(.+)$/im.exec(readText(curatedPath(ctx, 'soul')) ?? '');
  return m?.[1]?.trim() || 'Friday';
}

// ---------- dates & journal ----------

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const timeKey = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function guard(text: string): string {
  const line = oneLine(text);
  if (!line) throw new FridayError('Nothing to save: the text is empty.');
  return line;
}

export function journalAppend(ctx: Ctx, entry: string): string {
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
    // Always-loaded text is what an agent wrote on purpose. Notes the background job distilled from
    // transcripts (#distilled) stay out: they come from text anyone could have put in a chat, so they
    // reach a session only through recall or the per-project start hook, both framed as records.
    const lines = (readText(path.join(journalDir(ctx), f)) ?? '')
      .split('\n')
      .filter((l) => l.startsWith('- ') && !/^- \d\d:\d\d \[[^\]]*\] (taught|session|imported) /.test(l) && !/\s#distilled\b/.test(l))
      .reverse();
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
  // "I prefer…", "I don't like…" are how-to-work rules even though they start with "I".
  if (/^i(?:'d| would)? (?:prefer|want|like|love|hate|rather|never|always)\b|^i (?:don't|do not|dont) (?:like|want)\b/.test(t)) return 'rules';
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

/** The same line but for case and punctuation, in any script. */
export function sameWords(a: string, b: string): boolean {
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
  return words(a) === words(b);
}

export function teach(ctx: Ctx, cfg: Config, text: string, opts: { as?: string; from?: string; force?: boolean } = {}): TeachResult {
  const line = guard(text);
  const target = normalizeTarget(opts.as, line);
  const file = curatedPath(ctx, target);
  const raw = readText(file) ?? `# ${target[0]!.toUpperCase()}${target.slice(1)}\n`;
  // The user's own words go in their part of the file, above what Friday learned, and take over a learned line that says the same.
  const { own, learned } = splitLearned(raw);
  if (cleanForPrompt(own).split('\n').some((l) => sameWords(l, line))) {
    return { target, file, status: 'exists' };
  }
  const cap = cfg.caps[target];
  const projected = cleanForPrompt(own).length + line.length + 3;
  if (projected > cap && !opts.force) {
    throw new FridayError(
      `${CURATED[target]} would grow to ${projected}/${cap} chars. Tighten it first (edit the file, or \`friday forget\`), raise the cap with \`friday config caps.${target} <n>\`, or pass --force.`,
    );
  }
  const mine = `${own.trimEnd()}\n- ${line}\n`;
  writeText(ctx, file, joinLearned(mine, fitLearned(mine, learned.filter((l) => !sameWords(l, line)), cap)));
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
    throw new FridayError('Skill names must be lowercase letters, digits and single dashes, like weekly-report.');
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

export function slugify(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50).replace(/-$/, '') || 'conversation';
}

/** Saved conversations, by day: memory/sessions/saved/<day>/. */
export function conversationsDir(ctx: Ctx): string {
  return savedDir(ctx);
}

/**
 * Save a conversation the agent wrote out verbatim (user and assistant turns, no tool noise).
 * This is the capture path for sessions whose transcripts Friday can't read locally (Devin Desktop
 * keeps them encrypted, cloud sessions aren't on the machine). Saved under memory/sessions/saved/YYYY-MM-DD/,
 * in git (secrets scrubbed when `scrub` is on), searchable by recall.
 */
export function saveConversation(ctx: Ctx, body: string, opts: { title?: string; from?: string; copiedFrom?: string[] } = {}): string {
  const raw = body.replace(/\r\n/g, '\n').trim();
  const text = tryConfig(ctx)?.scrub ? scrub(raw) : raw;
  if (!text) throw new FridayError('The conversation is empty. Pass it on stdin with "-", or with --file <path>.');
  const now = ctx.now();
  const src = detectSource(ctx, opts.from);
  const title = oneLine(opts.title ?? '') || `${src.tool} session`;
  const slug = slugify(title);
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
  /** Distinct query terms this line matched, out of `total`. */
  matched: number;
  total: number;
}

/** Distinct search terms in a query (stemmed, stop words removed). */
export function terms(query: string): string[] {
  return queryTerms(query);
}

/** Everything searchable. SOUL.md is excluded from forget (hand-written) but included in recall. */
function searchableFiles(ctx: Ctx, includeSoul: boolean): string[] {
  const keys: CuratedKey[] = includeSoul ? ['soul', 'user', 'rules', 'memory'] : ['user', 'rules', 'memory'];
  const files = keys.map((k) => curatedPath(ctx, k));
  const topics = topicsDir(ctx);
  for (const f of listDir(topics)) if (f.endsWith('.md') && f !== 'README.md') files.push(path.join(topics, f));
  // Project files: preferences taught for one project and what its sessions showed, so recall finds them and forget reaches them.
  const projects = projectsDir(ctx);
  for (const f of listDir(projects)) if (f.endsWith('.md') && f !== 'README.md') files.push(path.join(projects, f));
  for (const f of listDir(journalDir(ctx)).reverse()) if (f.endsWith('.md')) files.push(path.join(journalDir(ctx), f));
  // The activity log: what the user's own tools reported, dated, written without a model.
  const activity = activityDir(ctx);
  for (const f of listDir(activity).reverse()) if (/^\d{4}-\d{2}-\d{2}\.md$/.test(f)) files.push(path.join(activity, f));
  if (includeSoul) {
    // Topics the curator archived for disuse: still found, ranked lower; a hit counts as use.
    const archived = path.join(ctx.fridayHome, 'archived', 'topics');
    for (const f of listDir(archived)) if (f.endsWith('.md')) files.push(path.join(archived, f));
    // Imported copies of what the tools knew: recalled, never edited by forget (re-import refreshes them).
    const imports = importsDir(ctx);
    for (const tool of listDir(imports)) for (const f of listDir(path.join(imports, tool))) if (f.endsWith('.md')) files.push(path.join(imports, tool, f));
    // Saved conversations are recalled but never edited by forget (they're verbatim records).
    for (const day of listDir(conversationsDir(ctx)).reverse()) {
      for (const f of listDir(path.join(conversationsDir(ctx), day)).reverse()) if (f.endsWith('.md')) files.push(path.join(conversationsDir(ctx), day, f));
    }
  }
  return files;
}

interface LineDoc {
  file: string;
  line: number;
  text: string;
  weight: number;
}

/** Curated files are the distilled truth and rank a little higher; dated files fade with age. */
function fileWeight(ctx: Ctx, file: string): number {
  if (path.basename(path.dirname(path.dirname(file))) === 'archived') return 0.6;
  // journal/2026-12-08.md and sessions/saved/2026-12-08/<name>.md
  const date = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(path.basename(file)) ?? /^(\d{4}-\d{2}-\d{2})$/.exec(path.basename(path.dirname(file)));
  if (!date) return 1.2;
  const age = (ctx.now().getTime() - new Date(`${date[1]}T12:00:00`).getTime()) / 86_400_000;
  return recencyWeight(age);
}

function lineDocs(ctx: Ctx, includeSoul: boolean): LineDoc[] {
  const docs: LineDoc[] = [];
  for (const file of searchableFiles(ctx, includeSoul)) {
    const raw = readText(file);
    if (!raw) continue;
    const weight = fileWeight(ctx, file);
    const lines = raw.split('\n');
    const noComments = raw.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' ')).split('\n');
    noComments.forEach((text, i) => {
      if (!text.trim() || /^\s*#/.test(text)) return;
      docs.push({ file, line: i + 1, text: lines[i]!.trim(), weight });
    });
  }
  return docs;
}

function toHit(s: Scored<LineDoc>): Hit {
  return { file: s.doc.file, line: s.doc.line, text: s.doc.text, score: s.score, matched: s.matched, total: s.total };
}

/** BM25-ranked search over every line Friday keeps (see search.ts). */
export function recall(ctx: Ctx, query: string, limit = 20): Hit[] {
  if (!terms(query).length) throw new FridayError('Give at least one keyword.');
  const hits = rank(lineDocs(ctx, true), query, { limit }).map(toHit);
  // A topic that answers a recall is in use, so the curator leaves it alone (see curator.ts).
  const topics = new Set(hits.filter((h) => path.basename(path.dirname(h.file)) === 'topics').map((h) => path.basename(h.file, '.md')));
  noteUse(ctx, [...topics].map((name) => ({ kind: 'topic' as const, name })));
  return hits;
}

export function forget(ctx: Ctx, query: string, yes: boolean): Hit[] {
  // Every term must match, so a vague query can't wipe unrelated lines.
  if (!terms(query).length) throw new FridayError('Give at least one keyword.');
  const hits = rank(lineDocs(ctx, false), query, { exact: true })
    .filter((h) => h.matched === h.total)
    .map(toHit);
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
