import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError } from './context.js';
import type { ActivitySource, Config } from './config.js';
import { getTool, runTool } from './tools.js';
import { findBin, listDir, readText, writeText } from './fsx.js';
import { dayKey, timeKey } from './memory.js';
import { gitCommit } from './git.js';
import { envValue } from './envfile.js';
import { activityDir } from './layout.js';
import { runnerCtx } from './runner.js';
import { ago, plural, rows, title } from './ui.js';

/**
 * The activity log (R21): what happened in the user's GitHub and Jira, kept without a model.
 *
 * Each poll reads the current state of the user's work from each source (their PRs, reviews asked of
 * them, assigned issues and tickets) into a snapshot, then turns what changed into dated lines in
 * `activity/<day>.md`: opened, merged, closed, review requested, reviewed, a ticket's new status.
 * Events are keyed (item + what happened), so a line is written once however often it is polled, and
 * dated by when it happened, not when Friday noticed.
 *
 * The snapshot is the reconciled state that programs (programs.ts) check before they nudge or prepare
 * anything, so a nudge never rests on a note that went stale. "What did I do this week" and sprint
 * recall read the log directly; `recall` searches it like the journal.
 *
 * Sources are read-only: `gh api` search for GitHub (whatever host and login `gh` already has),
 * Jira's REST search with a token from an environment variable or a command (a keychain lookup),
 * and any command that prints items as JSON, for systems Friday doesn't know.
 */

export interface Item {
  /** Stable id across polls: `github:owner/repo#12`, `jira:ABC-12`, `<source>:<id>`. */
  key: string;
  source: string;
  /** pr, issue, ticket, or what a command source says. */
  kind: string;
  /** owner/repo, a Jira project key. */
  scope?: string;
  /** How a person names it: `#12`, `ABC-12`. */
  ref?: string;
  title: string;
  /** open, draft, merged, closed, or a ticket's status name. */
  state: string;
  /** new (not started), active, done. */
  phase?: 'new' | 'active' | 'done';
  url?: string;
  created?: string;
  updated?: string;
  closed?: string;
  /** The user's part in it: author, review-requested, reviewer, assignee. */
  roles: string[];
  /** A ticket's description, trimmed, for programs that prepare work. */
  detail?: string;
}

export interface Event {
  at: string;
  what: string;
}

export interface ActivityState {
  lastPoll?: string;
  errors: Record<string, string>;
  items: Record<string, Item>;
  /** Event ids already logged, with when they happened (pruned after a few months). */
  seen: Record<string, string>;
}

export type JiraConfig = NonNullable<Config['activity']['jira']>;

/** Fetchers by source, injectable so tests run without GitHub or Jira. */
export interface Fetchers {
  github: (ctx: Ctx, cfg: Config, since: Date) => Item[];
  jira: (ctx: Ctx, cfg: Config, since: Date) => Promise<Item[]>;
  command: (ctx: Ctx, source: ActivitySource) => Item[];
}

const DAY = 86_400_000;

export { activityDir };

function statePath(ctx: Ctx): string {
  const root = path.join(ctx.fridayHome, '.cache');
  if (readText(path.join(root, '.gitignore')) === null) writeText(ctx, path.join(root, '.gitignore'), '*\n');
  return path.join(root, 'activity.json');
}

export function activityState(ctx: Ctx): ActivityState {
  try {
    const s = JSON.parse(readText(statePath(ctx)) ?? '') as Partial<ActivityState>;
    return { errors: s.errors ?? {}, items: s.items ?? {}, seen: s.seen ?? {}, ...(s.lastPoll ? { lastPoll: s.lastPoll } : {}) };
  } catch {
    return { errors: {}, items: {}, seen: {} };
  }
}

/** File programs' commands can read for the reconciled state (`FRIDAY_ACTIVITY`). */
export function activitySnapshotPath(ctx: Ctx): string {
  return statePath(ctx);
}

// ---------- GitHub ----------

interface SearchItem {
  html_url?: string;
  number?: number;
  title?: string;
  state?: string;
  draft?: boolean;
  created_at?: string;
  updated_at?: string;
  closed_at?: string | null;
  repository_url?: string;
  pull_request?: { merged_at?: string | null };
}

/** Turn one GitHub search result into an item (verified against `gh api search/issues`, 2026-12). */
export function githubItem(r: SearchItem, role: string): Item | null {
  if (!r.html_url || !r.title || r.number === undefined) return null;
  const scope = (r.repository_url ?? '').replace(/^.*\/repos\//, '') || undefined;
  const pr = !!r.pull_request;
  const merged = !!r.pull_request?.merged_at;
  const state = merged ? 'merged' : r.state === 'closed' ? 'closed' : r.draft ? 'draft' : 'open';
  return {
    key: `github:${scope ?? r.html_url}#${r.number}`,
    source: 'github',
    kind: pr ? 'pr' : 'issue',
    scope,
    ref: `#${r.number}`,
    title: r.title,
    state,
    phase: state === 'merged' || state === 'closed' ? 'done' : 'active',
    url: r.html_url,
    created: r.created_at,
    updated: r.updated_at,
    closed: (merged ? r.pull_request?.merged_at : r.closed_at) ?? undefined,
    roles: [role],
  };
}

/** The user's GitHub work through `gh` (its own host and login). Read-only search queries. */
export const githubFetch: Fetchers['github'] = (ctx, cfg, since) => {
  const bin = findBin('gh', ctx);
  if (!bin) throw new FridayError('gh is not on PATH');
  const d = since.toISOString().slice(0, 10);
  const host = typeof cfg.activity.github === 'object' ? cfg.activity.github.host : undefined;
  const queries: Array<[string, string]> = [
    ['author', 'is:pr is:open author:@me'],
    ['author', `is:pr author:@me updated:>=${d}`],
    ['review-requested', 'is:pr is:open review-requested:@me'],
    ['reviewer', `is:pr reviewed-by:@me -author:@me updated:>=${d}`],
    ['assignee', `is:issue assignee:@me updated:>=${d}`],
  ];
  const out: Item[] = [];
  for (const [role, q] of queries) {
    const argv = ['api', '-X', 'GET', 'search/issues', '-f', `q=${q}`, '-f', 'per_page=100', ...(host ? ['--hostname', host] : [])];
    const r = spawnSync(bin, argv, { encoding: 'utf8', timeout: 60_000, env: ctx.env, shell: /\.(cmd|bat)$/i.test(bin), windowsHide: true });
    if (r.status !== 0) throw new FridayError(`gh: ${`${r.stderr ?? ''}${r.error?.message ?? ''}`.trim().split('\n').slice(-1)[0] || `exit ${r.status}`}`);
    const items = (JSON.parse(r.stdout || '{}') as { items?: SearchItem[] }).items ?? [];
    for (const it of items) {
      const item = githubItem(it, role);
      if (item) out.push(item);
    }
  }
  return out;
};

// ---------- Jira ----------

/** Plain text of a Jira description: a string (Server/Data Center) or Atlassian Document Format (Cloud). */
export function adfText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === 'text') return n.text ?? '';
  const inner = (n.content ?? []).map(adfText).join(n.type === 'doc' || n.type === 'bulletList' || n.type === 'orderedList' ? '\n' : '');
  if (n.type === 'listItem') return `- ${inner.trim()}`;
  if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') return `${inner}\n`;
  if (n.type === 'hardBreak') return '\n';
  return inner;
}

interface JiraIssue {
  key?: string;
  fields?: {
    summary?: string;
    status?: { name?: string; statusCategory?: { key?: string } };
    issuetype?: { name?: string };
    project?: { key?: string };
    created?: string;
    updated?: string;
    resolutiondate?: string | null;
    description?: unknown;
  };
}

export function jiraItem(base: string, issue: JiraIssue): Item | null {
  const f = issue.fields;
  if (!issue.key || !f?.summary) return null;
  const cat = f.status?.statusCategory?.key;
  return {
    key: `jira:${issue.key}`,
    source: 'jira',
    kind: 'ticket',
    scope: f.project?.key ?? issue.key.replace(/-\d+$/, ''),
    ref: issue.key,
    title: f.summary,
    state: f.status?.name ?? 'unknown',
    phase: cat === 'new' ? 'new' : cat === 'done' ? 'done' : 'active',
    url: `${base.replace(/\/+$/, '')}/browse/${issue.key}`,
    created: f.created,
    updated: f.updated,
    closed: f.resolutiondate ?? undefined,
    roles: ['assignee'],
    detail: adfText(f.description).replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000) || undefined,
  };
}

/** The token, from an environment variable or a command (a keychain lookup); never from friday.json. */
export function jiraToken(ctx: Ctx, j: JiraConfig): string {
  const env = envValue(ctx, j.tokenEnv ?? 'JIRA_API_TOKEN');
  if (env) return env;
  if (j.tokenCommand?.length) {
    const bin = path.isAbsolute(j.tokenCommand[0]!) ? j.tokenCommand[0]! : findBin(j.tokenCommand[0]!, ctx);
    if (!bin) throw new FridayError(`${j.tokenCommand[0]} (jira.tokenCommand) is not on PATH`);
    const r = spawnSync(bin, j.tokenCommand.slice(1), { encoding: 'utf8', timeout: 30_000, env: ctx.env, windowsHide: true });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
    throw new FridayError('jira.tokenCommand printed no token');
  }
  throw new FridayError(`no Jira token: add ${j.tokenEnv ?? 'JIRA_API_TOKEN'} to ~/.friday/.env, or set jira.tokenCommand`);
}

/** The request for the user's tickets: Cloud's /rest/api/3/search/jql (Basic), Server/DC's /rest/api/2/search (Bearer). */
export function jiraRequest(j: JiraConfig, token: string, days: number): { url: string; headers: Record<string, string> } {
  const jql = j.jql ?? `assignee = currentUser() AND (statusCategory != Done OR updated >= -${days}d) ORDER BY updated DESC`;
  const fields = 'summary,status,issuetype,project,created,updated,resolutiondate,description';
  const cloud = (j.api ?? 'cloud') === 'cloud';
  const base = j.url.replace(/\/+$/, '');
  const qs = `jql=${encodeURIComponent(jql)}&fields=${fields}&maxResults=100`;
  const url = cloud ? `${base}/rest/api/3/search/jql?${qs}` : `${base}/rest/api/2/search?${qs}`;
  const auth = cloud ? `Basic ${Buffer.from(`${j.email ?? ''}:${token}`).toString('base64')}` : `Bearer ${token}`;
  return { url, headers: { Accept: 'application/json', Authorization: auth } };
}

export const jiraFetch: Fetchers['jira'] = async (ctx, cfg, since) => {
  const j = cfg.activity.jira;
  if (!j?.url) return [];
  if ((j.api ?? 'cloud') === 'cloud' && !j.email) throw new FridayError('jira.email is needed for Jira Cloud');
  const days = Math.max(1, Math.ceil((ctx.now().getTime() - since.getTime()) / DAY));
  const req = jiraRequest(j, jiraToken(ctx, j), days);
  const res = await fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new FridayError(`Jira answered ${res.status} ${res.statusText}`);
  const body = (await res.json()) as { issues?: JiraIssue[] };
  return (body.issues ?? []).map((i) => jiraItem(j.url, i)).filter((i): i is Item => !!i);
};

// ---------- command sources ----------

/** A command that prints items as a JSON array or one JSON object per line: {key, title, state, url, ...}. */
export const commandFetch: Fetchers['command'] = (ctx, source) => {
  if (source.tool) {
    // A saved tool: Friday passes its secret and refuses tools that write.
    const r = runTool(ctx, getTool(ctx, source.tool), source.args ?? [], { background: true });
    if (r.error) throw new FridayError(r.error);
    if (r.cut) throw new FridayError(`${source.tool} printed more than its max characters; raise max in its TOOL.md or print less`);
    return parseItems(source.id, r.output);
  }
  if (!source.argv?.length) throw new FridayError('a source needs a tool or an argv');
  const bin = path.isAbsolute(source.argv[0]!) ? source.argv[0]! : findBin(source.argv[0]!, ctx);
  if (!bin) throw new FridayError(`${source.argv[0]} is not on PATH`);
  const r = spawnSync(bin, source.argv.slice(1), { encoding: 'utf8', timeout: 120_000, cwd: ctx.fridayHome, env: { ...ctx.env, FRIDAY_INTERNAL: '1' }, windowsHide: true });
  if (r.status !== 0) throw new FridayError(`exit ${r.status ?? r.signal}`);
  return parseItems(source.id, r.stdout);
};

export function parseItems(source: string, text: string): Item[] {
  const t = text.trim();
  if (!t) return [];
  const raw: unknown[] = t.startsWith('[') ? (JSON.parse(t) as unknown[]) : t.split('\n').filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l) as unknown);
  return raw.flatMap((x) => {
    const o = x as Partial<Item> & { id?: string };
    const id = o.key ?? o.id;
    if (!id || !o.title) return [];
    return [{ ...o, key: `${source}:${id}`, source, kind: o.kind ?? 'item', title: String(o.title), state: String(o.state ?? 'open'), roles: Array.isArray(o.roles) ? o.roles : [] } as Item];
  });
}

// ---------- events and the log ----------

const label = (i: Item) => (i.kind === 'pr' ? `PR ${i.ref ?? ''}`.trim() : i.kind === 'issue' ? `issue ${i.ref ?? ''}`.trim() : (i.ref ?? i.kind));

/** What an item's current state says happened, each with its own time. Ids make them write-once. */
export function eventsOf(i: Item): Array<Event & { id: string }> {
  const out: Array<Event & { id: string }> = [];
  const add = (what: string, at: string | undefined) => {
    if (at) out.push({ id: `${i.key}|${what}`, what, at });
  };
  // Tickets, and items a tool reports without a creation time (a build, a deploy), log each state they reach.
  if (i.source === 'jira' || i.kind === 'ticket' || (i.source !== 'github' && !i.created)) {
    add(`status ${i.state}`, i.updated);
    return out;
  }
  if (i.roles.includes('author') || i.roles.includes('assignee') || i.source !== 'github') add('opened', i.created);
  if (i.state === 'merged') add('merged', i.closed);
  if (i.state === 'closed') add('closed', i.closed);
  if (i.roles.includes('review-requested')) add('review requested', i.updated);
  if (i.roles.includes('reviewer')) add('reviewed', i.updated);
  return out;
}

export function eventLine(i: Item, e: Event): string {
  const where = `[${i.source}${i.scope ? ` · ${i.scope}` : ''}]`;
  const what = e.what.startsWith('status ') ? `${label(i)} ${e.what.replace('status ', 'is ')}` : `${label(i)} ${e.what}`;
  return `${where} ${what}: ${i.title}${i.url ? ` ${i.url}` : ''}`;
}

/** Add lines to a day file, keeping it in time order. */
function addToDay(ctx: Ctx, day: string, lines: string[]): void {
  const file = path.join(activityDir(ctx), `${day}.md`);
  const old = (readText(file) ?? '').split('\n').filter((l) => l.startsWith('- '));
  const all = [...old, ...lines].map((l, n) => ({ l, n })).sort((a, b) => a.l.slice(2, 7).localeCompare(b.l.slice(2, 7)) || a.n - b.n);
  writeText(ctx, file, `# ${day}\n\n${all.map((x) => x.l).join('\n')}\n`);
}

/** Merge items from several queries: one per key, roles combined. */
export function mergeItems(items: Item[]): Record<string, Item> {
  const out: Record<string, Item> = {};
  for (const i of items) {
    const had = out[i.key];
    out[i.key] = had ? { ...had, ...i, roles: [...new Set([...had.roles, ...i.roles])] } : { ...i, roles: [...new Set(i.roles)] };
  }
  return out;
}

export interface PollResult {
  polled: boolean;
  logged: number;
  items: number;
  errors: Record<string, string>;
}

/** Sources that are on: GitHub when turned on, Jira when configured, saved tools and commands in activity.sources. */
export function activitySources(cfg: Config): string[] {
  return [...(cfg.activity.github !== false ? ['github'] : []), ...(cfg.activity.jira?.url ? ['jira'] : []), ...(cfg.activity.sources ?? []).map((s) => s.id)];
}

/** One poll, if due (or forced): fetch, reconcile the snapshot, log what changed. Never calls a model. */
export async function pollActivity(ctx: Ctx, cfg: Config, opts: { force?: boolean; fetchers?: Partial<Fetchers> } = {}): Promise<PollResult> {
  const state = activityState(ctx);
  const now = ctx.now();
  if (!cfg.activity.enabled && !opts.force) return { polled: false, logged: 0, items: Object.keys(state.items).length, errors: state.errors };
  if (!opts.force && state.lastPoll && now.getTime() - Date.parse(state.lastPoll) < cfg.activity.every * 60_000) {
    return { polled: false, logged: 0, items: Object.keys(state.items).length, errors: state.errors };
  }
  const f: Fetchers = { github: githubFetch, jira: jiraFetch, command: commandFetch, ...opts.fetchers };
  const since = new Date(now.getTime() - cfg.activity.days * DAY);
  const rctx: Ctx = runnerCtx(ctx, cfg);
  const fresh: Item[] = [];
  const errors: Record<string, string> = {};
  const keep = (source: string) => fresh.push(...Object.values(state.items).filter((i) => i.source === source));
  const tryOne = async (source: string, get: () => Item[] | Promise<Item[]>) => {
    try {
      fresh.push(...(await get()));
    } catch (e) {
      // A failed source keeps its last known state, so programs don't read "everything closed".
      errors[source] = (e as Error).message;
      keep(source);
    }
  };
  if (cfg.activity.github !== false) await tryOne('github', () => f.github(rctx, cfg, since));
  if (cfg.activity.jira?.url) await tryOne('jira', () => f.jira(rctx, cfg, since));
  for (const s of cfg.activity.sources ?? []) await tryOne(s.id, () => f.command(rctx, s));

  const items = mergeItems(fresh);
  const byDay = new Map<string, string[]>();
  let logged = 0;
  const floor = since.getTime();
  for (const item of Object.values(items)) {
    for (const e of eventsOf(item)) {
      if (state.seen[e.id]) continue;
      const at = new Date(e.at);
      if (Number.isNaN(at.getTime())) continue;
      state.seen[e.id] = e.at;
      // The first poll knows items, not their history: older events are recorded as seen, not logged.
      if (at.getTime() < floor) continue;
      const day = dayKey(at);
      (byDay.get(day) ?? byDay.set(day, []).get(day)!).push(`- ${timeKey(at)} ${eventLine(item, e)}`);
      logged++;
    }
  }
  for (const [day, lines] of byDay) addToDay(ctx, day, lines);
  // Forget event ids after four months, so the file stays small.
  for (const [id, at] of Object.entries(state.seen)) if (now.getTime() - Date.parse(at) > 120 * DAY) delete state.seen[id];
  state.items = items;
  state.errors = errors;
  state.lastPoll = now.toISOString();
  writeText(ctx, statePath(ctx), `${JSON.stringify(state)}\n`);
  if (logged && cfg.git) gitCommit(ctx, `friday: activity, ${logged} event(s)`);
  return { polled: true, logged, items: Object.keys(items).length, errors };
}

/** The log for the last `days` days, oldest first. */
export function activityLines(ctx: Ctx, days: number): string[] {
  const min = dayKey(new Date(ctx.now().getTime() - (days - 1) * DAY));
  const out: string[] = [];
  for (const f of listDir(activityDir(ctx)).filter((x) => /^\d{4}-\d{2}-\d{2}\.md$/.test(x) && x.slice(0, 10) >= min).sort()) {
    const lines = (readText(path.join(activityDir(ctx), f)) ?? '').split('\n').filter((l) => l.startsWith('- '));
    if (lines.length) out.push(`${f.slice(0, 10)}`, ...lines.map((l) => `  ${l}`));
  }
  return out;
}

export function describeActivity(ctx: Ctx, cfg: Config): string[] {
  const s = activityState(ctx);
  const sources = activitySources(cfg);
  if (!sources.length) {
    return [
      title(ctx, 'Activity', 'no sources'),
      '  Friday can keep a log of what happens in your trackers and code hosts, without a model.',
      '  Ask any of your harnesses to make a tool for one, then add it to `activity.sources` in friday.json.',
    ];
  }
  return [
    title(ctx, 'Activity', cfg.activity.enabled ? `on, every ${plural(cfg.activity.every, 'minute')}` : 'off'),
    ...rows(ctx, [
      ['Looks at', sources.join(', ')],
      ['Last look', ago(ctx, s.lastPoll)],
      ['Follows', plural(Object.keys(s.items).length, 'item')],
    ]),
    ...Object.entries(s.errors).map(([src, err]) => `  ! ${src}: ${err}`),
  ];
}
