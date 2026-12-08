import path from 'node:path';
import { type Ctx, FridayError } from './context.js';
import { readText, writeText } from './fsx.js';
import { protectHome } from './home.js';

export interface Config {
  version: 1;
  /** Adapters Friday is installed into, in priority order. */
  harnesses: string[];
  /** Command agents run to reach Friday. Auto-detected when unset. */
  command?: string;
  /** Character caps for always-loaded files. Small caps force curation; curation keeps memory useful. */
  caps: Record<'identity' | 'soul' | 'user' | 'rules' | 'memory', number>;
  /** Recent journal entries inlined into every tool's instructions. */
  recent: { days: number; maxChars: number };
  /** Auto-commit every change in ~/.friday. */
  git: boolean;
  /** Backup sets of files outside ~/.friday, taken before install, uninstall, sync and restore. */
  backups: { keep: number };
  /** Install session hooks into tools that have them (project context at start, capture at end). */
  hooks: boolean;
  /**
   * What the end and pre-compaction hooks keep. `full` (default): the whole conversation, verbatim,
   * under conversations/, kept by Friday's own policy whatever the tool later deletes. `pointer`: one
   * journal line per session (tool, project, first prompt, transcript). `off`: nothing.
   */
  capture: 'off' | 'pointer' | 'full';
  /** Characters of project notes the start hook adds to a session. */
  context: { maxChars: number };
  /** The background job that distills finished sessions into memory (see job.ts). */
  job: {
    enabled: boolean;
    /** Tool that runs headless to distill (an adapter id). Default: the first installed tool that can. */
    tool?: string;
    /** Minutes between runs. */
    every: number;
    /** Sessions distilled per run, newest first, so a big backfill spreads out. */
    perRun: number;
    /** A session counts as finished after this many minutes without changes. */
    idleMinutes: number;
    /** Characters of a conversation sent to the model; longer ones keep the start and the end. */
    maxChars: number;
    /** Sessions older than this (ISO time) are left alone. Set at install: back 90 days with import, else now. */
    since?: string;
    /** PATH captured at install, since schedulers start jobs without the user's shell PATH. */
    path?: string;
  };
  /** Server command registered with each tool's MCP config, by tool id (so sync only re-registers on change). */
  mcp?: Record<string, string[]>;
}

export const DEFAULT_CONFIG: Config = {
  version: 1,
  harnesses: [],
  caps: { identity: 600, soul: 2500, user: 2000, rules: 2500, memory: 3000 },
  recent: { days: 3, maxChars: 1500 },
  git: true,
  backups: { keep: 5 },
  hooks: true,
  capture: 'full',
  context: { maxChars: 1500 },
  job: { enabled: true, every: 15, perRun: 5, idleMinutes: 20, maxChars: 60_000 },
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
    job: { ...DEFAULT_CONFIG.job, ...(parsed.job ?? {}) },
    harnesses: parsed.harnesses ?? [],
  };
}

export function saveConfig(ctx: Ctx, cfg: Config): void {
  writeText(ctx, configPath(ctx), JSON.stringify(cfg, null, 2) + '\n');
}
