import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from './context.js';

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

/** Name of the git repo (or folder) the command ran in, so recall can say where a note came from. */
export function projectName(cwd: string, home: string): string | undefined {
  let dir = path.resolve(cwd);
  for (let i = 0; i < 40; i++) {
    if (dir === home) return undefined;
    if (fs.existsSync(path.join(dir, '.git'))) return path.basename(dir);
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
  return undefined;
}

export function detectSource(ctx: Ctx, explicit?: string): Source {
  const project = projectName(ctx.cwd, ctx.home);
  const named = explicit || ctx.env.FRIDAY_SOURCE;
  let tool = named || null;
  if (!tool) {
    for (const args of ctx.ancestors()) {
      tool = toolFromCommand(args);
      if (tool) break;
    }
  }
  tool ??= toolFromEnv(ctx.env) ?? 'cli';
  return { tool, model: modelFromEnv(tool, ctx.env), project };
}

/** How a source is written in the journal: `[devin/opus · ledger-api]`. */
export function formatSource(s: Source): string {
  const who = s.model ? `${s.tool}/${s.model}` : s.tool;
  return `[${s.project ? `${who} · ${s.project}` : who}]`;
}
