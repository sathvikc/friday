import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from './context.js';
import { loadHarnesses } from './harnesses/registry.js';
import type { HarnessSpec } from './harnesses/types.js';

/**
 * Work out which tool is calling Friday, so agents never have to say (`--from` is only an override).
 *
 * Order:
 * 1. Explicit: `--from` or FRIDAY_SOURCE.
 * 2. Process tree: the nearest ancestor that is a known tool. This beats env vars because env vars
 *    are inherited: Codex started from Claude Code still carries AI_AGENT=claude-code…
 * 3. Env markers the tools set for the commands they run.
 * 4. Otherwise the user typed it: "cli".
 */
export interface Source {
  tool: string;
  model?: string;
  project?: string;
}

/** Ancestor command lines, nearest first. Unix: one `ps` call. Windows: env markers only (a process query costs ~1s). */
export function processAncestors(): string[] {
  if (process.platform === 'win32') return [];
  try {
    const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 });
    const procs = new Map<number, { ppid: number; args: string }>();
    for (const line of out.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (m) procs.set(Number(m[1]), { ppid: Number(m[2]), args: m[3]! });
    }
    const chain: string[] = [];
    let pid = process.ppid;
    for (let i = 0; i < 40 && pid > 1; i++) {
      const p = procs.get(pid);
      if (!p) break;
      chain.push(p.args);
      pid = p.ppid;
    }
    return chain;
  } catch {
    return [];
  }
}

const TOOL_PATTERNS: Array<[string, RegExp]> = [
  ['devin', /(^|[/\\])(devin|Devin|Windsurf)(\.exe|\.app)?$/],
  ['codex', /(^|[/\\])codex(-[a-z0-9_-]+)?(\.exe|\.js)?$/],
  ['copilot', /(^|[/\\])(copilot(-[a-z0-9_-]+)?(\.exe|\.js)?|GitHub Copilot(\.app|\.exe)?)$/],
  ['claude', /(^|[/\\])claude(\.exe)?$/],
  ['vscode', /(^|[/\\])(code|code-insiders|Code|Code Helper.*|Code - Insiders.*|Visual Studio Code.*)(\.exe)?$/],
];

/** Match one ancestor command line against known tools by its first two tokens (handles `node …/codex.js`). */
export function toolFromCommand(args: string): string | null {
  // npm-installed CLIs run as `node …/node_modules/<package>/…`.
  if (args.includes('@anthropic-ai/claude-code')) return 'claude';
  if (args.includes('@openai/codex')) return 'codex';
  if (args.includes('@github/copilot')) return 'copilot';
  // App bundles with spaces in their names split across tokens; match them on the whole line.
  if (/[/\\]GitHub Copilot(\.app[/\\]|\.exe|$)/.test(args)) return 'copilot';
  const tokens = args.match(/"[^"]+"|\S+/g)?.slice(0, 2).map((t) => t.replace(/^"|"$/g, '')) ?? [];
  for (const token of tokens) {
    if (token === 'node' || /[/\\]node(\.exe)?$/.test(token)) continue;
    for (const [tool, re] of TOOL_PATTERNS) {
      if (re.test(token)) return tool;
    }
    // VS Code helpers run as "/…/Code Helper (Plugin)", which splits on spaces; check the whole line.
    if (/Visual Studio Code|[/\\]Code Helper|[/\\]Code - Insiders/.test(args)) return 'vscode';
  }
  return null;
}

/** Env markers, most specific first. */
export function toolFromEnv(env: NodeJS.ProcessEnv): string | null {
  if (env.CODEX_THREAD_ID || env.CODEX_SANDBOX || env.CODEX_SANDBOX_NETWORK_DISABLED || env.CODEX_MANAGED_BY_NPM) return 'codex';
  if (env.WINDSURF_CASCADE_TERMINAL || env.DEVIN_PROJECT_DIR) return 'devin';
  if (env.COPILOT_AGENT_SESSION_ID || env.COPILOT_CLI || env.COPILOT_CLI_VERSION) return 'copilot';
  if (env.CLAUDECODE === '1') return 'claude';
  const agent = (env.AI_AGENT ?? '').toLowerCase();
  if (agent) {
    for (const [prefix, tool] of [['claude', 'claude'], ['devin', 'devin'], ['codex', 'codex'], ['copilot', 'copilot'], ['github', 'copilot']] as const) {
      if (agent.startsWith(prefix)) return tool;
    }
    return agent.split(/[_\s]/)[0] || null;
  }
  if (env.TERM_PROGRAM === 'vscode') return 'vscode';
  return null;
}

function modelFromEnv(tool: string, env: NodeJS.ProcessEnv): string | undefined {
  const byTool: Record<string, string | undefined> = {
    devin: env.DEVIN_MODEL,
    claude: env.ANTHROPIC_MODEL,
    codex: env.CODEX_MODEL,
    copilot: env.COPILOT_MODEL,
  };
  return byTool[tool]?.trim() || undefined;
}

export interface ProjectInfo {
  /** The key memory is filed under: the repo's remote as `owner/repo` (path after the host), else the main checkout's folder name, else the folder's. */
  name: string;
  /** What Friday called it before remotes were used (the checkout's folder name), for notes written then. */
  legacy?: string;
}

const isRemote = (url: string) => /^[a-z][\w+.-]*:\/\//i.test(url) ? !/^file:/i.test(url) : /^[^/\\]+:/.test(url) && !/^[a-z]:[\\/]/i.test(url);

/**
 * A remote URL as `path after the host`, lower case: `git@github.com:Acme/API.git`,
 * `https://token@github.com/acme/api/` and `ssh://git@github.com:22/acme/api` all give `acme/api`.
 * Credentials and ports are dropped. Azure DevOps' `_git` and `v3` segments are left out. A local path
 * or `file:` remote is not a remote here.
 */
export function remoteKey(url: string): string | undefined {
  const u = url.trim();
  if (!u || !isRemote(u)) return undefined;
  let p: string;
  const scp = /^(?:[^@/]+@)?[^:/]+:(.+)$/.exec(u);
  if (!/:\/\//.test(u) && scp) p = scp[1]!;
  else {
    try {
      p = new URL(u).pathname;
    } catch {
      return undefined;
    }
  }
  const parts = decodeURIComponent(p)
    .replace(/\.git\/?$/i, '')
    .split('/')
    .filter((x) => x && x !== '_git')
    .map((x) => x.toLowerCase());
  if (parts[0] === 'v3' && parts.length > 3) parts.shift();
  return parts.length ? parts.join('/') : undefined;
}

/** `[remote "x"] url = …` from a git config file. */
function remotes(config: string): Map<string, string> {
  const out = new Map<string, string>();
  let remote: string | undefined;
  for (const raw of config.split(/\r?\n/)) {
    const l = raw.trim();
    const sec = /^\[\s*([^\]\s"]+)(?:\s+"([^"]*)")?\s*\]$/.exec(l);
    if (sec) {
      remote = sec[1]!.toLowerCase() === 'remote' ? sec[2] : undefined;
      continue;
    }
    const kv = /^url\s*=\s*(.+)$/i.exec(l);
    if (remote !== undefined && kv && !out.has(remote)) out.set(remote, kv[1]!.replace(/^"|"$/g, ''));
  }
  return out;
}

/**
 * Which project a directory belongs to: its repo, read from git's own files (no git process, so hooks stay fast).
 * One repo gets one key however it is checked out: every clone, worktree and fork of it shares memory.
 * - `upstream` remote first: a fork is worked on as the project it forks, so its facts, commands and
 *   conventions are the upstream's.
 * - then `origin`, then the only remote there is.
 * - no remote: the main checkout's folder name, so a linked worktree shares its clone's notes.
 * - no repo: the folder's own name, so work that isn't in git has a project too.
 */
export function projectInfo(cwd: string, home: string): ProjectInfo | undefined {
  let dir = path.resolve(cwd);
  for (let i = 0; i < 40; i++) {
    if (dir === home) break;
    const dotGit = path.join(dir, '.git');
    if (fs.existsSync(dotGit)) {
      const legacy = path.basename(dir);
      let gitDir = dotGit;
      let main = dir;
      try {
        if (fs.statSync(dotGit).isFile()) {
          const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
          if (m) gitDir = path.resolve(dir, m[1]!.trim());
        }
        const common = fs.existsSync(path.join(gitDir, 'commondir')) ? path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()) : gitDir;
        if (common !== dotGit && path.basename(common) === '.git') main = path.dirname(common);
        const r = remotes(fs.existsSync(path.join(common, 'config')) ? fs.readFileSync(path.join(common, 'config'), 'utf8') : '');
        const url = r.get('upstream') ?? r.get('origin') ?? (r.size === 1 ? [...r.values()][0] : undefined);
        const key = url ? remoteKey(url) : undefined;
        if (key) return { name: key, legacy };
      } catch {
        // Unreadable git files: fall back to the folder.
      }
      return { name: path.basename(main), legacy };
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Not a repo: the folder itself, when it is one of the user's (not the system's, or a temporary one).
  const at = path.resolve(cwd);
  return at.startsWith(path.resolve(home) + path.sep) ? { name: path.basename(at) } : undefined;
}

/** The key the directory's notes are filed under (see `projectInfo`). */
export function projectName(cwd: string, home: string): string | undefined {
  return projectInfo(cwd, home)?.name;
}

/** Every name a project's notes may carry: its key, then the folder name used before remotes were. */
export function projectNames(info: ProjectInfo | undefined): string[] {
  if (!info) return [];
  return [...new Set([info.name, info.legacy].filter((x): x is string => !!x))];
}

/** Harnesses known only by their entry: the command they are started with, or the variable they set. */
function toolFromHarnesses(harnesses: HarnessSpec[], args: string | null, env: NodeJS.ProcessEnv): string | null {
  if (args === null) return harnesses.find((a) => a.detect.env && env[a.detect.env])?.id ?? null;
  const [first = '', second = ''] = (args.match(/"[^"]+"|\S+/g) ?? []).slice(0, 2).map((t) => path.basename(t.replace(/^"|"$/g, '').replace(/\\/g, '/')).replace(/\.(exe|js|mjs|cjs)$/, ''));
  const name = /^(node|bun)$/.test(first) ? second : first;
  return harnesses.find((a) => a.detect.bins?.includes(name))?.id ?? null;
}

function harnessesOf(ctx: Ctx): HarnessSpec[] {
  try {
    return loadHarnesses(ctx);
  } catch {
    return []; // a harness file that can't be read never stops a note from being saved
  }
}

export function detectSource(ctx: Ctx, explicit?: string): Source {
  const project = projectName(ctx.cwd, ctx.home);
  const named = explicit || ctx.env.FRIDAY_SOURCE;
  let tool = named || null;
  if (!tool) {
    const harnesses = harnessesOf(ctx);
    for (const args of ctx.ancestors()) {
      tool = toolFromCommand(args) ?? toolFromHarnesses(harnesses, args, ctx.env);
      if (tool) break;
    }
    const env = tool ? null : toolFromEnv(ctx.env);
    // A terminal inside an editor says so too; the harness running in it is the better answer.
    tool ??= (!env || env === 'vscode' ? toolFromHarnesses(harnesses, null, ctx.env) : null) ?? env;
  }
  tool ??= 'cli';
  return { tool, model: modelFromEnv(tool, ctx.env), project };
}

/** How a source is written in the journal: `[devin/opus · ledger-api]`. */
export function formatSource(s: Source): string {
  const who = s.model ? `${s.tool}/${s.model}` : s.tool;
  return `[${s.project ? `${who} · ${s.project}` : who}]`;
}
