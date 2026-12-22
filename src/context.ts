import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { processAncestors } from './source.js';

/** Everything that touches the outside world goes through Ctx, so tests can run against a fake home. */
export interface Ctx {
  home: string;
  fridayHome: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  dryRun: boolean;
  out: (line: string) => void;
  now: () => Date;
  /** True when a person is at the terminal (enables pickers and prompts). */
  interactive: boolean;
  prompt: (question: string) => Promise<string>;
  /** Where the command ran (used to tag notes with the project). */
  cwd: string;
  /** Ancestor process command lines, nearest first (used to detect which tool called Friday). */
  ancestors: () => string[];
  /** When set, every file Friday writes or removes is recorded here (before and after), for `sync` and `diff`. */
  changes?: FileChange[];
}

/** One file Friday changed: null `before` is a new file, null `after` a removed one; `dir` marks a removed folder. */
export interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
  dir?: boolean;
}

export function createCtx(over: Partial<Ctx> = {}): Ctx {
  const env = over.env ?? process.env;
  const home = over.home ?? os.homedir();
  const fridayHome =
    over.fridayHome ?? (env.FRIDAY_HOME ? path.resolve(expandHome(env.FRIDAY_HOME, home)) : path.join(home, '.friday'));
  return {
    home,
    env,
    fridayHome,
    platform: over.platform ?? process.platform,
    dryRun: over.dryRun ?? false,
    out: over.out ?? ((line) => process.stdout.write(line + '\n')),
    now: over.now ?? (() => new Date()),
    interactive: over.interactive ?? (!!process.stdin.isTTY && !!process.stdout.isTTY),
    prompt: over.prompt ?? askTerminal,
    cwd: over.cwd ?? process.cwd(),
    ancestors: over.ancestors ?? processAncestors,
  };
}

function expandHome(p: string, home: string): string {
  if (p === '~') return home;
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(home, p.slice(2));
  return p;
}

/** A path that can differ per OS. Supports `~`, `${VAR}` and `${VAR:-default}`. */
export type PathSpec = string | { default: string; win32?: string; darwin?: string; linux?: string };

export function resolvePath(spec: PathSpec, ctx: Ctx): string {
  let raw: string;
  if (typeof spec === 'string') raw = spec;
  else {
    const key = ctx.platform as 'win32' | 'darwin' | 'linux';
    raw = spec[key] ?? spec.default;
  }
  const withVars = raw.replace(/\$\{([A-Za-z0-9_]+)(?::-([^}]*))?\}/g, (_m, name: string, def?: string) => {
    const v = ctx.env[name];
    return v && v.length > 0 ? v : (def ?? '');
  });
  return path.resolve(expandHome(withVars, ctx.home));
}

/** Show paths relative to home for readable output. */
export function pretty(p: string, ctx: Ctx): string {
  const rel = path.relative(ctx.home, p);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? `~/${rel.split(path.sep).join('/')}` : p;
}

export class FridayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FridayError';
  }
}

async function askTerminal(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}
