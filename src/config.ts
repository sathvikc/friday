import type { ModelInfo } from './adapters/types.js';
import path from 'node:path';
import { type Ctx, FridayError } from './context.js';
import { readText, writeText } from './fsx.js';
import { protectHome } from './home.js';

/** One activity source: a saved tool with its arguments, or a plain command. */
export interface ActivitySource {
  id: string;
  tool?: string;
  args?: string[];
  argv?: string[];
}

export interface Config {
  version: 1;
  /** Adapters Friday is installed into, in priority order. */
  harnesses: string[];
  /** Command agents run to reach Friday. Auto-detected when unset. */
  command?: string;
  /** Character caps for always-loaded files. Small caps force curation; curation keeps memory useful. */
  caps: Record<'soul' | 'user' | 'rules' | 'memory', number>;
  /** Recent journal entries inlined into every tool's instructions. */
  recent: { days: number; maxChars: number };
  /** Auto-commit every change in ~/.friday. */
  git: boolean;
  /** Backup sets of files outside ~/.friday, taken before install, uninstall, sync and restore. */
  backups: { keep: number };
  /** Install session hooks into tools that have them (project context at start, capture at end). */
  hooks: boolean;
  /**
   * What the end and pre-compaction hooks keep. `full` (default): that tool's sessions are refreshed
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
  /** The background job that distills finished sessions into memory (see job.ts). */
  job: {
    enabled: boolean;
    /**
     * Who distills, tried in order until one succeeds: `[{ "tool": "copilot", "model": "fusion",
     * "tier": "balance" }, { "tool": "claude", "model": "haiku", "effort": "low" }]`. Unset fields use
     * the tool's own default; `friday models` lists what each tool takes. Empty: every installed tool
     * that can run headless, with its recommended setting.
     */
    runners: Array<{ tool: string; model?: string; effort?: string; tier?: string }>;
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
  /** What `friday update` follows: `release` (default) the newest vX.Y.Z tag, `branch` the branch the clone tracks. */
  update?: { channel: 'release' | 'branch' };
  /** Extra or corrected model facts by tool id (prices on your contract, private models); see models.ts. */
  models?: Record<string, ModelInfo[]>;
  /** Server command registered with each tool's MCP config, by tool id (so sync only re-registers on change). */
  mcp?: Record<string, string[]>;
  /**
   * MCP servers Friday registers in every installed tool besides its own, so they all can do the same things:
   * `{ "browser": ["npx", "-y", "@playwright/mcp@latest"] }`. `friday server add|remove` edits this.
   */
  servers?: Record<string, string[]>;
}

export const DEFAULT_CONFIG: Config = {
  version: 1,
  harnesses: [],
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
  job: {
    enabled: true,
    runners: [],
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
};

export function configPath(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'friday.json');
}

export function loadConfig(ctx: Ctx): Config {
  const raw = readText(configPath(ctx));
  if (raw === null) throw new FridayError(`No Friday home at ${ctx.fridayHome}. Run \`friday init\` first.`);
  protectHome(ctx); // homes created before this existed get closed on their next use
  let parsed: Partial<Config>;
  try {
    parsed = JSON.parse(raw) as Partial<Config>;
  } catch (e) {
    throw new FridayError(`Could not parse ${configPath(ctx)}: ${(e as Error).message}`);
  }
  return {
    ...DEFAULT_CONFIG,
    ...parsed,
    caps: { ...DEFAULT_CONFIG.caps, ...(parsed.caps ?? {}) },
    recent: { ...DEFAULT_CONFIG.recent, ...(parsed.recent ?? {}) },
    backups: { ...DEFAULT_CONFIG.backups, ...(parsed.backups ?? {}) },
    context: { ...DEFAULT_CONFIG.context, ...(parsed.context ?? {}) },
    facts: { ...DEFAULT_CONFIG.facts, ...(parsed.facts ?? {}) },
    lean: { ...DEFAULT_CONFIG.lean, ...(parsed.lean ?? {}) },
    job: migrateJob({ ...DEFAULT_CONFIG.job, ...(parsed.job ?? {}) }),
    activity: { ...DEFAULT_CONFIG.activity, ...(parsed.activity ?? {}) },
    curator: { ...DEFAULT_CONFIG.curator, ...(parsed.curator ?? {}) },
    harnesses: parsed.harnesses ?? [],
  };
}

/** Whether `scrub` is on, for code that runs without a loaded config; false when there is none. */
export function scrubEnabled(ctx: Ctx): boolean {
  try {
    return loadConfig(ctx).scrub === true;
  } catch {
    return false;
  }
}

export function saveConfig(ctx: Ctx, cfg: Config): void {
  writeText(ctx, configPath(ctx), JSON.stringify(cfg, null, 2) + '\n');
}

/** Earlier configs named one `tool` and a `since` cutoff; keep their meaning. */
function migrateJob(job: Config['job'] & { tool?: string; since?: string; perRun?: number }): Config['job'] {
  const { tool, since, perRun, ...rest } = job;
  if (tool && !rest.runners.length) rest.runners = [{ tool }];
  if (since && !rest.liveFrom) {
    rest.liveFrom = since;
    rest.backfillDays = 0;
  }
  void perRun;
  return rest;
}
