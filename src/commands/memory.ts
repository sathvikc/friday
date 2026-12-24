import path from 'node:path';
import type { Handler } from '../ui/args.js';
import { FridayError, pretty } from '../lib/context.js';
import { loadConfig } from '../home/config.js';
import { archiveSessions, searchArchive, sessionsDir } from '../memory/archive.js';
import { listFacts } from '../memory/facts.js';
import { scanRepeats } from '../memory/repeats.js';
import { isWriteDenied, readText, writeText } from '../lib/fsx.js';
import { gitCommit, gitLog, gitUndo } from '../lib/git.js';
import { syncAll } from '../install/install.js';
import { type Decision, proposals } from '../memory/inbox.js';
import { askAll, type Asked, askRule, keptReplies, otherItems, settle } from '../memory/review.js';
import { CURATED, curatedPath, dayKey, forget, type Hit, recall, remember, saveConversation, teach, teachSkill } from '../memory/memory.js';
import { confirm } from '../ui/prompts.js';
import { ensureTopic, listTopics, readTopic, teachProject, teachTopic, topicContext, topicName } from '../memory/scopes.js';
import { detectSource, projectInfo } from '../harnesses/source.js';
import { BASE_TEMPLATE } from '../install/templates.js';
import { searchTranscripts, sessionConversation } from '../memory/transcripts.js';
import { list, plural, style, title } from '../ui/ui.js';
import { afterChange, editFile, takeAway } from './shared.js';

/** Longest line `recall` prints; the file and line it names hold the rest. Every character costs an agent context. */
const RECALL_LINE_MAX = 400;

const rememberNote: Handler = (c) => {
  const cfg = loadConfig(c.ctx);
  if (!c.pos.length) return c.usage('Say what to remember.');
  const file = remember(c.ctx, c.text(), { from: c.str('from'), tags: c.args.multi.tag, also: c.str('also') });
  afterChange(c.ctx, cfg, 'friday: remember');
  c.say(`✓ Added to today's journal, ${pretty(file, c.ctx)}`);
  return 0;
};

const recallNotes: Handler = (c) => {
  const { ctx } = c;
  loadConfig(ctx);
  if (!c.pos.length) return c.usage('Say what to look for.');
  const limit = Number(c.str('limit') ?? 20);
  // Quoted groups of words are separate wordings of one question; single words are one search.
  const query = c.pos.some((p) => /\s/.test(p.trim())) ? c.pos : [c.text()];
  const hits = recall(ctx, query, limit);
  const clip = (line: string) => {
    const t = line.replace(/\s#distilled$/, '');
    return t.length > RECALL_LINE_MAX ? `${t.slice(0, RECALL_LINE_MAX - 1).trimEnd()}…` : t;
  };
  const at = (h: Hit) => style(ctx, 'dim', `${path.relative(ctx.fridayHome, h.file).split(path.sep).join('/')}:${h.line}`);
  for (const h of hits) c.out(`${at(h)}  ${clip(h.text)}`);
  // Then past chats, when asked, or when memory only half matches: a stray word in SOUL.md shouldn't hide the answer.
  if (hits.some((h) => h.matched >= h.total) && !c.flag('deep')) return 0;
  let chats;
  try {
    archiveSessions(ctx);
    chats = searchArchive(ctx, query, Math.min(limit, 10));
  } catch (e) {
    // A sandbox that can't write ~/.friday still gets an answer, straight from the tools' own files.
    if (!isWriteDenied(e)) throw e;
    chats = searchTranscripts(ctx, query, Math.min(limit, 10));
  }
  if (chats.length) c.say(hits.length ? `\n${title(ctx, 'In past chats')}` : `${title(ctx, 'In past chats')}  Friday's notes don't have it.`);
  for (const h of chats) {
    c.out(`[${h.tool} · ${dayKey(h.mtime)}] ${h.role}: ${h.snippet}`);
    c.out(`  ${style(ctx, 'dim', `${pretty(h.file, ctx)}:${h.line}`)}`);
  }
  if (hits.length || chats.length) return 0;
  c.say('Nothing found. Fewer or other words may match.');
  return 1;
};

const teachAny: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  if (!c.pos.length) return c.usage('Say what to teach.');
  const skill = c.str('skill');
  if (skill) {
    const r = teachSkill(ctx, skill, c.str('description') ?? '', c.text());
    afterChange(ctx, cfg, `friday: teach skill ${r.name}`);
    c.say(`✓ Skill ${r.name} is in ${cfg.harnesses.length ? 'all your harnesses' : 'Friday; `friday install` brings it to your harnesses'}`);
    c.say(`  ${pretty(r.file, ctx)}`);
    return 0;
  }
  const topic = c.str('topic');
  if (c.flag('project') && topic) return c.usage('Pick one: --project or --topic.');
  if (topic) {
    const r = teachTopic(ctx, topic, c.text());
    if (r.status === 'exists') c.say(`Friday already knows that, in ${pretty(r.file, ctx)}`);
    else {
      if (cfg.git) gitCommit(ctx, `friday: teach topic ${topicName(topic)}`);
      c.say(`✓ Added to the topic ${topicName(topic)}. It comes in when a prompt is about it.`);
    }
    return 0;
  }
  if (c.flag('project')) {
    const project = projectInfo(ctx.cwd, ctx.home)?.name;
    if (!project) throw new FridayError("This isn't a project's folder. Run it from the repo or folder it's for, or use --topic.");
    const r = teachProject(ctx, cfg.facts.confirmAfter, project, c.text());
    if (r.status === 'exists') c.say(`Friday already knows that, in ${pretty(r.file, ctx)}`);
    else {
      if (cfg.git) gitCommit(ctx, `friday: teach ${project}`);
      c.say(`✓ Added for ${project}. Every chat there starts with it.`);
    }
    return 0;
  }
  const r = teach(ctx, cfg, c.text(), { as: c.str('as'), from: c.str('from'), force: c.flag('force') });
  if (r.status === 'exists') {
    c.say(`Friday already knows that, in ${path.basename(r.file)}`);
    return 0;
  }
  afterChange(ctx, cfg, `friday: teach ${r.target}`);
  c.say(`✓ Added to ${path.basename(r.file)}. New chats in every harness have it.`);
  return 0;
};

const forgetLines: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  if (!c.pos.length) return c.usage('Say what to forget.');
  const query = c.text();
  const show = (hits: Hit[]) => hits.forEach((h) => c.out(`  ${style(ctx, 'dim', `${path.relative(ctx.fridayHome, h.file).split(path.sep).join('/')}:${h.line}`)}  ${h.text}`));
  const hits = forget(ctx, query, false);
  if (!hits.length) {
    c.say('Nothing matches. Every word has to be in the line.');
    return 1;
  }
  show(hits);
  if (ctx.dryRun) return 0;
  if (!c.flag('yes')) {
    if (!ctx.interactive) {
      c.say(`\n${plural(hits.length, 'line')} match${hits.length === 1 ? 'es' : ''}. Add --yes to delete ${hits.length === 1 ? 'it' : 'them'}.`);
      return 0;
    }
    if (!(await confirm(ctx, `\nDelete ${plural(hits.length, 'line')}?`, false))) {
      c.say('Nothing was deleted.');
      return 0;
    }
  }
  forget(ctx, query, true);
  afterChange(ctx, cfg, `friday: forget ${hits.length} line(s)`);
  c.say(`✓ Forgot ${plural(hits.length, 'line')}. \`friday undo\` brings ${hits.length === 1 ? 'it' : 'them'} back.`);
  return 0;
};

const reviewAll: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const all = proposals(ctx);
  const picked = (v: string | undefined) => (v === 'all' ? all.map((_p, i) => i + 1) : (v ?? '').split(',').map(Number).filter((n) => n > 0));
  const reject = picked(c.str('reject'));
  const accept = picked(c.str('accept')).filter((n) => !reject.includes(n));
  const [text, project, topicTo] = [c.str('text'), c.str('project'), c.str('topic')];
  if (text && accept.length !== 1) return c.usage('--text is the wording of one rule: `friday review --accept 2 --text "..."`');
  if ((text || project || topicTo) && !accept.length) return c.usage('--text, --project and --topic go with --accept.');
  if (project && topicTo) return c.usage('Pick one: --project or --topic.');
  const where = project ? { project } : topicTo ? { topic: topicName(topicTo) } : undefined;
  const given: Decision[] = [...accept.map((n) => ({ n, keep: true, text, where })), ...reject.map((n) => ({ n, keep: false, why: c.str('why') }))];
  const waiting = keptReplies(ctx);
  if (!given.length && !waiting.length && !all.length && !otherItems(ctx, cfg).length) {
    c.say('Nothing to review.');
    return 0;
  }
  const others = otherItems(ctx, cfg);
  if (!given.length && !ctx.interactive) {
    if (all.length) c.say(title(ctx, 'Rules from your chats', 'kept ones reach every harness'));
    all.forEach((p, i) => {
      c.say(`\n  ${i + 1}. ${p.text}`);
      if (p.said) c.say(`     ${style(ctx, 'dim', `You said: "${p.said}"`)}`);
      if (p.answer) c.say(`     ${style(ctx, 'dim', `You answered ${p.answer.yes ? 'yes' : 'no'}: "${p.answer.words}". It isn't applied yet.`)}`);
    });
    if (all.length) {
      c.say('\nKeep or drop them: `friday review --accept 1,2 --reject 3`, or "all".');
      c.say('Say it your way: `friday review --accept 1 --text "..."`. Say why not: `--reject 3 --why "..."`');
    }
    if (others.length) {
      c.say(`${all.length ? '\n' : ''}${title(ctx, 'Also waiting')}\n`);
      for (const o of others) c.say(`  - ${o.brief}`);
    }
    return 0;
  }
  // What waited is in the history first, so `friday undo` brings exactly this review back.
  if (cfg.git && !ctx.dryRun) gitCommit(ctx, 'friday: waiting for review');
  let asked: Asked = { decisions: given, replies: waiting, settled: 0, later: 0 };
  if (!given.length) {
    c.say(title(ctx, 'Review', 'say yes, no or later to what I picked up'));
    asked = await askAll(ctx, cfg, c.say);
    asked.replies.push(...waiting);
  }
  c.say();
  let kept = 0;
  let changed = asked.settled;
  // What a harness couldn't make out is asked once more, with the reason.
  for (let again = given.length ? 0 : 1; ; again--) {
    const r = settle(ctx, cfg, asked.decisions, given.length ? [] : asked.replies);
    kept += r.kept.length;
    changed += r.kept.length + r.dropped.length;
    for (const k of r.kept) c.say(`✓ Kept${k.where ? ` for ${'topic' in k.where ? k.where.topic : k.where.project}` : ''}: ${k.text}  ${style(ctx, 'dim', pretty(k.file, ctx))}`);
    for (const d of r.dropped) c.say(`✓ Dropped, and not suggested again: ${d}`);
    if (r.waits) c.say(`! ${r.waits}, so ${plural(asked.replies.length, 'answer')} with your own words ${asked.replies.length === 1 ? 'waits' : 'wait'}. The next background round applies ${asked.replies.length === 1 ? 'it' : 'them'}, or the next chat in any of your harnesses.`);
    const left = proposals(ctx);
    if (!r.unsure.length || again <= 0) {
      for (const u of r.unsure) c.say(`· Left for later: ${u.reply.p.text}. ${u.why}`);
      break;
    }
    asked = { ...asked, decisions: [], replies: [] };
    for (const u of r.unsure) {
      const n = left.findIndex((p) => p.text === u.reply.p.text) + 1;
      c.say();
      if (n) await askRule(ctx, c.say, n, left[n - 1]!, asked, u.why);
    }
    c.say();
  }
  if (kept || asked.settled) afterChange(ctx, cfg, `friday: review (${kept} kept)`);
  else if (cfg.git && !ctx.dryRun) gitCommit(ctx, 'friday: review');
  if (changed && !given.length) c.say(style(ctx, 'dim', '  Not what you meant? `friday undo` takes this review back.'));
  const later = given.length ? proposals(ctx).length : asked.later;
  if (later) c.say(`· ${later} left for later`);
  return 0;
};

const edit: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const typed = (c.pos[0] ?? '').toLowerCase().replace(/\.md$/, '');
  if (typed === 'config') return c.usage('Settings have their own command: `friday config edit`');
  let file: string;
  if (typed === 'template') {
    file = path.join(ctx.fridayHome, 'instructions', 'base.md');
    if (readText(file) === null) writeText(ctx, file, BASE_TEMPLATE);
  } else {
    const key = Object.keys(CURATED).find((k) => k === typed) as keyof typeof CURATED | undefined;
    if (!key) return c.usage(typed ? `There's no memory file "${typed}".` : 'Say which file.');
    file = curatedPath(ctx, key);
  }
  return editFile(c, cfg, file, path.basename(file));
};

const topic: Handler = async (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const typed = c.part(['list', 'show', 'add', 'new', 'update', 'remove'], 'list');
  const part = typed === 'new' ? 'add' : typed;
  if (part === 'list') {
    const all = listTopics(ctx);
    c.say(title(ctx, 'Topics', 'brought in when a prompt is about them'));
    if (!all.length) c.say('  None yet. Start one: `friday teach --topic <name> "<what>"`');
    for (const t of all) {
      const known = t.doc.preferences.length + t.doc.learned.filter((x) => x.state === 'confirmed').length;
      c.say(`  ${style(ctx, 'bold', t.name)}${t.description ? `  ${t.description}` : ''}`);
      c.say(`    ${style(ctx, 'dim', `${plural(known, 'note')}; comes in with ${list(t.when.map((w) => `"${w}"`))}${t.projects.length ? `, and in every chat in ${list(t.projects)}` : ''}`)}`);
    }
    return 0;
  }
  if (!c.pos[1]) return c.usage('Name the topic.');
  const name = topicName(c.pos[1]);
  const have = readTopic(ctx, name);
  if (part === 'show') {
    if (!have) throw new FridayError(`There's no topic "${name}". \`friday topic\` lists them.`);
    c.out(topicContext(ctx, have, 20_000));
    return 0;
  }
  if (part === 'update' || part === 'remove') {
    if (!have) throw new FridayError(`There's no topic "${name}". \`friday topic\` lists them.`);
    return part === 'update'
      ? editFile(c, cfg, have.file, `topic ${name}`, 'It comes in with the next prompt about it.')
      : takeAway(c, cfg, { kind: 'topic', name, path: have.file, what: `the topic ${name}`, after: '`friday recall` still finds it, ranked lower.' });
  }
  if (have) throw new FridayError(`There already is a topic "${name}", in ${pretty(have.file, ctx)}`);
  const words = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const t = ensureTopic(ctx, name, { description: c.str('description'), when: words(c.str('when')), projects: words(c.str('projects')) });
  if (cfg.git && !ctx.dryRun) gitCommit(ctx, `friday: topic ${name}`);
  c.say(`✓ Topic ${name}, in ${pretty(t.file, ctx)}`);
  c.say(`  Prompts with ${list(t.when.map((w) => `"${w}"`))} bring it in.`);
  return 0;
};

const facts: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  if (c.part(['list', 'scan'], 'list') === 'scan') {
    const r = scanRepeats(ctx, cfg);
    c.say(`✓ ${plural(r.facts, 'repeated command')} in ${plural(r.projects, 'project')}${r.tools.length ? `. Worth a tool: ${list(r.tools)}` : ''}`);
    if ((r.facts || r.tools.length) && cfg.git && !ctx.dryRun) gitCommit(ctx, 'friday: count repeated commands');
    return 0;
  }
  c.say(title(ctx, 'What Friday learned about your projects'));
  let any = false;
  for (const { project, facts: f } of listFacts(ctx)) {
    if (c.pos[1] && project !== c.pos[1]) continue;
    const learned = f.learned.filter((x) => c.flag('all') || x.state !== 'dropped');
    if (!learned.length && !f.counted.length && !f.summary.length && !f.preferences.length) continue;
    any = true;
    c.say(`\n  ${style(ctx, 'bold', project)}`);
    for (const l of f.summary) c.say(`    ${l}`);
    for (const p of f.preferences) c.say(`    - ${p} ${style(ctx, 'dim', '(from you)')}`);
    for (const x of learned) c.say(`    - ${x.text}${x.state === 'confirmed' ? '' : style(ctx, 'dim', x.state === 'dropped' ? ' (dropped)' : ` (seen in ${x.seen} of ${cfg.facts.confirmAfter} chats, not used yet)`)}`);
    for (const x of f.counted) c.say(`    - ${x} ${style(ctx, 'dim', '(counted)')}`);
  }
  if (!any) c.say(`  Nothing yet. Background learning finds them; one is used once ${plural(cfg.facts.confirmAfter, 'chat')} show it.`);
  return 0;
};

const history: Handler = (c) => {
  loadConfig(c.ctx);
  const n = Number(c.str('n') ?? c.pos[0] ?? 20);
  const log = gitLog(c.ctx, Number.isInteger(n) && n > 0 ? n : 20);
  c.say(title(c.ctx, 'Changes to your memory', 'newest first'));
  c.say(log ? log.split('\n').map((l) => `  ${l}`).join('\n') : '  None kept. Friday keeps them with git: is it installed, and `git` on in `friday config`?');
  if (log) c.say('\nTake back the newest: `friday undo`');
  return 0;
};

const undo: Handler = (c) => {
  loadConfig(c.ctx);
  if (c.flag('list')) return history(c);
  const undone = gitUndo(c.ctx);
  if (!undone) {
    c.say('Nothing to undo.');
    return 1;
  }
  // Read again: the change taken back may have been a setting.
  if (!c.ctx.dryRun) syncAll(c.ctx, loadConfig(c.ctx));
  c.say(`✓ Took back: ${undone.replace(/^friday: /, '')}`);
  return 0;
};

const archive: Handler = (c) => {
  const r = archiveSessions(c.ctx);
  c.say(`✓ ${plural(r.total, 'chat')} in ${pretty(sessionsDir(c.ctx), c.ctx)}: ${r.created} new, ${r.updated} changed`);
  return 0;
};

const save: Handler = (c) => {
  const { ctx } = c;
  const cfg = loadConfig(ctx);
  const given = c.str('file');
  let from = c.str('from');
  let copiedFrom: string[] = [];
  let body: string;
  if (c.flag('session')) {
    const s = sessionConversation(ctx, detectSource(ctx, from).tool);
    if (!s) throw new FridayError('Friday can\'t find this session\'s transcript, so write the conversation out word for word instead: `friday save-conversation --title "<title>" -`');
    ({ markdown: body, files: copiedFrom } = s);
    from ??= s.tool;
  } else if (given) {
    const text = readText(path.resolve(ctx.cwd, given));
    if (text === null) throw new FridayError(`There's no file ${given}`);
    body = text;
  } else {
    if (!c.pos.length) return c.usage('Say where the conversation is: --session, --file <file>, or - to read what is piped in.');
    body = c.text();
  }
  const file = saveConversation(ctx, body, { title: c.str('title'), from, copiedFrom: copiedFrom.map((f) => pretty(f, ctx)) });
  afterChange(ctx, cfg, 'friday: save conversation');
  c.say(`✓ Saved to ${pretty(file, ctx)}`);
  return 0;
};

export const memoryCommands: Record<string, Handler> = {
  remember: rememberNote, recall: recallNotes, teach: teachAny, forget: forgetLines, review: reviewAll,
  edit, topic, facts, history, undo, archive, 'save-conversation': save,
};
