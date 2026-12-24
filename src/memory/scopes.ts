/**
 * Memory by scope. Each is a file, applied only where it fits:
 *
 *   global    SOUL.md USER.md RULES.md MEMORY.md   in every harness's instructions, every session
 *   project   memory/projects/<name>.md            at the start of every session in that project
 *   topic     memory/topics/<name>.md              when a prompt mentions it, or at the start of a
 *                                                  session in a project the topic names
 *
 * A topic is any subject or concept that cuts across projects (a system, a client, a way of working):
 *
 *   ---
 *   description: The monthly newsletter: tone, length, who signs off
 *   when: newsletter, monthly mail            # words in a prompt that bring it in
 *   projects: acme/website                    # optional: projects whose sessions start with it
 *   ---
 *   # Newsletter
 *   Notes in any shape.
 *   ## Preferences                            # how the user wants this done, in their words
 *   ## Learned                                # what sessions showed, confirmed like a project's facts
 *
 * Preferences come from the user (`teach --project`, `teach --topic`, or their own words in a session,
 * which the background job checks). Learned facts and the project's summary come from the job.
 */
import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, FridayError } from '../lib/context.js';
import { readText, writeText } from '../lib/fsx.js';
import { parseFrontMatter } from '../lib/frontmatter.js';
import { type Batch, type FactDoc, factsFile, formatFactDoc, learnInto, type Learned, parseFactDoc, readFacts, writeFacts } from './facts.js';
import { topicsDir } from '../home/layout.js';
import { noteUse } from '../background/usage.js';

export const TOPIC_NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;

export interface Topic {
  name: string;
  file: string;
  description: string;
  /** Words or phrases that bring the topic into a session when a prompt has one. */
  when: string[];
  /** Projects whose sessions start with it. */
  projects: string[];
  /** The notes: everything but front matter and Friday's sections. */
  notes: string;
  doc: FactDoc;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);

export const topicFile = (ctx: Ctx, name: string) => path.join(topicsDir(ctx), `${name}.md`);

export function topicName(raw: string): string {
  const name = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  if (!TOPIC_NAME.test(name)) throw new FridayError(`Not a topic name: "${raw}". Use a few words, like email or month-end.`);
  return name;
}

export function readTopic(ctx: Ctx, name: string): Topic | undefined {
  const file = topicFile(ctx, name);
  const raw = readText(file);
  if (raw === null) return undefined;
  const { opts } = parseFrontMatter(raw);
  const doc = parseFactDoc(raw);
  const notes = parseFrontMatter(doc.rest.join('\n')).body;
  const title = name.replace(/-/g, ' ');
  return {
    name,
    file,
    description: opts.description ?? '',
    when: list(opts.when).length ? list(opts.when) : [title],
    projects: list(opts.projects),
    notes,
    doc,
  };
}

export function listTopics(ctx: Ctx): Topic[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(topicsDir(ctx)).filter((f) => f.endsWith('.md') && f !== 'README.md').map((f) => f.slice(0, -3));
  } catch {
    return [];
  }
  return names.sort().map((n) => readTopic(ctx, n)).filter((t): t is Topic => !!t);
}

/** Create a topic file when missing. Returns the topic either way. */
export function ensureTopic(ctx: Ctx, rawName: string, opts: { description?: string; when?: string[]; projects?: string[] } = {}): Topic {
  const name = topicName(rawName);
  const have = readTopic(ctx, name);
  if (have) return have;
  const title = name.replace(/-/g, ' ');
  const body = [
    '---',
    `description: ${oneLine(opts.description ?? '') || title}`,
    `when: ${(opts.when?.length ? opts.when : [title]).map(oneLine).join(', ')}`,
    ...(opts.projects?.length ? [`projects: ${opts.projects.join(', ')}`] : []),
    '---',
    `# ${title[0]!.toUpperCase()}${title.slice(1)}`,
    '',
  ].join('\n');
  writeText(ctx, topicFile(ctx, name), body);
  return readTopic(ctx, name)!;
}

function writeTopic(ctx: Ctx, t: Topic): void {
  writeText(ctx, t.file, formatFactDoc(t.doc));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Add a preference in the user's words to a project or a topic. False when it is already there. */
function addPreference(list: string[], text: string): boolean {
  const line = oneLine(text);
  if (!line) throw new FridayError('Nothing to save: the text is empty.');
  if (list.some((p) => norm(p) === norm(line))) return false;
  list.push(line);
  return true;
}

export function teachProject(ctx: Ctx, confirmAfter: number, project: string, text: string): { file: string; status: 'added' | 'exists' } {
  const f = readFacts(ctx, project);
  const added = addPreference(f.preferences, text);
  if (added) writeFacts(ctx, project, f, confirmAfter);
  return { file: factsFile(ctx, project), status: added ? 'added' : 'exists' };
}

export function teachTopic(ctx: Ctx, name: string, text: string): { file: string; status: 'added' | 'exists' } {
  const t = ensureTopic(ctx, name);
  const added = addPreference(t.doc.preferences, text);
  if (added) writeTopic(ctx, t);
  return { file: t.file, status: added ? 'added' : 'exists' };
}

/** The background job's word on where a project stands: replaces the last one. */
export function setSummary(ctx: Ctx, confirmAfter: number, project: string, text: string, day: string): void {
  const line = oneLine(text).slice(0, 600);
  if (!line) return;
  const f = readFacts(ctx, project);
  f.summary = [`${line} (${day})`];
  writeFacts(ctx, project, f, confirmAfter);
}

/** Learned facts for a topic, the same steps as a project's (facts.ts), creating the topic when new. */
export function learnTopic(ctx: Ctx, confirmAfter: number, name: string, batch: Batch, opts: { description?: string } = {}): Learned {
  const t = ensureTopic(ctx, name, { description: opts.description });
  const { n, touched } = learnInto(ctx, confirmAfter, t.doc, batch);
  if (touched) writeTopic(ctx, t);
  return n;
}

// ---------- applying a topic ----------

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How strongly a prompt calls for a topic: the number of its `when` phrases (or its name) the prompt has. */
export function topicScore(t: Topic, prompt: string): number {
  const p = ` ${norm(prompt)} `;
  let score = 0;
  for (const w of new Set([...t.when, t.name.replace(/-/g, ' ')])) {
    const k = norm(w);
    if (k && new RegExp(`(^| )${escape(k)}s?( |$)`).test(p)) score++;
  }
  return score;
}

/** Topics a prompt calls for, best first. */
export function topicsForPrompt(ctx: Ctx, prompt: string, max = 2): Topic[] {
  if (!prompt.trim()) return [];
  return listTopics(ctx)
    .map((t) => ({ t, s: topicScore(t, prompt) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.t.name.localeCompare(b.t.name))
    .slice(0, max)
    .map((x) => x.t);
}

/** Topics that name this project (any of its names), for session start. */
export function topicsForProject(ctx: Ctx, names: string[]): Topic[] {
  return listTopics(ctx).filter((t) => t.projects.some((p) => names.includes(p)));
}

/** A topic as session context: preferences first (the user's words), then notes and facts that held up, capped. */
export function topicContext(ctx: Ctx, t: Topic, maxChars = 1500): string {
  const lines = [`Friday: topic "${t.name}"${t.description ? `: ${t.description}` : ''} (${path.relative(ctx.fridayHome, t.file).split(path.sep).join('/')}).`];
  if (t.doc.preferences.length) lines.push("The user's preferences for this:", ...t.doc.preferences.map((p) => `- ${p}`));
  const facts = t.doc.learned.filter((x) => x.state === 'confirmed').map((x) => `- ${x.text}`);
  const doubted = t.doc.learned.filter((x) => x.state === 'doubted').map((x) => `- In doubt, check before relying on it: ${x.text}`);
  const notes = t.notes.replace(/^# .*\n?/, '').trim();
  if (notes) lines.push(notes);
  if (facts.length || doubted.length) lines.push('What sessions showed:', ...facts, ...doubted);
  noteUse(ctx, [{ kind: 'topic', name: t.name }]);
  const text = lines.join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

/** One line naming the topics the user keeps, so an agent knows to recall one that fits. */
export function topicIndex(ctx: Ctx, max = 20): string {
  const all = listTopics(ctx);
  if (!all.length) return '';
  const names = all.slice(0, max).map((t) => (t.description && t.description !== t.name.replace(/-/g, ' ') ? `${t.name} (${t.description})` : t.name));
  return `Friday: topics the user keeps (\`friday topic show <name>\` or \`recall\` reads one): ${names.join('; ')}${all.length > max ? `; +${all.length - max} more` : ''}.`;
}
