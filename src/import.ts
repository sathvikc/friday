import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, pretty, resolvePath } from './context.js';
import { extractBlock, removeBlock } from './block.js';
import { readText, removePath, writeText } from './fsx.js';
import { journalAppend } from './memory.js';
import type { AdapterSpec } from './adapters/types.js';

/**
 * `friday import`: copy what a tool already knows about the user into ~/.friday/imports/<tool>/.
 * That is the user's own global instructions (with Friday's block taken out) and the tool's local
 * memory store. Copies are searchable by `recall` at once; they are never edited by `forget`, and
 * nothing in the tool is changed. Distilling them into USER, RULES and MEMORY is the background
 * job's work, with the user's approval.
 *
 * Re-running refreshes the copies: a file is rewritten only when its source changed, and copies
 * whose source is gone are removed.
 */

export function importsDir(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'imports');
}

/** Expand `*` (within one path segment) and `**` (any depth) in an absolute pattern. Files only. */
export function expandGlob(pattern: string): string[] {
  const parts = pattern.split(/[\\/]/);
  const first = parts.findIndex((p) => p.includes('*'));
  if (first === -1) return fs.existsSync(pattern) && fs.statSync(pattern).isFile() ? [pattern] : [];
  const root = parts.slice(0, first).join(path.sep) || path.sep;
  const out: string[] = [];
  const segRe = (seg: string) => new RegExp(`^${seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  const walk = (dir: string, rest: string[], depth: number): void => {
    if (depth > 12) return;
    const [seg, ...tail] = rest;
    if (seg === undefined) return;
    let names: string[];
    try {
      names = fs.readdirSync(dir).sort();
    } catch {
      return;
    }
    if (seg === '**') {
      walk(dir, tail, depth + 1); // zero directories
      for (const n of names) {
        const p = path.join(dir, n);
        if (isDir(p)) walk(p, rest, depth + 1);
      }
      return;
    }
    const re = segRe(seg);
    for (const n of names) {
      if (!re.test(n)) continue;
      const p = path.join(dir, n);
      if (tail.length) {
        if (isDir(p)) walk(p, tail, depth + 1);
      } else if (isFile(p)) out.push(p);
    }
  };
  walk(root, parts.slice(first), 0);
  return [...new Set(out)];
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The file's text without anything Friday wrote into it. Null when nothing of the user's is left. */
function userContent(text: string): string | null {
  const rest = extractBlock(text) ? removeBlock(text) : text;
  return rest.trim() ? rest.trim() : null;
}

/** A stable, flat name for a source file under imports/<tool>/. */
function copyName(ctx: Ctx, file: string): string {
  const rel = path.relative(ctx.home, file);
  const base = rel.startsWith('..') ? file : rel;
  return `${base.replace(/^[\\/]+/, '').replace(/[\\/:]+/g, '__').replace(/[^\w.-]/g, '_').replace(/\.md$/i, '')}.md`;
}

export interface ImportReport {
  tool: string;
  files: Array<{ source: string; copy: string; status: 'new' | 'updated' | 'same' }>;
  removed: string[];
}

export function importFrom(ctx: Ctx, adapter: AdapterSpec): ImportReport {
  const report: ImportReport = { tool: adapter.id, files: [], removed: [] };
  const dir = path.join(importsDir(ctx), adapter.id);
  const keep = new Set<string>();
  for (const spec of adapter.import?.files ?? []) {
    for (const source of expandGlob(resolvePath(spec, ctx))) {
      // Friday's own files (friday.md, friday.instructions.md) are what it renders, not what the user knows.
      if (/^friday[.-]/i.test(path.basename(source))) continue;
      const text = readText(source);
      const content = text && userContent(text);
      if (!content) continue;
      const name = copyName(ctx, source);
      if (keep.has(name)) continue;
      keep.add(name);
      const copy = path.join(dir, name);
      const prev = readText(copy);
      const body = `<!-- Imported from ${pretty(source, ctx)}. Re-run \`friday import\` to refresh. -->\n\n${content}\n`;
      const changed = writeText(ctx, copy, body);
      report.files.push({ source, copy, status: prev === null ? 'new' : changed ? 'updated' : 'same' });
    }
  }
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!keep.has(name) && removePath(ctx, path.join(dir, name))) report.removed.push(path.join(dir, name));
  }
  const n = report.files.filter((f) => f.status !== 'same').length;
  if ((n || report.removed.length) && !ctx.dryRun) {
    journalAppend(ctx, `[friday] imported ${report.files.length} file(s) from ${adapter.name} into imports/${adapter.id}/`);
  }
  return report;
}
