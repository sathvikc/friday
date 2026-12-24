import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { processAncestors } from '../harnesses/source.js';
import { type Look, lookFor } from '../ui/ui.js';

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
  /** `typed` is there to edit at a real terminal, as if the person had typed it. */
  prompt: (question: string, typed?: string) => Promise<string>;
  /** Color, width and symbols for what's printed (ui.ts). */
  look: Look;
  /** Lists can be picked with the arrow keys: a person at a terminal that reports single keys. */
  keys: boolean;
  /** Write without a newline, for a line that is redrawn; unset when output isn't a terminal. */
  write?: (text: string) => void;
  /** The PATH this command was started with, once a tool found outside it was added to `env.PATH`. */
  startPath?: string;
  /** A line beside the command's output, on stderr: errors and the new-version notice. */
  note: (line: string) => void;
  /** Where the command ran (used to tag notes with the project). */
  cwd: string;
  /** Ancestor process command lines, nearest first (used to detect which tool called Friday). */
  ancestors: () => string[];
  /** Start a command that goes on after this one ends, with its output in `log`. */
  detach: (argv: string[], opts?: { env?: NodeJS.ProcessEnv; log?: string }) => void;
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
  const platform = over.platform ?? process.platform;
  const interactive = over.interactive ?? (!!process.stdin.isTTY && !!process.stdout.isTTY);
  return {
    home,
    env,
    fridayHome,
    platform,
    dryRun: over.dryRun ?? false,
    out: over.out ?? ((line) => process.stdout.write(line + '\n')),
    now: over.now ?? (() => new Date()),
    interactive,
    prompt: over.prompt ?? askTerminal,
    // A caller that takes the output itself (tests, the MCP server) gets it plain.
    look: over.look ?? (over.out ? { color: false } : lookFor(env, process.stdout, platform)),
    keys: over.keys ?? (interactive && !over.prompt && typeof process.stdin.setRawMode === 'function' && env.TERM !== 'dumb'),
    write: over.write ?? (over.out || !process.stdout.isTTY ? undefined : (text) => process.stdout.write(text)),
    note: over.note ?? ((line) => process.stderr.write(line + '\n')),
    cwd: over.cwd ?? process.cwd(),
    ancestors: over.ancestors ?? processAncestors,
    detach: over.detach ?? ((argv, opts) => detach(argv, { env, cwd: home, ...opts })),
  };
}

function detach(argv: string[], opts: { env: NodeJS.ProcessEnv; cwd: string; log?: string }): void {
  const log = opts.log ? fs.openSync(opts.log, 'a') : undefined;
  spawn(argv[0]!, argv.slice(1), { detached: true, windowsHide: true, stdio: ['ignore', log ?? 'ignore', log ?? 'ignore'], cwd: opts.cwd, env: opts.env })
    .on('error', () => {})
    .unref();
  if (log !== undefined) fs.closeSync(log);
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

/** Paths that are only there on some systems, a list for each. */
export type PerOs = { darwin?: string[]; win32?: string[]; linux?: string[] };

export const perOs = (paths: PerOs | undefined, ctx: Ctx): string[] | undefined => paths?.[ctx.platform as 'win32' | 'darwin' | 'linux'];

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

async function askTerminal(question: string, typed = ''): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl-C and a closed terminal end the question; without this the process would just stop answering.
  const gone = new Promise<never>((_resolve, reject) => {
    const cancel = () => reject(new Cancelled());
    rl.once('SIGINT', cancel);
    rl.once('close', cancel);
  });
  gone.catch(() => {});
  try {
    const answer = rl.question(question);
    if (typed && process.stdout.isTTY) rl.write(typed); // there to edit, as if the person had typed it
    return await Promise.race([answer, gone]);
  } finally {
    rl.close();
  }
}

/** The person pressed Ctrl-C at a question, or the terminal went away. */
export class Cancelled extends FridayError {
  constructor() {
    super('Cancelled.');
    this.name = 'Cancelled';
  }
}
