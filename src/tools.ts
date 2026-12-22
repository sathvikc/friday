import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Ctx, FridayError } from './context.js';
import { exists, findBin, isDir, listDir, readText, writeText, readJson } from './fsx.js';
import { parseCommand, parseFrontMatter } from './frontmatter.js';
import { scrubSecrets } from './scrub.js';
import { envValue } from './envfile.js';
import { ago, style } from './ui.js';

/**
 * Tools: small scripts the user's agents write once and reuse, in `~/.friday/tools/<name>/`.
 *
 * Friday doesn't ship connectors for GitHub, GitLab, Bitbucket, Jira, Rally or a company's internal
 * apps: every enterprise has its own mix, and some have no tokens at all. Instead an agent explores a
 * system once (skill `friday-create-tool`), then saves a script that returns only what's needed, so the
 * next question costs one call and a few hundred characters instead of pages of raw API output.
 *
 * `TOOL.md` describes the tool in front matter:
 *   description   what it returns and its arguments (shown to every tool's agent)
 *   run           the command, run from the tool's folder: `node pr-threads.mjs`
 *   system        what it talks to (free text: "GitLab", "Argo CD")
 *   auth          token | cookie | cli | none
 *   secretEnv     the name of the token or cookie, set in ~/.friday/.env (read every run) or the environment, or
 *   secretCommand a command that prints it (a keychain lookup); either reaches the script as FRIDAY_SECRET
 *   writes        true if it changes anything; such tools never run in the background
 *   max           characters of output kept (default 6000)
 *
 * Secrets never live in the folder: a tool whose files look like they hold one doesn't run.
 */

export interface Tool {
  name: string;
  dir: string;
  description: string;
  run: string[];
  system?: string;
  auth: 'token' | 'cookie' | 'cli' | 'none';
  secretEnv?: string;
  secretCommand?: string[];
  writes: boolean;
  max: number;
  /** `draft`: built in the background, not tried by the user yet. */
  status?: 'draft';
  notes: string;
}

/** Exit code a tool uses to say its token or session cookie is no longer accepted. */
export const EXIT_AUTH = 3;

export const toolsDir = (ctx: Ctx) => path.join(ctx.fridayHome, 'tools');
const statePath = (ctx: Ctx) => path.join(ctx.fridayHome, '.cache', 'tools.json');
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function parseTool(name: string, dir: string, raw: string): Tool {
  const { opts, body } = parseFrontMatter(raw);
  const auth = (opts.auth ?? 'none').toLowerCase();
  if (!['token', 'cookie', 'cli', 'none'].includes(auth)) throw new FridayError(`tool ${name}: auth must be token, cookie, cli or none`);
  if (!opts.run) throw new FridayError(`tool ${name}: TOOL.md has no \`run:\` line`);
  return {
    name,
    dir,
    description: opts.description ?? '',
    run: parseCommand(opts.run),
    ...(opts.system ? { system: opts.system } : {}),
    auth: auth as Tool['auth'],
    ...(opts.secretEnv ? { secretEnv: opts.secretEnv } : {}),
    ...(opts.secretCommand ? { secretCommand: parseCommand(opts.secretCommand) } : {}),
    writes: /^(true|yes)$/i.test(opts.writes ?? 'false'),
    max: opts.max ? Number(opts.max) : 6000,
    ...(opts.status === 'draft' ? { status: 'draft' as const } : {}),
    notes: body,
  };
}

export function loadTools(ctx: Ctx): Tool[] {
  return listDir(toolsDir(ctx))
    .filter((d) => NAME_RE.test(d) && isDir(path.join(toolsDir(ctx), d)) && exists(path.join(toolsDir(ctx), d, 'TOOL.md')))
    .sort()
    .flatMap((d) => {
      try {
        return [parseTool(d, path.join(toolsDir(ctx), d), readText(path.join(toolsDir(ctx), d, 'TOOL.md')) ?? '')];
      } catch {
        return []; // a broken TOOL.md shows in `friday tool list`, not as a crash elsewhere
      }
    });
}

export function getTool(ctx: Ctx, name: string): Tool {
  const dir = path.join(toolsDir(ctx), name);
  if (!NAME_RE.test(name) || !exists(path.join(dir, 'TOOL.md'))) {
    throw new FridayError(`No tool "${name}". \`friday tool list\` shows them; skill friday-create-tool makes one.`);
  }
  return parseTool(name, dir, readText(path.join(dir, 'TOOL.md')) ?? '');
}

/** Tools the user kept: drafts are left out until approved. */
export const activeTools = (ctx: Ctx) => loadTools(ctx).filter((t) => t.status !== 'draft');

/** Files in the tool's folder that look like they hold a token, cookie or password. */
export function secretsIn(t: Tool): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const f of listDir(dir)) {
      if (f === 'node_modules' || f.startsWith('.git')) continue;
      const p = path.join(dir, f);
      if (isDir(p)) {
        if (depth < 2) walk(p, depth + 1);
        continue;
      }
      let text = readText(p);
      // Where a secret comes from (an env var's name, a keychain command) is fine to keep.
      if (text && f === 'TOOL.md') text = text.replace(/^\s*#?\s*secret(?:Env|Command)\s*:.*$/gm, '');
      if (text && text.length < 512_000 && scrubSecrets(text).count) found.push(path.relative(t.dir, p));
    }
  };
  walk(t.dir, 0);
  return found;
}

function secretFor(ctx: Ctx, t: Tool): string | undefined {
  if (t.secretEnv) {
    const v = envValue(ctx, t.secretEnv);
    if (v) return v;
    if (!t.secretCommand) throw new FridayError(`${t.name} needs ${t.secretEnv} (its ${t.auth === 'cookie' ? 'session cookie' : 'token'}): add it to ~/.friday/.env, no restart needed.`);
  }
  if (t.secretCommand?.length) {
    const bin = path.isAbsolute(t.secretCommand[0]!) ? t.secretCommand[0]! : findBin(t.secretCommand[0]!, ctx);
    if (!bin) throw new FridayError(`${t.name}: ${t.secretCommand[0]} (its secretCommand) is not on PATH`);
    const r = spawnSync(bin, t.secretCommand.slice(1), { encoding: 'utf8', timeout: 30_000, env: ctx.env, windowsHide: true });
    const v = r.status === 0 ? (r.stdout ?? '').trim() : '';
    if (!v) throw new FridayError(`${t.name}: its secretCommand printed nothing (exit ${r.status ?? r.signal}).`);
    return v;
  }
  return undefined;
}

export interface ToolRun {
  code: number;
  output: string;
  cut: number;
  error?: string;
}

/**
 * Run a tool: its own folder as cwd, the secret in FRIDAY_SECRET, output capped at `max` characters.
 * `background` refuses tools that write, so scheduled work stays read-only.
 */
export function runTool(ctx: Ctx, t: Tool, args: string[], opts: { background?: boolean; timeoutMs?: number } = {}): ToolRun {
  if (opts.background && t.writes) throw new FridayError(`${t.name} changes things (writes: true), so it never runs in the background.`);
  if (opts.background && t.status === 'draft') throw new FridayError(`${t.name} is a draft: try it with \`friday tool run ${t.name}\`, then \`friday tool approve ${t.name}\`.`);
  const leaks = secretsIn(t);
  if (leaks.length) {
    throw new FridayError(`${t.name} looks like it holds a secret in ${leaks.join(', ')}. Move it out (secretEnv or secretCommand in TOOL.md) and rotate it: ~/.friday is a git repo.`);
  }
  const secret = secretFor(ctx, t);
  const [cmd, ...rest] = t.run;
  // `node` means the Node running Friday: schedulers and GUI apps start without the user's PATH.
  const bin = cmd === 'node' ? process.execPath : path.isAbsolute(cmd!) ? cmd! : exists(path.join(t.dir, cmd!)) ? path.join(t.dir, cmd!) : findBin(cmd!, ctx);
  if (!bin) throw new FridayError(`${t.name}: ${cmd} is not on PATH`);
  const r = spawnSync(bin, [...rest, ...args], {
    cwd: t.dir,
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 120_000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...ctx.env, ...(secret ? { FRIDAY_SECRET: secret } : {}), FRIDAY_TOOL: t.name },
    windowsHide: true,
  });
  const out = (r.stdout ?? '').replace(/\s+$/, '');
  const err = errorLines(r.stderr ?? '');
  const code = r.status ?? 1;
  const res: ToolRun = { code, output: out.length > t.max ? out.slice(0, t.max) : out, cut: Math.max(0, out.length - t.max) };
  if (r.error) res.error = r.error.message;
  else if (code === EXIT_AUTH) {
    res.error = `${t.system ?? t.name} didn't accept the ${t.auth === 'cookie' ? 'session cookie (sign in again in the browser, then refresh it' : 'token (refresh it'}${t.secretEnv ? ` in ${t.secretEnv} in ~/.friday/.env` : t.secretCommand ? ' where its secretCommand reads it' : ''}).`;
  } else if (code !== 0) res.error = `exit ${code}${err ? `: ${err}` : ''}`;
  recordRun(ctx, t.name, res);
  return res;
}

/** The lines of stderr that say what went wrong: an uncaught error's message, not Node's stack and banner. */
export function errorLines(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() && !/^\s+at\s/.test(l) && !/^Node\.js v\d/.test(l) && !/^[\s{}\[\]^]*$/.test(l));
  const errs = lines.filter((l) => /\b(?:error|failed|denied|not found|HTTP \d{3})\b/i.test(l) && !/^node:internal|^\s*(?:const|throw)\b/.test(l));
  return (errs.length ? [...new Set(errs)].slice(0, 2) : lines.slice(-3)).join('\n').slice(0, 400);
}

function recordRun(ctx: Ctx, name: string, r: ToolRun): void {
  if (ctx.dryRun) return;
  let all: Record<string, { lastRun: string; lastError?: string }> = {};
  try {
    all = JSON.parse(readText(statePath(ctx)) ?? '{}');
  } catch {
    /* start over */
  }
  all[name] = { lastRun: ctx.now().toISOString(), ...(r.error ? { lastError: r.error } : {}) };
  writeText(ctx, statePath(ctx), JSON.stringify(all, null, 2));
}

export function describeTools(ctx: Ctx): string[] {
  const state = readJson<Record<string, { lastRun: string; lastError?: string }>>(statePath(ctx), {});
  const lines: string[] = [];
  for (const d of listDir(toolsDir(ctx)).filter((x) => isDir(path.join(toolsDir(ctx), x))).sort()) {
    const file = path.join(toolsDir(ctx), d, 'TOOL.md');
    if (!exists(file)) continue;
    try {
      const t = parseTool(d, path.dirname(file), readText(file) ?? '');
      const s = state[d];
      const facts = [
        t.status === 'draft' ? 'a draft, waiting for you' : '',
        t.system ? `asks ${t.system}` : '',
        t.auth !== 'none' ? `signs in with a ${t.auth === 'cli' ? 'command' : t.auth}` : '',
        t.writes ? 'can change things' : 'only reads',
        s ? `last used ${ago(ctx, s.lastRun)}` : 'never used',
      ].filter(Boolean);
      lines.push(`  ${style(ctx, 'bold', t.name)}  ${t.description}`, `    ${style(ctx, 'dim', facts.join(', '))}`);
      if (s?.lastError) lines.push(`    ! ${s.lastError.split('\n')[0]}`);
    } catch (e) {
      lines.push(`  ! ${d}: ${(e as Error).message}`);
    }
  }
  return lines;
}

/** The list every tool's agent sees, so it runs a saved tool instead of exploring the API again. */
export function toolsForInstructions(ctx: Ctx, cmd: string, max = 30): string {
  const tools = activeTools(ctx);
  if (!tools.length) return '';
  const lines = tools.slice(0, max).map((t) => `- \`${t.name}\`${t.system ? ` (${t.system})` : ''}: ${t.description}${t.writes ? ' Changes things: run it only when the user asks.' : ''}`);
  if (tools.length > max) lines.push(`- …and ${tools.length - max} more: \`${cmd} tool list\``);
  return lines.join('\n');
}

// ---------- scaffolding ----------

const SCRIPT = (t: { name: string; auth: string }) => `// ${t.name}: one call, only what's needed. Zero dependencies; Node 22+ has fetch.
// Usage: friday tool run ${t.name} <args>
const BASE = 'https://example.internal'; // the system's API root
${t.auth === 'none' || t.auth === 'cli' ? '' : `const secret = process.env.FRIDAY_SECRET; // from secretEnv or secretCommand in TOOL.md; never write it here
`}
async function get(pathname) {
  const res = await fetch(BASE + pathname, {
    redirect: 'manual', // a redirect to a sign-in page means the session ended
    headers: { Accept: 'application/json'${t.auth === 'token' ? ", Authorization: `Bearer ${secret}`" : t.auth === 'cookie' ? ', Cookie: secret' : ''} },
  });
  if (res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) {
    console.error(\`\${pathname}: \${res.status}, sign-in not accepted\`);
    process.exit(${EXIT_AUTH});
  }
  if (!res.ok) throw new Error(\`\${pathname}: HTTP \${res.status}\`);
  return res.json();
}

const [arg] = process.argv.slice(2);
const data = await get(\`/api/things/\${encodeURIComponent(arg ?? '')}\`);
// Print only the fields the question needs: one compact JSON object per line, or short text.
for (const x of data.items ?? []) console.log(JSON.stringify({ key: x.id, title: x.name, state: x.status, url: x.url, updated: x.updatedAt }));
`;

export function scaffoldTool(ctx: Ctx, name: string, o: { description?: string; system?: string; auth?: string; secretEnv?: string }): string {
  if (!NAME_RE.test(name)) throw new FridayError('A tool name is lowercase letters, digits and dashes, like gitlab-mrs.');
  const dir = path.join(toolsDir(ctx), name);
  if (exists(path.join(dir, 'TOOL.md'))) throw new FridayError(`Tool ${name} already exists in ${dir}.`);
  const auth = (o.auth ?? 'none').toLowerCase();
  if (!['token', 'cookie', 'cli', 'none'].includes(auth)) throw new FridayError('--auth is token, cookie, cli or none');
  const secretLine =
    auth === 'token' || auth === 'cookie'
      ? `secretEnv: ${o.secretEnv ?? `${name.toUpperCase().replace(/-/g, '_')}_${auth === 'cookie' ? 'COOKIE' : 'TOKEN'}`}\n# secretCommand: ["security", "find-generic-password", "-s", "${name}", "-w"]   # instead of secretEnv: read it from the keychain\n`
      : '';
  writeText(
    ctx,
    path.join(dir, 'TOOL.md'),
    `---
description: ${o.description ?? 'What it returns, and its arguments.'}
run: node ${name}.mjs
system: ${o.system ?? ''}
auth: ${auth}
${secretLine}writes: false
---
<!-- Notes for the next agent: the endpoints it calls, what each field means, a sample of the output,
     and how an expired sign-in shows. Never paste a token or cookie here. -->
`,
  );
  writeText(ctx, path.join(dir, `${name}.mjs`), SCRIPT({ name, auth }));
  return dir;
}
