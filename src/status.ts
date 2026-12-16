/**
 * `friday status`: everything Friday has going on, on one screen, read without a model.
 * What runs in the background and how it went, what waits on the user, what they have built, and
 * where work stands in their recent projects. `friday doctor` checks the install; this shows the work.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from './context.js';
import type { Config } from './config.js';
import { listDir } from './fsx.js';
import { jobState, openItems, proposals } from './job.js';
import { describePrograms, digestLines } from './programs.js';
import { describeCurator } from './curator.js';
import { readIdeas } from './ideas.js';
import { readQueue } from './toolqueue.js';
import { loadTools } from './tools.js';
import { loadSubagents } from './subagents.js';
import { loadUserHooks } from './hooks.js';
import { listTopics } from './scopes.js';
import { listFacts } from './facts.js';
import { projectsDir } from './layout.js';
import { dayKey, skillsSourceDir } from './memory.js';
import { SKILLS } from './templates.js';

const safe = <T>(f: () => T, fallback: T): T => {
  try {
    return f();
  } catch {
    return fallback;
  }
};
const names = (list: string[], max = 6) => (list.length ? `: ${list.slice(0, max).join(', ')}${list.length > max ? `, +${list.length - max} more` : ''}` : '');
const running = (ctx: Ctx, lock: string) => fs.existsSync(path.join(ctx.fridayHome, '.cache', `${lock}.lock`));

export function statusLines(ctx: Ctx, cfg: Config): string[] {
  const out: string[] = [];

  // What runs without the user.
  const s = jobState(ctx);
  const today = s.day === dayKey(ctx.now()) ? (s.calls ?? 0) : 0;
  out.push('Background');
  out.push(
    `  job        ${cfg.job.enabled ? `on, every ${cfg.job.every} min` : 'off'}${running(ctx, 'job') ? ', running now' : ''}; last run ${s.lastRun ?? 'never'}; ${s.pending} session(s) waiting; ${today}/${cfg.job.callsPerDay} calls today${s.lastError ? `  ! ${s.lastError}` : ''}`,
  );
  for (const l of safe(() => describePrograms(ctx), [])) out.push(l.startsWith('Programs:') ? `  programs   ${l.slice(10).trim() || ''}`.trimEnd() : `  ${l}`);
  const cur = safe(() => describeCurator(ctx, cfg), []);
  if (cur[0]) out.push(`  curator    ${cfg.curator.enabled ? 'on' : 'off'};${cur[1]?.replace(/^\s*last run\s*/, ' last run ') ?? ''}`);

  // What waits on the user.
  const waiting: string[] = [];
  const props = safe(() => proposals(ctx), []);
  if (props.length) waiting.push(`  ${String(props.length).padEnd(3)} proposed for USER.md or RULES.md: \`friday review\``);
  const ideas = safe(() => readIdeas(ctx), []).filter((i) => i.state === 'open');
  if (ideas.length) waiting.push(`  ${String(ideas.length).padEnd(3)} idea(s)${names(ideas.map((i) => `${i.name} (${i.kind})`))}: \`friday ideas\``);
  const drafts = safe(() => readQueue(ctx), []).filter((q) => q.status === 'drafted');
  if (drafts.length) waiting.push(`  ${String(drafts.length).padEnd(3)} tool draft(s)${names(drafts.map((d) => d.name))}: \`friday tool queue\``);
  const digest = safe(() => digestLines(ctx), []).filter((d) => !d.done);
  if (digest.length) waiting.push(`  ${String(digest.length).padEnd(3)} digest item(s) from programs: \`friday digest\``);
  const open = safe(() => openItems(ctx), []);
  if (open.length) {
    const by = new Map<string, number>();
    for (const o of open) by.set(o.project ?? '(no project)', (by.get(o.project ?? '(no project)') ?? 0) + 1);
    waiting.push(`  ${String(open.length).padEnd(3)} open task(s) left by sessions${names([...by].map(([p, n]) => `${p} ${n}`))} (inbox/agent.md)`);
  }
  out.push('Waiting on you', ...(waiting.length ? waiting : ['  nothing']));

  // What the user (or their agents) built: it reaches every tool.
  // Friday's own skills (recall, teach, create-…) are always there; count only what was added.
  const skills = listDir(skillsSourceDir(ctx)).filter((d) => !(d in SKILLS) && !d.startsWith('.') && safe(() => fs.statSync(path.join(skillsSourceDir(ctx), d)).isDirectory(), false));
  const tools = safe(() => loadTools(ctx), []);
  const agents = safe(() => loadSubagents(ctx), []);
  const hooks = safe(() => loadUserHooks(ctx), []);
  const topics = listTopics(ctx);
  out.push('Built');
  out.push(`  skills     ${skills.length}${names(skills)} (and Friday's own ${Object.keys(SKILLS).length})`);
  out.push(`  tools      ${tools.length}${names(tools.map((t) => t.name))}`);
  out.push(`  subagents  ${agents.length}${names(agents.map((a) => a.name))}`);
  out.push(`  hooks      ${hooks.length}${names(hooks.map((h) => `${h.name} (${h.on}${h.enabled ? '' : ', off'})`))}`);
  out.push(`  topics     ${topics.length}${names(topics.map((t) => t.name))}`);

  // Where work stands, newest first.
  const mtime = (p: string) => safe(() => fs.statSync(path.join(projectsDir(ctx), `${p.replace(/[^\w.-]+/g, '-')}.md`)).mtimeMs, 0);
  const projects = listFacts(ctx)
    .filter((p) => p.facts.summary.length || p.facts.preferences.length || p.facts.learned.length)
    .sort((a, b) => mtime(b.project) - mtime(a.project))
    .slice(0, 5);
  if (projects.length) {
    out.push('Projects');
    for (const p of projects) {
      const facts = p.facts.learned.filter((f) => f.state === 'confirmed').length;
      out.push(`  ${p.project}: ${p.facts.summary[0] ?? '(no summary yet)'}`);
      out.push(`    ${p.facts.preferences.length} preference(s), ${facts} fact(s) in use`);
    }
  }
  return out;
}
