import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, pretty, resolvePath } from '../lib/context.js';
import { extractBlock, removeBlock } from '../lib/block.js';
import { expandGlob, readText, removePath, writeText } from '../lib/fsx.js';
import { journalAppend } from './memory.js';
import { importsDir } from '../home/layout.js';
import type { HarnessSpec } from '../harnesses/types.js';

/**
 * `friday harness import`: copy what a tool already knows about the user into ~/.friday/memory/imports/<harness>/.
 * That is the user's own global instructions (with Friday's block taken out) and the tool's local
 * memory store. Copies are searchable by `recall` at once; they are never edited by `forget`, and
 * nothing in the tool is changed. Distilling them into USER, RULES and MEMORY is the background
 * job's work, with the user's approval.
 *
 * Re-running refreshes the copies: a file is rewritten only when its source changed, and copies
 * whose source is gone are removed.
 */

export { importsDir };

/** The file's text without anything Friday wrote into it. Null when nothing of the user's is left. */
function userContent(text: string): string | null {
  const rest = extractBlock(text) ? removeBlock(text) : text;
  return rest.trim() ? rest.trim() : null;
}

/** A stable, flat name for a source file under imports/<harness>/. */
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

export function importFrom(ctx: Ctx, harness: HarnessSpec): ImportReport {
  const report: ImportReport = { tool: harness.id, files: [], removed: [] };
  const dir = path.join(importsDir(ctx), harness.id);
  const keep = new Set<string>();
  for (const spec of harness.import?.files ?? []) {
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
      const body = `<!-- Imported from ${pretty(source, ctx)}. Re-run \`friday harness import\` to refresh. -->\n\n${content}\n`;
      const changed = writeText(ctx, copy, body);
      report.files.push({ source, copy, status: prev === null ? 'new' : changed ? 'updated' : 'same' });
    }
  }
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!keep.has(name) && removePath(ctx, path.join(dir, name))) report.removed.push(path.join(dir, name));
  }
  const n = report.files.filter((f) => f.status !== 'same').length;
  if ((n || report.removed.length) && !ctx.dryRun) {
    journalAppend(ctx, `[friday] imported ${report.files.length} file(s) from ${harness.name} into imports/${harness.id}/`);
  }
  return report;
}
