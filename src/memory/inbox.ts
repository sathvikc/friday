/**
 * What waits in `inbox/`: open work for the next chat in a project (agent.md), and rules somebody proposed that
 * wait for the user's yes (user.md), with what they decided.
 */

import path from 'node:path';
import type { Ctx } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { readText, writeText } from '../lib/fsx.js';
import { cleanForPrompt, curatedPath, dayKey, sameWords, teach } from './memory.js';
import { scrubSecrets } from '../lib/scrub.js';
import { splitLearned } from './learned.js';
import { teachProject, teachTopic } from './scopes.js';

const inboxPath = (ctx: Ctx, who: 'agent' | 'user') => path.join(ctx.fridayHome, 'inbox', `${who}.md`);

export interface OpenItem {
  line: number;
  text: string;
  project?: string;
}

export const OPEN_RE = /^- \[ \] (\d{4}-\d{2}-\d{2}) (?:\[([^\]]+)\] )?(.+?)(?: \(([\w-]+)\))?$/;

/** Unchecked tasks in inbox/agent.md: all, or one project's, given as its key or every name its items may carry (`projectNames`). */
export function openItems(ctx: Ctx, project?: string | string[]): OpenItem[] {
  const names = project === undefined ? undefined : typeof project === 'string' ? [project] : project;
  const out: OpenItem[] = [];
  (readText(inboxPath(ctx, 'agent')) ?? '').split('\n').forEach((l, i) => {
    const m = OPEN_RE.exec(l);
    if (m && (!names || names.includes(m[2] ?? ''))) out.push({ line: i + 1, text: m[3]!, project: m[2] });
  });
  return out;
}

export function writeInbox(ctx: Ctx, who: 'agent' | 'user', title: string, mutate: (lines: string[]) => void): void {
  const file = inboxPath(ctx, who);
  const lines = (readText(file) ?? `# ${title}\n`).split('\n');
  mutate(lines);
  writeText(ctx, file, lines.join('\n').replace(/\n*$/, '\n'));
}

export interface Proposal {
  line: number;
  kind: 'user' | 'rules';
  text: string;
  from: string;
  /** The user's own words, when the job recorded them. */
  said?: string;
  /** What they answered in `friday review` with words that still have to be understood. */
  answer?: { yes: boolean; words: string; /** A harness read it and couldn't tell. */ unclear?: boolean };
}

const PROPOSAL_RE = /^- \[ \] (user|rule): (.+?)(?: · said: "(.*?)")?(?: · answer: (yes|no)(\?)?, "(.*)")? \(from ([^)]+)\)$/;

/** Proposed edits to USER.md and RULES.md waiting in inbox/user.md. */
export function proposals(ctx: Ctx): Proposal[] {
  const out: Proposal[] = [];
  (readText(inboxPath(ctx, 'user')) ?? '').split('\n').forEach((l, i) => {
    const m = PROPOSAL_RE.exec(l);
    if (m) out.push({ line: i + 1, kind: m[1] === 'rule' ? 'rules' : 'user', text: m[2]!, from: m[7]!, ...(m[3] ? { said: m[3] } : {}), ...(m[4] ? { answer: { yes: m[4] === 'yes', words: m[6]!, ...(m[5] ? { unclear: true } : {}) } } : {}) });
  });
  return out;
}

/** Keep an answer beside its rule until a harness can say what its words mean. */
export function saveAnswers(ctx: Ctx, answers: Array<{ p: Proposal; yes: boolean; words: string }>, unclear = false): void {
  if (!answers.length) return;
  writeInbox(ctx, 'user', 'Inbox for you', (lines) => {
    for (const { p, yes, words } of answers) {
      lines[p.line - 1] = `- [ ] ${p.kind === 'rules' ? 'rule' : 'user'}: ${p.text}${p.said ? ` · said: "${p.said}"` : ''} · answer: ${yes ? 'yes' : 'no'}${unclear ? '?' : ''}, "${noParens(scrubSecrets(words).text)}" (from ${p.from})`;
    }
  });
}

/** What the user decided about a proposal, by its 1-based number in `proposals()`. */
export interface Decision {
  n: number;
  keep: boolean;
  /** Their own wording, in place of what was picked up. */
  text?: string;
  /** Where it applies, when that isn't everywhere. */
  where?: { project: string } | { topic: string };
  /** Why they dropped it. */
  why?: string;
}

const SETTLED_RE = /^- \[([x-])\] (?:user|rule): (.+) \((?:kept as: .+|dropped \d{4}-\d{2}-\d{2}(?:, because: (.+))?)\)$/;
const noParens = (t: string) => t.replace(/[()]/g, '').replace(/\s+/g, ' ').trim();

/** Rules already decided on, so they don't come back: dropped ones, and ones kept in the user's own words. */
export function settledRules(ctx: Ctx): Array<{ text: string; dropped: boolean; why?: string }> {
  return (readText(inboxPath(ctx, 'user')) ?? '').split('\n').flatMap((l) => {
    const m = SETTLED_RE.exec(l);
    return m ? [{ text: m[2]!, dropped: m[1] === '-', ...(m[3] ? { why: m[3] } : {}) }] : [];
  });
}

export const ownRules = (ctx: Ctx) => cleanForPrompt(splitLearned(readText(curatedPath(ctx, 'rules')) ?? '').own).split('\n').filter((l) => /^\s*- /.test(l)).map((l) => l.replace(/^\s*- /, ''));

/**
 * Keep (teach) or drop proposals. A dropped one stays in inbox/user.md as `[-]` with the reason, so it is
 * never suggested again; delete the line there to allow it. The same for one kept in other words.
 */
export function review(ctx: Ctx, cfg: Config, decisions: Decision[]): { kept: Array<{ text: string; file: string; where?: Decision['where'] }>; dropped: string[] } {
  const all = proposals(ctx);
  const kept: Array<{ text: string; file: string; where?: Decision['where'] }> = [];
  const dropped: string[] = [];
  const line = new Map<number, string | null>();
  for (const d of decisions) {
    const p = all[d.n - 1];
    if (!p) continue;
    const kind = p.kind === 'rules' ? 'rule' : 'user';
    if (!d.keep) {
      dropped.push(p.text);
      line.set(p.line, `- [-] ${kind}: ${p.text} (dropped ${dayKey(ctx.now())}${d.why ? `, because: ${noParens(d.why)}` : ''})`);
      continue;
    }
    const text = d.text?.trim() || p.text;
    const { file } = !d.where
      ? teach(ctx, cfg, text, { as: p.kind, from: 'friday', force: true })
      : 'project' in d.where
        ? teachProject(ctx, cfg.facts.confirmAfter, d.where.project, text)
        : teachTopic(ctx, d.where.topic, text);
    kept.push({ text, file, ...(d.where ? { where: d.where } : {}) });
    line.set(p.line, text === p.text && !d.where ? null : `- [x] ${kind}: ${p.text} (kept as: ${noParens(text)})`);
  }
  if (!line.size) return { kept, dropped };
  writeInbox(ctx, 'user', 'Inbox for you', (lines) => {
    for (const [n, text] of [...line].sort((a, b) => b[0] - a[0])) lines.splice(n - 1, 1, ...(text === null ? [] : [text]));
  });
  return { kept, dropped };
}

/** Put rules in front of the user, except ones they have, turned down, or are asked about already. Returns what was added. */
export function proposeRules(ctx: Ctx, rules: Array<{ text: string; said?: string }>, from: string, when = ctx.now()): string[] {
  const settled = [...settledRules(ctx).map((x) => x.text), ...ownRules(ctx), ...proposals(ctx).map((p) => p.text)];
  const fresh = rules.filter((r, i) => !settled.some((t) => sameWords(t, r.text)) && !rules.slice(0, i).some((x) => sameWords(x.text, r.text)));
  if (fresh.length) {
    writeInbox(ctx, 'user', 'Inbox for you', (lines) => {
      for (const r of fresh) {
        const said = r.said ? ` · said: "${r.said.replace(/"/g, "'").replace(/[()]/g, '')}"` : '';
        lines.push(`- [ ] rule: ${r.text}${said} (from ${from}, ${dayKey(when)})`);
      }
    });
  }
  return fresh.map((r) => r.text);
}
