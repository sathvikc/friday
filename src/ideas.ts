import path from 'node:path';
import { type Ctx, FridayError } from './context.js';
import { tryConfig } from './config.js';
import { exists, readText, writeText } from './fsx.js';
import { dayKey } from './memory.js';
import { scrubSecrets } from './scrub.js';
import { detectSource } from './source.js';
import { wantTool } from './toolqueue.js';
import { proposals } from './job.js';
import { arrived } from './presence.js';

/**
 * Ideas: things Friday thinks could be kept as a skill, tool, agent, subagent or hook, waiting for the
 * user to say yes. They come from an agent mid-session (`friday suggest`, when the user said "not now")
 * and from the background job, which sees the same work done by hand across sessions. Session start
 * lists them, and the agent asks once; it builds one only when the user says yes.
 *
 * inbox/ideas.md, one line each: `- [ ] 2026-12-15 skill deploy-staging: why (from claude)`.
 * `[x]` built, `[-]` declined (never suggested again).
 */

export const IDEA_KINDS = ['skill', 'tool', 'agent', 'subagent', 'hook'] as const;
export type IdeaKind = (typeof IDEA_KINDS)[number];

export interface Idea {
  n: number;
  state: 'open' | 'done' | 'declined';
  day: string;
  kind: IdeaKind;
  name: string;
  why: string;
  from?: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
const LINE_RE = /^- \[( |x|-)\] (\d{4}-\d{2}-\d{2}) (skill|tool|agent|subagent|hook) ([a-z0-9-]+): (.*?)(?: \(from ([^)]+)\))?$/;
export const ideasPath = (ctx: Ctx) => path.join(ctx.fridayHome, 'inbox', 'ideas.md');
const HEADER = ['# Ideas', '<!-- What could be kept as a skill, tool, agent, subagent or hook. Agents ask you about open ones at session start. [x] built, [-] declined (not suggested again). -->', ''];

export function readIdeas(ctx: Ctx): Idea[] {
  const out: Idea[] = [];
  for (const l of (readText(ideasPath(ctx)) ?? '').split('\n')) {
    const m = LINE_RE.exec(l);
    if (!m) continue;
    out.push({ n: out.length + 1, state: m[1] === 'x' ? 'done' : m[1] === '-' ? 'declined' : 'open', day: m[2]!, kind: m[3] as IdeaKind, name: m[4]!, why: m[5]!, ...(m[6] ? { from: m[6] } : {}) });
  }
  return out;
}

function writeIdeas(ctx: Ctx, ideas: Idea[]): void {
  const mark = { open: ' ', done: 'x', declined: '-' } as const;
  const lines = ideas.map((i) => `- [${mark[i.state]}] ${i.day} ${i.kind} ${i.name}: ${i.why}${i.from ? ` (from ${i.from})` : ''}`);
  writeText(ctx, ideasPath(ctx), [...HEADER, ...lines, ''].join('\n'));
}

/** Whether something by that name already exists, so it isn't suggested. */
function built(ctx: Ctx, kind: IdeaKind, name: string): boolean {
  const h = ctx.fridayHome;
  if (kind === 'skill') return exists(path.join(h, 'skills', name, 'SKILL.md')) || exists(path.join(h, 'skills', `friday-${name}`, 'SKILL.md'));
  if (kind === 'agent') return exists(path.join(h, 'programs', `${name}.md`));
  if (kind === 'subagent') return exists(path.join(h, 'agents', `${name}.md`));
  if (kind === 'hook') return exists(path.join(h, 'hooks', name, 'HOOK.md'));
  return exists(path.join(h, 'tools', name, 'TOOL.md'));
}

/** Keep an idea for the user. A tool idea goes to the tool queue, which drafts it in the background. */
export function suggest(ctx: Ctx, kind: string, name: string, why: string, from?: string): { added: boolean; message: string } {
  if (!(IDEA_KINDS as readonly string[]).includes(kind)) throw new FridayError(`friday suggest <${IDEA_KINDS.join('|')}> <name> "<why>"`);
  if (!NAME_RE.test(name)) throw new FridayError('A name is lowercase letters, digits and dashes, like deploy-staging.');
  if (kind === 'tool') {
    const r = wantTool(ctx, name, why);
    return { added: r.added, message: r.message };
  }
  if (scrubSecrets(why).count) throw new FridayError('The reason looks like it holds a token or password. Say it without.');
  const text = why.replace(/\s+/g, ' ').replace(/[()]/g, '').trim();
  if (text.length < 10) throw new FridayError('Say why: the work it would save, and how often it came up.');
  if (built(ctx, kind as IdeaKind, name)) return { added: false, message: `A ${kind} named ${name} already exists.` };
  const ideas = readIdeas(ctx);
  const same = ideas.find((i) => i.kind === kind && i.name === name);
  if (same?.state === 'declined') return { added: false, message: `The user turned down ${kind} ${name} before; it isn't suggested again.` };
  if (same) return { added: false, message: `Already suggested: ${kind} ${name}.` };
  const s = from ?? [detectSource(ctx).tool, detectSource(ctx).project].filter(Boolean).join(' · ');
  ideas.push({ n: ideas.length + 1, state: 'open', day: dayKey(ctx.now()), kind: kind as IdeaKind, name, why: text.slice(0, 300), ...(s ? { from: s } : {}) });
  writeIdeas(ctx, ideas);
  return { added: true, message: `Kept for later: ${kind} ${name}. Session start brings it up again.` };
}

/** Mark open ideas (numbers from `friday ideas`) built or declined. */
export function markIdeas(ctx: Ctx, numbers: number[], state: 'done' | 'declined'): Idea[] {
  const ideas = readIdeas(ctx);
  const hit = ideas.filter((i) => numbers.includes(i.n) && i.state === 'open');
  for (const i of hit) i.state = state;
  if (hit.length) writeIdeas(ctx, ideas);
  return hit;
}

/**
 * What waits on the user at session start: profile facts the background job learned (to keep or drop)
 * and open ideas. Each is shown at most once a day, a few at a time, so a session isn't nagged.
 */
export function waitingForUser(ctx: Ctx, max = 3): string[] {
  const file = path.join(ctx.fridayHome, '.cache', 'waiting-shown.json');
  let shown: Record<string, string> = {};
  try {
    shown = JSON.parse(readText(file) ?? '') as Record<string, string>;
  } catch {
    /* first time */
  }
  const today = dayKey(ctx.now());
  const items: Array<{ key: string; line: string }> = [];
  proposals(ctx).forEach((p, i) =>
    items.push({
      key: `p:${p.kind}:${p.text}`,
      line: `- Learned ${p.kind === 'rules' ? 'a rule' : 'about the user'}: ${p.text}${p.said ? ` (they said: "${p.said}")` : ''}. Keep: \`friday review --accept ${i + 1}\` (\`--text "<their wording>"\` changes it); drop: \`--reject ${i + 1} --why "<their reason>"\`.`,
    }),
  );
  for (const i of readIdeas(ctx).filter((x) => x.state === 'open')) {
    items.push({ key: `i:${i.kind}:${i.name}`, line: `- Idea, ${i.kind === 'agent' ? 'an' : 'a'} ${i.kind} \`${i.name}\`: ${i.why}. On yes, build it (skill \`friday-create-${i.kind === 'subagent' ? 'agent' : i.kind}\`), then \`friday ideas done ${i.n}\`; on no, \`friday ideas reject ${i.n}\`.` });
  }
  const cfg = tryConfig(ctx);
  for (const a of cfg ? arrived(ctx, cfg) : []) items.push({ key: `h:${a.id}`, line: `- ${a.name} is on this computer now. The user picked it for Friday before it was; tell them, and on yes run \`friday sync\`.` });
  const fresh = items.filter((x) => shown[x.key] !== today).slice(0, max);
  if (!fresh.length) return [];
  for (const x of fresh) shown[x.key] = today;
  for (const k of Object.keys(shown)) if (!items.some((x) => x.key === k)) delete shown[k];
  writeText(ctx, file, `${JSON.stringify(shown)}\n`);
  return fresh.map((x) => x.line);
}
