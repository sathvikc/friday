/**
 * Facts about a project, learned from its sessions, that reach a session's start only once they hold up.
 *
 * Two kinds, in `memory/projects/<project>.md`:
 * - Learned: what the background job distilled. A note starts pending; each later batch of sessions
 *   that shows it again confirms it; at `facts.confirmAfter` sessions it is used at session start.
 *   When a later batch shows it no longer holds, a fact is not simply removed, because it was learned
 *   for a reason (`learnFacts` has the order): fixed in place when the batch shows what holds now;
 *   otherwise dropped only if removing it affects nothing or little; otherwise kept, in doubt, and
 *   shown as such until a later session fixes, confirms or settles it. Dropped facts are kept,
 *   marked, so they aren't learned again from an old session.
 * - Counted: commands run in several sessions of the project, and commands that failed in several,
 *   found without a model by reading the sessions' tool calls (repeats.ts). Counting is the
 *   confirmation, so these are used as soon as they're found. Repeated queries to a system become
 *   tool ideas instead (`inbox/tools.md`).
 *
 * The journal keeps every distilled note as the record; `recall` still finds them all.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import { readText, writeText } from '../lib/fsx.js';
import { projectsDir, topicsDir } from '../home/layout.js';

export interface Fact {
  text: string;
  state: 'pending' | 'confirmed' | 'doubted' | 'dropped';
  /** Sessions (batches) that showed it. */
  seen: number;
  last: string;
  /** What it said before a later session fixed it. */
  was?: string;
  /** Since when it is in doubt. */
  doubted?: string;
  /** Why it was put in doubt or dropped, in the distilling model's words. */
  why?: string;
}

/**
 * A later session's word that a live fact no longer holds: its number, what holds now when the
 * session shows it, and what removing the fact would affect (`none`, `minor`, `major`) when it doesn't.
 */
export type Contradiction = number | { n: number; now?: string; impact?: 'none' | 'minor' | 'major'; why?: string };

export interface ProjectFacts {
  /** Where work in the project stands, rewritten by the background job (latest sessions win). */
  summary: string[];
  /** How the user wants work done here, in their words: taught (`teach --project`) or said in a session. */
  preferences: string[];
  learned: Fact[];
  counted: string[];
}

/**
 * A project file or a topic file: Friday's own sections (Summary, Preferences, Learned, Counted) and
 * everything else (a topic's front matter, title and notes) kept as written, in order.
 */
export interface FactDoc extends ProjectFacts {
  rest: string[];
}

const NONE = '_none';
export const slug = (project: string | undefined) => (project ? project.replace(/[^\w.-]+/g, '-').slice(0, 80) : NONE);
export const factsDir = projectsDir;
export const factsFile = (ctx: Ctx, project: string | undefined) => path.join(factsDir(ctx), `${slug(project)}.md`);

const LEARNED_RE = /^- \[( |x|\?|-)\] (.+) \((?:(\d+) sessions?, last|dropped) (\d{4}-\d{2}-\d{2})((?:, (?:was|doubted|why): .+?)*)\)$/;
const STATE: Record<string, Fact['state']> = { ' ': 'pending', x: 'confirmed', '?': 'doubted', '-': 'dropped' };
const MARK: Record<Fact['state'], string> = { pending: ' ', confirmed: 'x', doubted: '?', dropped: '-' };
const SECTIONS = ['summary', 'preferences', 'learned', 'counted'] as const;

function extras(tail: string): Pick<Fact, 'was' | 'doubted' | 'why'> {
  const out: Pick<Fact, 'was' | 'doubted' | 'why'> = {};
  for (const part of tail.split(/, (?=(?:was|doubted|why): )/)) {
    const m = /^(?:, )?(was|doubted|why): (.+)$/.exec(part);
    if (m) out[m[1] as 'was' | 'doubted' | 'why'] = m[2]!;
  }
  return out;
}
const squash = (s: string) => s.toLowerCase().replace(/[`"'.]/g, '').replace(/\s+/g, ' ').trim();

export function parseFactDoc(text: string): FactDoc {
  const doc: FactDoc = { rest: [], summary: [], preferences: [], learned: [], counted: [] };
  let section: (typeof SECTIONS)[number] | undefined;
  let front = false;
  text.split('\n').forEach((l, i) => {
    if (i === 0 && l === '---') front = true;
    else if (front) front = l !== '---';
    else if (l.startsWith('## ')) {
      const name = l.slice(3).trim().toLowerCase();
      section = SECTIONS.find((s) => name.startsWith(s));
      if (section) return;
    } else if (section) {
      if (!l.trim()) return;
      const m = section === 'learned' ? LEARNED_RE.exec(l) : null;
      if (section === 'summary') doc.summary.push(l.trim());
      else if (section === 'preferences' && l.startsWith('- ')) doc.preferences.push(l.slice(2).trim());
      else if (section === 'counted' && l.startsWith('- ')) doc.counted.push(l.slice(2));
      else if (m) doc.learned.push({ text: m[2]!, state: STATE[m[1]!]!, seen: Number(m[3] ?? 0), last: m[4]!, ...extras(m[5] ?? '') });
      // A line Friday doesn't recognise there (a note added under a section) is kept, above the sections.
      else doc.rest.push(l);
      return;
    }
    doc.rest.push(l);
  });
  while (doc.rest.length && !doc.rest[doc.rest.length - 1]!.trim()) doc.rest.pop();
  return doc;
}

export function readFactDoc(file: string): FactDoc {
  return parseFactDoc(readText(file) ?? '');
}

/** A project's memory; `rest` holds anything the user wrote there besides Friday's sections. */
export function readFacts(ctx: Ctx, project: string | undefined): FactDoc {
  return readFactDoc(factsFile(ctx, project));
}

function factLine(x: Fact): string {
  const more = [x.was && `was: ${x.was}`, x.state === 'doubted' && x.doubted && `doubted: ${x.doubted}`, (x.state === 'doubted' || x.state === 'dropped') && x.why && `why: ${x.why}`].filter(Boolean).map((e) => `, ${e}`).join('');
  const tail = x.state === 'dropped' ? `(dropped ${x.last}${more})` : `(${x.seen} session${x.seen === 1 ? '' : 's'}, last ${x.last}${more})`;
  return `- [${MARK[x.state]}] ${x.text} ${tail}`;
}

/** A doc's text: `rest` as written, then Friday's sections; `always` names the sections written even when empty. */
export function formatFactDoc(doc: FactDoc, always: Array<(typeof SECTIONS)[number]> = []): string {
  const lines = [...doc.rest];
  const sec = (key: (typeof SECTIONS)[number], title: string, items: string[]) => {
    if (!items.length && !always.includes(key)) return;
    lines.push('', `## ${title}`, ...items);
  };
  sec('summary', 'Summary', doc.summary);
  sec('preferences', 'Preferences', doc.preferences.map((p) => `- ${p}`));
  sec('learned', 'Learned', doc.learned.map(factLine));
  sec('counted', 'Counted', doc.counted.map((c) => `- ${c}`));
  return `${lines.join('\n').replace(/^\n+/, '')}\n`;
}

function projectHead(project: string | undefined, confirmAfter: number): string[] {
  return [
    `# Project: ${project ?? '(no project)'}`,
    '',
    `What Friday knows about this project, shown at the start of every session in it. Summary: where work stands, rewritten by the background job. Preferences: how you want work done here, in your words. Learned: what sessions showed, used once ${confirmAfter} sessions show it ([x]); when a later session shows it no longer holds, it is fixed in place (was: …) if that session shows what holds now, dropped ([-]) if removing it affects little, and otherwise kept in doubt ([?]) until a session settles it. Counted: commands run in several sessions. Edit or delete lines freely.`,
  ];
}

const GENERATED = /^(# (Facts|Project): |Learned from your sessions\. |What Friday knows about this (repo|project), )/;

export function writeFacts(ctx: Ctx, project: string | undefined, f: ProjectFacts & { rest?: string[] }, confirmAfter: number): void {
  // The title and the explanation are Friday's and rewritten; anything else the user wrote stays.
  const own = (f.rest ?? []).filter((l) => !GENERATED.test(l)).join('\n').trim();
  const rest = [...projectHead(project, confirmAfter), ...(own ? ['', own] : [])];
  writeText(ctx, factsFile(ctx, project), formatFactDoc({ ...f, rest }, ['learned', 'counted']));
}

/** Pending, confirmed and doubted learned facts, numbered from 1, as the distill prompt shows them. */
export function liveFacts(ctx: Ctx, project: string | undefined): Fact[] {
  return readFacts(ctx, project).learned.filter((x) => x.state !== 'dropped');
}

/**
 * Where else in ~/.friday a fact is relied on: a skill, tool, program, rule or memory file that names
 * the same command, path or term. Matching is by its distinctive tokens (backticked spans, paths,
 * commands with flags), so plain prose in a fact never matches by accident.
 */
export function factReferences(ctx: Ctx, text: string): string[] {
  const tokens = new Set<string>();
  for (const m of text.matchAll(/`([^`]{3,})`/g)) tokens.add(m[1]!.trim());
  for (const m of text.matchAll(/(?:^|\s)((?:~|\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)+|--?[a-z][\w-]{2,}|[\w-]+\.(?:json|ya?ml|toml|md|sh|ts|js|py|env))(?=[\s,.;:)]|$)/g)) tokens.add(m[1]!);
  if (!tokens.size) return [];
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory() && depth > 0) walk(full, depth - 1);
      else if (e.isFile() && e.name.endsWith('.md')) files.push(full);
    }
  };
  for (const d of ['skills', 'tools', 'programs', 'agents', 'hooks']) walk(path.join(ctx.fridayHome, d), 2);
  walk(topicsDir(ctx), 1);
  for (const f of ['RULES.md', 'MEMORY.md', 'USER.md']) files.push(path.join(ctx.fridayHome, f));
  const hits: string[] = [];
  for (const f of files) {
    const body = readText(f);
    if (body && [...tokens].some((t) => body.includes(t))) hits.push(path.relative(ctx.fridayHome, f).split(path.sep).join('/'));
  }
  return hits;
}

/**
 * Apply one batch: new notes become pending facts (or confirm one with the same text); `confirms`
 * and `contradicts` are 1-based numbers into `liveFacts` as the prompt showed them.
 *
 * A fact was learned for a reason, so a contradiction doesn't simply remove it:
 * 1. Fix: when the batch shows what holds now, the fact is changed in place and keeps its standing
 *    (a confirmed fact stays in use, with what it said before), because the reason it was learned
 *    still holds; only the detail moved.
 * 2. Assess: otherwise, what would removing it affect? A pending fact never reached a session, so
 *    nothing. For a confirmed one, the model's `impact` and whether a skill, tool, program, rule or
 *    memory file in ~/.friday relies on it (`factReferences`).
 * 3. Drop when that is none or minor and nothing in ~/.friday relies on it.
 * 4. Otherwise keep it in doubt: still shown at session start, marked, so the agent checks it before
 *    relying on it, until a later session fixes it, confirms it (back in use), or contradicts it with
 *    little impact (dropped). Something in ~/.friday that relies on it keeps it in doubt for the user.
 */
export interface Batch {
  notes: string[];
  confirms: number[];
  contradicts: Contradiction[];
  day: string;
}
export interface Learned {
  added: number;
  confirmed: number;
  fixed: number;
  doubted: number;
  dropped: number;
}

export function learnFacts(ctx: Ctx, confirmAfter: number, project: string | undefined, batch: Batch): Learned {
  const f = readFacts(ctx, project);
  const { n, touched } = learnInto(ctx, confirmAfter, f, batch);
  if (touched) writeFacts(ctx, project, f, confirmAfter);
  return n;
}

/** The same steps on any doc's Learned list (a project's or a topic's); true when it changed. */
export function learnInto(ctx: Ctx, confirmAfter: number, f: { learned: Fact[] }, batch: Batch): { n: Learned; touched: boolean } {
  const live = f.learned.filter((x) => x.state !== 'dropped');
  const touched = new Set<Fact>();
  const n = { added: 0, confirmed: 0, fixed: 0, doubted: 0, dropped: 0 };
  const standing = (x: Fact): Fact['state'] => (x.seen >= confirmAfter ? 'confirmed' : 'pending');
  const bump = (x: Fact) => {
    if (touched.has(x) || x.state === 'dropped') return;
    touched.add(x);
    x.seen++;
    if (batch.day > x.last) x.last = batch.day;
    // A session from before the doubt can't settle it: only a later one shows it holds after all.
    if (x.state === 'doubted' && batch.day >= (x.doubted ?? x.last)) {
      x.state = standing(x);
      delete x.doubted;
      delete x.why;
      if (x.state === 'confirmed') n.confirmed++;
    } else if (x.state === 'pending' && x.seen >= confirmAfter) {
      x.state = 'confirmed';
      n.confirmed++;
    }
  };
  for (const c of batch.contradicts) {
    const { n: i, now, impact, why } = typeof c === 'number' ? { n: c, now: undefined, impact: undefined, why: undefined } : c;
    const x = live[i - 1];
    // An older session read late (a wider backfill) doesn't overrule what a newer one showed.
    if (!x || touched.has(x) || batch.day < x.last) continue;
    touched.add(x);
    x.last = batch.day;
    const fix = now?.replace(/\s+/g, ' ').trim();
    if (fix && squash(fix) !== squash(x.text)) {
      const other = f.learned.find((y) => y !== x && y.state !== 'dropped' && squash(y.text) === squash(fix));
      if (other) {
        // Already learned as its own fact: that one carries on, this one goes.
        x.state = 'dropped';
        x.why = `same as "${other.text}"`;
        delete x.doubted;
        n.dropped++;
        touched.delete(other);
        bump(other);
        continue;
      }
      x.was = x.text;
      x.text = fix;
      if (x.state === 'doubted') x.state = standing(x);
      delete x.doubted;
      delete x.why;
      n.fixed++;
      continue;
    }
    const reason = why?.replace(/\s+/g, ' ').trim().slice(0, 200) || undefined;
    const refs = factReferences(ctx, x.text);
    const little = x.state === 'pending' || impact === 'none' || impact === 'minor';
    if (little && !refs.length) {
      x.state = 'dropped';
      x.why = reason;
      delete x.doubted;
      n.dropped++;
    } else {
      x.state = 'doubted';
      x.doubted = x.doubted ?? batch.day;
      x.why = [reason, refs.length ? `${refs.join(', ')} rel${refs.length === 1 ? 'ies' : 'y'} on it` : ''].filter(Boolean).join('; ') || undefined;
      n.doubted++;
    }
  }
  for (const i of batch.confirms) {
    const x = live[i - 1];
    if (x) bump(x);
  }
  for (const text of batch.notes) {
    const clean = text.replace(/\s+/g, ' ').trim();
    const same = f.learned.find((x) => squash(x.text) === squash(clean));
    if (same) {
      bump(same); // a dropped fact seen again stays dropped: the old session can't outvote the newer one
      continue;
    }
    const x: Fact = { text: clean, state: confirmAfter <= 1 ? 'confirmed' : 'pending', seen: 1, last: batch.day };
    f.learned.push(x);
    touched.add(x);
    n.added++;
  }
  return { n, touched: touched.size > 0 };
}

/** What a session in `project` starts with: confirmed learned facts, counted ones, then facts in doubt, marked. */
/**
 * Move a project's facts from the name Friday used before (the checkout's folder) to its key (the
 * repo's remote), once, so nothing learned is lost. Kept as is when the key already has its own file:
 * the old name may be another repo's that happened to share the folder name.
 */
/** Bumped when the way a session's project is worked out changes, so caches recompute it. */
export const PROJECT_KEYS = 2;

export function adoptLegacyFacts(ctx: Ctx, project: string | undefined, legacy: string | undefined): boolean {
  if (!project || !legacy || slug(project) === slug(legacy) || ctx.dryRun) return false;
  const from = factsFile(ctx, legacy);
  const to = factsFile(ctx, project);
  if (!fs.existsSync(from) || fs.existsSync(to)) return false;
  fs.renameSync(from, to);
  return true;
}

export function factsForSession(ctx: Ctx, project: string, confirmAfter = 3): string[] {
  const f = readFacts(ctx, project);
  return [
    ...f.learned.filter((x) => x.state === 'confirmed').map((x) => `- ${x.text}${x.was ? ` (changed ${x.last}; was: ${x.was})` : ''}`),
    ...f.counted.map((c) => `- ${c}`),
    ...f.learned.filter((x) => x.state === 'doubted' && x.seen >= confirmAfter).map((x) => `- In doubt since ${x.doubted ?? x.last}${x.why ? ` (${x.why})` : ''}, check before relying on it: ${x.text}`),
  ];
}

export function listFacts(ctx: Ctx): Array<{ project: string; facts: ProjectFacts }> {
  const dir = factsDir(ctx);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const project = f.slice(0, -3);
      return { project: project === NONE ? '(no project)' : project, facts: readFacts(ctx, project === NONE ? undefined : project) };
    });
}
