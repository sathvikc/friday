import type { ModelInfo } from './adapters/types.js';
import path from 'node:path';
import { type Ctx, FridayError, pretty } from './context.js';
import { cacheFile, readText, writeText } from './fsx.js';
import { protectHome } from './home.js';

/**
 * friday.json holds every setting. The user edits it by hand or with `friday config`; both do the same thing,
 * and `friday sync` applies what the tools and the scheduler need to know. SETTINGS below says what each one is.
 */

/** One activity source: a saved tool with its arguments, or a plain command. */
export interface ActivitySource {
  id: string;
  tool?: string;
  args?: string[];
  argv?: string[];
}

export interface Config {
  /** 2: background work runs only on tools the user picked (`upgradeConfig`). */
  version: 1 | 2;
  /** Adapters Friday is installed into, in priority order. */
  harnesses: string[];
  /** Command agents run to reach Friday. Auto-detected when unset. */
  command?: string;
  /** Character caps for always-loaded files. Small caps force curation; curation keeps memory useful. */
  caps: Record<'soul' | 'user' | 'rules' | 'memory', number>;
  /** Recent journal entries inlined into every harness's instructions. */
  recent: { days: number; maxChars: number };
  /** Auto-commit every change in ~/.friday. */
  git: boolean;
  /** Backup sets of files outside ~/.friday, taken before install, uninstall, sync and restore. */
  backups: { keep: number };
  /** Install session hooks into tools that have them (project context at start, capture at end). */
  hooks: boolean;
  /**
   * What the end and pre-compaction hooks keep. `full` (default): that harness's sessions are refreshed
   * in the archive (sessions/, in git), kept by Friday's own policy whatever the tool later deletes.
   * `pointer`: one journal line per session (tool, project, first prompt, transcript). `off`: nothing.
   */
  capture: 'off' | 'pointer' | 'full';
  /**
   * Replace secrets (keys, tokens, passwords) with `[redacted:…]` in everything Friday copies out of a
   * conversation (the archive, saved conversations). Off by default: the tools already hold the same
   * text on this machine. Turn it on before pushing ~/.friday anywhere; the next archive refresh scrubs
   * the files already there, but git history keeps what was committed before.
   */
  scrub: boolean;
  /** Characters of project notes the start hook adds to a session. */
  context: { maxChars: number };
  /** Facts learned per project (facts.ts): sessions that must agree before one is used, and how often a command must repeat to be counted. */
  facts: { confirmAfter: number; repeatSessions: number; failSessions: number };
  /** Tools (ids) whose instruction file holds only the core; the others also get the longer guidance. */
  lean: { harnesses: string[] };
  /**
   * Which sessions Friday reads and keeps: "all", or only those used since a date (2026-12-22), for someone who
   * doesn't want older chats in their memory.
   */
  chats: { since: string };
  /** The background job that distills finished sessions into memory (see job.ts). Off until the user turns it on. */
  job: {
    enabled: boolean;
    /**
     * Who distills, tried in order until one succeeds: `[{ "tool": "copilot", "model": "fusion",
     * "tier": "balance" }, { "tool": "claude", "model": "haiku", "effort": "low" }]`. Unset fields use
     * the tool's own default; `friday harness models` lists what each harness takes. Empty: no model is called, because
     * whose quota it spends is the user's choice.
     */
    runners: Array<{ tool: string; model?: string; effort?: string; tier?: string }>;
    /** How several runners share the work: the first does it and the next steps in when it fails, or they take turns. */
    order: 'in-order' | 'take-turns';
    /** Minutes between runs. */
    every: number;
    /** How far back the first runs reach, in days before `liveFrom`, or "all" for every transcript on disk. */
    backfillDays: number | 'all';
    /** When the job was set up (ISO time). Sessions after it are live and go ahead of the backlog. */
    liveFrom?: string;
    /** Model calls per run and per day, so a backfill spreads over days instead of burning quota. */
    callsPerRun: number;
    callsPerDay: number;
    /** A session counts as finished after this many minutes without changes. */
    idleMinutes: number;
    /** Characters sent per model call; sessions of one project are batched up to it, long ones keep start and end. */
    maxChars: number;
    /** Sessions where the user typed less than this are skipped as trivial. */
    minUserTurns: number;
    minUserChars: number;
    /** PATH captured at install, since schedulers start jobs without the user's shell PATH. */
    path?: string;
  };
  /**
   * The activity log (activity.ts): the user's GitHub and Jira work polled without a model into
   * activity/<day>.md, and the snapshot programs check before they act.
   */
  activity: {
    enabled: boolean;
    /** Minutes between polls (the job runs more often; a poll happens when this much time has passed). */
    every: number;
    /** How far back a poll reads, in days. */
    days: number;
    /**
     * Built-in GitHub through `gh` (its own login); `{ "host": "github.example.com" }` for Enterprise. Off by
     * default: every company has its own mix of systems, so sources are normally tools (see tools.ts).
     */
    github: boolean | { host?: string };
    /**
     * Jira, when set. `api`: "cloud" (default; needs `email`) or "server" (Data Center, personal access token).
     * The token comes from `tokenEnv` (default JIRA_API_TOKEN) or `tokenCommand` (e.g. a keychain lookup),
     * never from this file. `jql` overrides the default (assigned to you, open or updated recently).
     */
    jira?: { url: string; api?: 'cloud' | 'server'; email?: string; tokenEnv?: string; tokenCommand?: string[]; jql?: string };
    /**
     * Where activity comes from: a saved tool (`{ "id": "gitlab", "tool": "gitlab-activity" }`, its secret handled
     * by Friday) or any command (`argv`). Each prints items as JSON lines (key, title, state, kind, url, updated, roles).
     */
    sources: ActivitySource[];
  };
  /**
   * The curator (curator.ts): every `everyDays`, once no session has changed for `idleHours`, it marks
   * agent-made skills, tools and topics unused for `staleDays` as stale, moves those unused for `archiveDays`
   * to archived/ (never deletes; `friday curator restore`), and merges skills that overlap in one model call.
   * `pinned` names are never touched. `runners` overrides job.runners for its one call (a cheaper model).
   */
  curator: {
    enabled: boolean;
    everyDays: number;
    idleHours: number;
    staleDays: number;
    archiveDays: number;
    merge: boolean;
    pinned: string[];
    runners: Array<{ tool: string; model?: string; effort?: string; tier?: string }>;
  };
  /**
   * What `friday update` follows: releases (the newest vX.Y.Z tag, or `main` while there is none), or a branch the
   * user is trying out. `check`: say when there is something newer, looking at most once a day.
   */
  update: { channel: 'release' | 'branch'; branch?: string; check: boolean };
  /** Extra or corrected model facts by tool id (prices on your contract, private models); see models.ts. */
  models?: Record<string, ModelInfo[]>;
  /** Server command registered with each harness's MCP config, by tool id (so sync only re-registers on change). */
  mcp?: Record<string, string[]>;
  /** Harnesses the user picked that aren't on this computer yet: nothing is written for them until they are (presence.ts). */
  waiting: string[];
  /** Harnesses added with --no-mcp: `sync` doesn't add servers there either, until they are added without it. */
  noMcp?: string[];
  /**
   * MCP servers Friday registers in every installed harness besides its own, so they all can do the same things:
   * `{ "browser": ["npx", "-y", "@playwright/mcp@latest"] }`. `friday server add|remove` edits this.
   */
  servers?: Record<string, string[]>;
}

export const DEFAULT_CONFIG: Config = {
  version: 2,
  harnesses: [],
  waiting: [],
  caps: { soul: 3000, user: 2000, rules: 2500, memory: 3000 },
  recent: { days: 3, maxChars: 1500 },
  git: true,
  backups: { keep: 5 },
  hooks: true,
  capture: 'full',
  scrub: false,
  context: { maxChars: 1500 },
  facts: { confirmAfter: 3, repeatSessions: 3, failSessions: 2 },
  lean: { harnesses: ['claude', 'codex'] },
  chats: { since: 'all' },
  job: {
    enabled: false,
    runners: [],
    order: 'in-order',
    every: 15,
    backfillDays: 90,
    callsPerRun: 3,
    callsPerDay: 40,
    idleMinutes: 20,
    maxChars: 60_000,
    minUserTurns: 2,
    minUserChars: 200,
  },
  activity: { enabled: true, every: 60, days: 14, github: false, sources: [] },
  curator: { enabled: true, everyDays: 7, idleHours: 2, staleDays: 60, archiveDays: 120, merge: true, pinned: [], runners: [] },
  update: { channel: 'release', check: true },
};

export function configPath(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'friday.json');
}

// ---------- what each setting is ----------

type Kind = 'on/off' | 'number' | 'text' | 'list' | 'other';

export interface Setting {
  /** The heading `friday config` lists it under. */
  group: string;
  key: string;
  kind: Kind;
  about: string;
  /** The values it takes, when only some make sense. */
  choices?: string[];
  /** The command that edits it, for settings that aren't one value. */
  command?: string;
}

/** Every setting a person would change, as `friday config` lists them. */
export const SETTINGS: Setting[] = [
  { group: 'General', key: 'harnesses', kind: 'list', about: 'The harnesses Friday is in', command: 'friday harness add' },
  { group: 'General', key: 'waiting', kind: 'list', about: "Picked, but not on this computer yet. Friday adds itself once they are", command: 'friday install' },
  { group: 'General', key: 'servers', kind: 'other', about: 'MCP servers every harness gets', command: 'friday server' },
  { group: 'General', key: 'hooks', kind: 'on/off', about: 'Give each session notes about its project, and capture it at the end' },
  { group: 'General', key: 'git', kind: 'on/off', about: 'Keep the history of your memory, so `friday undo` works' },
  { group: 'Your chats', key: 'capture', kind: 'text', choices: ['full', 'pointer', 'off'], about: 'What to keep of a session: its messages, one line pointing at it, or nothing' },
  { group: 'Your chats', key: 'chats.since', kind: 'text', about: 'Chats Friday may read: "all", or only those used since a date like 2026-12-22' },
  { group: 'Your chats', key: 'scrub', kind: 'on/off', about: 'Replace keys, tokens and passwords in copied chats' },
  { group: 'Background learning', key: 'job.enabled', kind: 'on/off', about: 'Learn from finished chats in the background' },
  { group: 'Background learning', key: 'job.runners', kind: 'other', about: 'Harnesses and models that do background work', command: 'friday agent update learning' },
  { group: 'Background learning', key: 'job.order', kind: 'text', choices: ['in-order', 'take-turns'], about: 'How several share it: the next only when the first fails, or taking turns' },
  { group: 'Background learning', key: 'job.every', kind: 'number', about: 'Minutes between background runs' },
  { group: 'Background learning', key: 'job.callsPerDay', kind: 'number', about: 'Most model calls a day' },
  { group: 'Background learning', key: 'job.callsPerRun', kind: 'number', about: 'Most model calls a run' },
  { group: 'Background learning', key: 'job.backfillDays', kind: 'other', about: 'Days of older chats to learn from, or "all"', command: 'friday agent on learning --backfill <days|all>' },
  { group: 'Weekly tidy', key: 'curator.enabled', kind: 'on/off', about: 'Set aside skills, tools and topics nobody uses, once a week' },
  { group: 'Weekly tidy', key: 'curator.staleDays', kind: 'number', about: 'Days unused before one is called stale' },
  { group: 'Weekly tidy', key: 'curator.archiveDays', kind: 'number', about: 'Days unused before one is set aside' },
  { group: 'Trackers and code hosts', key: 'activity.enabled', kind: 'on/off', about: 'Log what happens in your trackers and code hosts' },
  { group: 'Trackers and code hosts', key: 'activity.every', kind: 'number', about: 'Minutes between looks at them' },
  { group: 'Trackers and code hosts', key: 'activity.sources', kind: 'other', about: 'The saved tools or commands that report it', command: 'friday config edit' },
  { group: 'What each chat starts with', key: 'facts.confirmAfter', kind: 'number', about: 'Chats that must show a project fact before it is used' },
  { group: 'What each chat starts with', key: 'recent.days', kind: 'number', about: 'Days of notes every session starts with' },
  { group: 'What each chat starts with', key: 'context.maxChars', kind: 'number', about: 'Characters of project notes a session starts with' },
  { group: 'What each chat starts with', key: 'caps.soul', kind: 'number', about: 'Most characters in SOUL.md' },
  { group: 'What each chat starts with', key: 'caps.user', kind: 'number', about: 'Most characters in USER.md' },
  { group: 'What each chat starts with', key: 'caps.rules', kind: 'number', about: 'Most characters in RULES.md' },
  { group: 'What each chat starts with', key: 'caps.memory', kind: 'number', about: 'Most characters in MEMORY.md' },
  { group: 'What each chat starts with', key: 'lean.harnesses', kind: 'list', about: 'Harnesses that get the short instructions' },
  { group: 'Upkeep', key: 'backups.keep', kind: 'number', about: "Backups to keep of your harnesses' files" },
  { group: 'Upkeep', key: 'update.check', kind: 'on/off', about: 'Say when a new version is out, looking once a day' },
  { group: 'Upkeep', key: 'update.channel', kind: 'text', choices: ['release', 'branch'], about: 'What `friday update` follows', command: 'friday update --branch <name>' },
];

type Tree = Record<string, unknown>;
const isTree = (v: unknown): v is Tree => !!v && typeof v === 'object' && !Array.isArray(v);

export function getSetting(cfg: object, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (isTree(o) ? o[k] : undefined), cfg);
}

function setIn(cfg: Tree, key: string, value: unknown): void {
  const parts = key.split('.');
  const last = parts.pop()!;
  let at = cfg;
  for (const p of parts) at = (isTree(at[p]) ? at[p] : (at[p] = {})) as Tree;
  at[last] = value;
}

/** What's wrong with a value for a setting, in words, or nothing. */
function problemWith(s: Setting, v: unknown): string | undefined {
  if (s.choices && !s.choices.includes(v as string)) return `takes ${s.choices.map((c) => `"${c}"`).join(', ')}`;
  if (s.kind === 'on/off' && typeof v !== 'boolean') return 'takes true or false';
  if (s.kind === 'number' && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) return 'takes a number';
  if (s.kind === 'text' && typeof v !== 'string') return 'takes text';
  if (s.kind === 'list' && !(Array.isArray(v) && v.every((x) => typeof x === 'string'))) return 'takes a list, like ["copilot"]';
  if (s.key === 'chats.since' && v !== 'all' && Number.isNaN(Date.parse(String(v)))) return 'takes "all" or a date like 2026-12-22';
  if (s.key === 'job.runners' && !(Array.isArray(v) && v.every((r) => isTree(r) && typeof r.tool === 'string'))) return 'takes a list, like [{ "tool": "copilot" }]';
  if (s.key === 'job.backfillDays' && v !== 'all' && !(typeof v === 'number' && v >= 0)) return 'takes a number of days or "all"';
  return undefined;
}

/** Turn what was typed after `friday config <key>` into the setting's value. */
export function parseSetting(key: string, raw: string): unknown {
  const s = SETTINGS.find((x) => x.key === key);
  if (!s) throw new FridayError(`No setting "${key}". \`friday config\` lists them.`);
  let v: unknown = raw;
  if (s.kind === 'on/off') v = /^(true|on|yes)$/i.test(raw) ? true : /^(false|off|no)$/i.test(raw) ? false : raw;
  else if (s.kind === 'number') v = raw.trim() === '' ? raw : Number(raw);
  else if (s.kind === 'list') v = raw.split(/[\s,]+/).filter(Boolean);
  else if (s.kind === 'other') {
    try {
      v = JSON.parse(raw);
    } catch {
      /* a plain word, like all */
    }
  }
  const problem = problemWith(s, v);
  if (problem) throw new FridayError(`${key} ${problem.replace('true or false', 'on or off')}, not "${raw}".${s.command ? ` \`${s.command}\` sets it for you.` : ''}`);
  return v;
}

export function setSetting(cfg: Config, key: string, value: unknown): void {
  setIn(cfg as unknown as Tree, key, value);
}

// ---------- reading and writing the file ----------

function parseFile(ctx: Ctx): Tree | null {
  const raw = readText(configPath(ctx));
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!isTree(v)) throw new Error('it should start with {');
    return v;
  } catch (e) {
    throw new FridayError(`${pretty(configPath(ctx), ctx)} isn't valid JSON: ${(e as Error).message}\nFix it with \`friday config edit\`; the usual cause is a missing or extra comma.`);
  }
}

/** Values the user typed that a setting can't take. Friday uses the default for those and says so, rather than stop. */
export function configProblems(ctx: Ctx): string[] {
  const parsed = parseFile(ctx);
  if (!parsed) return [];
  return SETTINGS.flatMap((s) => {
    const v = getSetting(parsed, s.key);
    const problem = v === undefined ? undefined : problemWith(s, v);
    return problem ? [`${s.key} ${problem}, not ${JSON.stringify(v)}, so the default is used: ${JSON.stringify(getSetting(DEFAULT_CONFIG, s.key))}`] : [];
  });
}

export function loadConfig(ctx: Ctx): Config {
  const parsed = parseFile(ctx);
  if (!parsed) throw new FridayError('Friday isn\'t set up yet. Run `friday install` to start.');
  protectHome(ctx); // homes created before this existed get closed on their next use
  for (const s of SETTINGS) {
    const v = getSetting(parsed, s.key);
    if (v !== undefined && problemWith(s, v)) setIn(parsed, s.key, structuredClone(getSetting(DEFAULT_CONFIG, s.key)));
  }
  // Each section on its own, so a file with one key in it keeps the rest of that section's defaults.
  const cfg: Tree = { ...structuredClone(DEFAULT_CONFIG), ...parsed };
  for (const [k, v] of Object.entries(DEFAULT_CONFIG)) if (isTree(v)) cfg[k] = { ...structuredClone(v), ...(isTree(parsed[k]) ? parsed[k] : {}) };
  return cfg as unknown as Config;
}

/** The config when there is one that can be read, for code that must not stop without it. */
export function tryConfig(ctx: Ctx): Config | undefined {
  try {
    return loadConfig(ctx);
  } catch {
    return undefined;
  }
}

const seenFile = (ctx: Ctx) => cacheFile(ctx, 'friday.json');

export function saveConfig(ctx: Ctx, cfg: Config): void {
  const edited = editedByHand(ctx);
  writeText(ctx, configPath(ctx), `${JSON.stringify(cfg, null, 2)}\n`);
  // Unless there's a hand edit still to apply, this is the file as Friday last saw it.
  if (!edited) markApplied(ctx);
}

/** The user changed friday.json since Friday last wrote or applied it. */
export function editedByHand(ctx: Ctx): boolean {
  const seen = readText(path.join(ctx.fridayHome, '.cache', 'friday.json'));
  return seen !== null && seen !== readText(configPath(ctx));
}

/** Remember friday.json as it is now: everything in it has reached the tools and the scheduler. */
export function markApplied(ctx: Ctx): void {
  if (!ctx.dryRun) writeText(ctx, seenFile(ctx), readText(configPath(ctx)) ?? '');
}

/** What was in force when friday.json was last applied, to undo what the user took out of it. */
export function appliedConfig(ctx: Ctx): Partial<Config> {
  try {
    return JSON.parse(readText(path.join(ctx.fridayHome, '.cache', 'friday.json')) ?? '{}') as Partial<Config>;
  } catch {
    return {};
  }
}

/** The day Friday may read chats from, or undefined for all of them. */
export function chatsSince(ctx: Ctx): Date | undefined {
  const since = tryConfig(ctx)?.chats.since ?? 'all';
  return since === 'all' ? undefined : new Date(/^\d{4}-\d{2}-\d{2}$/.test(since) ? `${since}T00:00:00` : since);
}
