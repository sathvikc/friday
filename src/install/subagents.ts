import path from 'node:path';
import { type Ctx, FridayError, resolvePath } from '../lib/context.js';
import { exists, listDir, readText, removePath, writeText } from '../lib/fsx.js';
import { parseFrontMatter } from '../lib/frontmatter.js';
import { SKILL_PREFIX } from '../memory/memory.js';
import type { HarnessSpec } from '../harnesses/types.js';

/**
 * Subagents: specialists the user's AI harness hands part of a session to (a reviewer, a release-notes
 * writer). One file each in ~/.friday/agents/<name>.md, written once and rendered into every harness's
 * own format and folder (`HarnessSpec.agents`). Background agents, which run without the user, are
 * programs (programs.ts), not these.
 *
 *   ---
 *   description: Reviews a change for security problems. Use after code that touches auth.
 *   only: claude, copilot          # optional: just these harnesses
 *   claude.tools: Read, Grep, Glob # optional: any of a tool's own fields, prefixed with its id
 *   copilot.tools: [read, search]
 *   ---
 *   Read the changed files and list risky code with file and line. Don't edit files.
 */

export interface Subagent {
  /** Name as the user wrote it; tools get `friday-<name>`. */
  name: string;
  installed: string;
  description: string;
  only?: string[];
  /** `<harness>.<field>: value` lines: the tool's own front matter, passed through. */
  fields: Record<string, Record<string, string>>;
  body: string;
  file: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
export const agentsDir = (ctx: Ctx) => path.join(ctx.fridayHome, 'agents');
const MARK = 'friday-managed';

export function parseSubagent(file: string, raw: string): Subagent {
  const name = path.basename(file, '.md');
  if (!NAME_RE.test(name)) throw new FridayError(`${file}: name it in lower case with dashes (like fact-checker.md)`);
  const { opts, body } = parseFrontMatter(raw);
  if (!opts.description) throw new FridayError(`${file}: add a description (when the tool should hand this agent work)`);
  if (!body) throw new FridayError(`${file}: write the agent's instructions under the front matter`);
  const fields: Subagent['fields'] = {};
  for (const [k, v] of Object.entries(opts)) {
    const m = /^([\w-]+)\.([\w-]+)$/.exec(k);
    if (m) (fields[m[1]!] ??= {})[m[2]!] = v;
  }
  const only = opts.only ? opts.only.split(/[\s,]+/).filter(Boolean) : undefined;
  return { name, installed: name.startsWith(SKILL_PREFIX) ? name : `${SKILL_PREFIX}${name}`, description: opts.description, only, fields, body, file };
}

/** Every subagent in ~/.friday/agents. A file that can't be read is reported, not fatal. */
export function loadSubagents(ctx: Ctx, onError?: (msg: string) => void): Subagent[] {
  const out: Subagent[] = [];
  for (const f of listDir(agentsDir(ctx)).filter((f) => f.endsWith('.md') && f !== 'README.md').sort()) {
    try {
      out.push(parseSubagent(path.join(agentsDir(ctx), f), readText(path.join(agentsDir(ctx), f)) ?? ''));
    } catch (e) {
      if (!(e instanceof FridayError)) throw e;
      onError?.(e.message);
    }
  }
  return out;
}

const tomlValue = (v: string) => (/^(true|false|-?\d+(\.\d+)?|\[.*\]|".*")$/.test(v) ? v : JSON.stringify(v));
const yamlValue = (v: string) => (/^[\w .,/@()[\]-]*$/.test(v) && !/^[\s[]/.test(v) ? v : /^\[.*\]$/.test(v) ? v : JSON.stringify(v));

/** The file a tool reads for one subagent. */
export function renderSubagent(a: Subagent, harness: HarnessSpec): string {
  const spec = harness.agents!;
  const own = { ...spec.defaults, ...a.fields[harness.id] };
  const note = `${MARK}: edit ~/.friday/agents/${a.name}.md, then run friday sync`;
  if (spec.format === 'toml') {
    const lines = [`# ${note}`, `name = ${JSON.stringify(a.installed)}`, `description = ${JSON.stringify(a.description)}`];
    for (const [k, v] of Object.entries(own)) if (!['name', 'description', 'developer_instructions'].includes(k)) lines.push(`${k} = ${tomlValue(v)}`);
    lines.push(`developer_instructions = """\n${a.body.replace(/\\/g, '\\\\').replace(/"""/g, '""\\"')}\n"""`);
    return `${lines.join('\n')}\n`;
  }
  const front = [...(spec.nameField ? [`name: ${a.installed}`] : []), `description: ${yamlValue(a.description)}`];
  for (const [k, v] of Object.entries(own)) if (!['name', 'description'].includes(k)) front.push(`${k}: ${yamlValue(v)}`);
  return `---\n${front.join('\n')}\n---\n${a.body}\n\n<!-- ${note} -->\n`;
}

const isOurs = (text: string | null) => !!text && text.includes(`${MARK}: edit ~/.friday/agents/`);

export interface SubagentReport {
  dir: string;
  written: string[];
  skipped: string[];
}

/** Write the tool's copy of every subagent meant for it, and remove copies whose source is gone. */
export function installSubagents(ctx: Ctx, harness: HarnessSpec): SubagentReport | undefined {
  if (!harness.agents) return undefined;
  const dir = resolvePath(harness.agents.dir, ctx);
  const want = loadSubagents(ctx).filter((a) => !a.only || a.only.includes(harness.id));
  const report: SubagentReport = { dir, written: [], skipped: [] };
  const keep = new Set<string>();
  for (const a of want) {
    const file = path.join(dir, `${a.installed}${harness.agents.ext}`);
    keep.add(file);
    const existing = readText(file);
    if (existing !== null && !isOurs(existing)) {
      report.skipped.push(a.installed); // the user's own agent with that name: never overwrite it
      continue;
    }
    if (writeText(ctx, file, renderSubagent(a, harness))) report.written.push(a.installed);
  }
  removeSubagents(ctx, harness, keep);
  return report.written.length || report.skipped.length || want.length ? report : undefined;
}

/** Remove Friday's copies in this harness's folder, except `keep`. Returns the files removed. */
export function removeSubagents(ctx: Ctx, harness: HarnessSpec, keep = new Set<string>()): string[] {
  if (!harness.agents) return [];
  const dir = resolvePath(harness.agents.dir, ctx);
  const gone: string[] = [];
  for (const f of listDir(dir)) {
    const file = path.join(dir, f);
    if (!f.startsWith(SKILL_PREFIX) || !f.endsWith(harness.agents.ext) || keep.has(file)) continue;
    if (isOurs(readText(file)) && removePath(ctx, file)) gone.push(file);
  }
  return gone;
}

/** Whether a file is one Friday put in this harness's agents folder. */
export function isOurSubagent(ctx: Ctx, harness: HarnessSpec, file: string): boolean {
  return !!harness.agents && path.dirname(file) === resolvePath(harness.agents.dir, ctx) && isOurs(readText(file));
}

/** Friday's copies in this harness's folder, for `friday files`. */
export function installedSubagents(ctx: Ctx, harness: HarnessSpec): string[] {
  if (!harness.agents) return [];
  const dir = resolvePath(harness.agents.dir, ctx);
  return listDir(dir)
    .filter((f) => f.startsWith(SKILL_PREFIX) && f.endsWith(harness.agents!.ext))
    .map((f) => path.join(dir, f))
    .filter((f) => exists(f) && isOurs(readText(f)));
}
