import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from './context.js';

/**
 * ~/.friday/.env: secrets the user can set or change at any time, without restarting a tool, the MCP
 * server or the scheduled job. It is read fresh on every use (a tool run, a Jira poll), so an edit takes
 * effect on the next run. Where a name is set both here and in the environment, the file wins: the
 * environment is a snapshot from when the process started, the file is what the user changed last.
 * It is in ~/.friday's .gitignore. Further hardening (owner-only mode, refusing to commit it if the
 * ignore line is removed, redacting its values from logs and saved chats) is roadmap R32.
 */

export const envPath = (ctx: Ctx) => path.join(ctx.fridayHome, '.env');

export const ENV_TEMPLATE = `# Secrets for Friday's tools and sources, read fresh on every run: edit and save, nothing to restart.
# One NAME=value per line. A tool names its variable in TOOL.md (secretEnv: NAME); Jira reads JIRA_API_TOKEN.
# Kept out of ~/.friday's git by .gitignore.
# GITLAB_TOKEN=glpat-...
# ARGO_COOKIE="argocd.token=..."
`;

/** Parse dotenv lines: `NAME=value`, `export NAME=value`, quotes, `#` comments, `\n` in double quotes. */
export function parseEnv(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2]!.trim();
    if (v.startsWith('"')) {
      const end = v.lastIndexOf('"');
      v = (end > 0 ? v.slice(1, end) : v.slice(1)).replace(/\\n/g, '\n').replace(/\\"/g, '"');
    } else if (v.startsWith("'")) {
      const end = v.lastIndexOf("'");
      v = end > 0 ? v.slice(1, end) : v.slice(1);
    } else v = v.replace(/\s+#.*$/, '');
    out[m[1]!] = v;
  }
  return out;
}

/** The file's values, read now. A missing or unreadable file is empty. */
export function readEnvFile(ctx: Ctx): Record<string, string> {
  try {
    return parseEnv(fs.readFileSync(envPath(ctx), 'utf8'));
  } catch {
    return {};
  }
}

/** A secret by name: ~/.friday/.env first (it can change at runtime), then the process environment. */
export function envValue(ctx: Ctx, name: string): string | undefined {
  const v = readEnvFile(ctx)[name]?.trim() || ctx.env[name]?.trim();
  return v || undefined;
}

/** Create the file if missing, and make sure ~/.friday's .gitignore (older homes included) names it. */
export function ensureEnvFile(ctx: Ctx): boolean {
  if (ctx.dryRun) return false;
  const ignore = path.join(ctx.fridayHome, '.gitignore');
  try {
    const raw = fs.readFileSync(ignore, 'utf8');
    if (!/^\/?\.env$/m.test(raw)) fs.writeFileSync(ignore, `.env\n${raw}`);
  } catch {
    /* init writes it */
  }
  if (fs.existsSync(envPath(ctx))) return false;
  fs.mkdirSync(ctx.fridayHome, { recursive: true });
  fs.writeFileSync(envPath(ctx), ENV_TEMPLATE);
  return true;
}
