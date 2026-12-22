import path from 'node:path';
import { type Ctx, type FileChange, pretty, resolvePath } from './context.js';
import type { AdapterSpec } from './adapters/types.js';
import { instructionTarget } from './instructions.js';

/**
 * What `friday sync` changed in each tool, grouped by kind (instructions, skills, hooks, subagents, sandbox), and
 * `--diff`'s line changes. Built from the files Friday recorded writing (Ctx.changes), so it shows what really
 * changed, not what was checked.
 */

/** Lines compared at most (old × new); past it, only the counts are shown. */
const DIFF_CELLS = 4_000_000;

const lines = (t: string | null) => (t === null || t === '' ? [] : t.replace(/\n$/, '').split('\n'));

/** A line diff by longest common subsequence: each line kept (' '), removed ('-') or added ('+'), in order. */
export function lineDiff(before: string | null, after: string | null): Array<[' ' | '-' | '+', string]> | null {
  const a = lines(before);
  const b = lines(after);
  if (a.length * b.length > DIFF_CELLS) return null;
  // Trim the common head and tail first: most edits are small.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const n = x.length;
  const m = y.length;
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const mid: Array<[' ' | '-' | '+', string]> = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      mid.push([' ', x[i]!]);
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) mid.push(['+', y[j++]!]);
    else mid.push(['-', x[i++]!]);
  }
  return [...a.slice(0, head).map((l) => [' ', l] as [' ', string]), ...mid, ...a.slice(a.length - tail).map((l) => [' ', l] as [' ', string])];
}

/** Lines added and removed. */
export function counts(c: FileChange): { added: number; removed: number } {
  const d = lineDiff(c.before, c.after);
  if (!d) return { added: lines(c.after).length, removed: lines(c.before).length };
  return { added: d.filter(([k]) => k === '+').length, removed: d.filter(([k]) => k === '-').length };
}

/** The changed lines with `context` unchanged lines around each run, `@@` between runs. */
export function hunks(c: FileChange, context = 2): string[] {
  const d = lineDiff(c.before, c.after);
  if (!d) return [`  (too large to show: ${lines(c.before).length} lines before, ${lines(c.after).length} after)`];
  const keep = new Set<number>();
  d.forEach(([k], i) => {
    if (k !== ' ') for (let x = i - context; x <= i + context; x++) keep.add(x);
  });
  const out: string[] = [];
  let last = -2;
  d.forEach(([k, t], i) => {
    if (!keep.has(i)) return;
    if (i !== last + 1 && out.length) out.push('  @@');
    out.push(`  ${k} ${t}`);
    last = i;
  });
  return out;
}

type Kind = 'instructions' | 'skills' | 'hooks' | 'subagents' | 'sandbox' | 'other';

const inside = (file: string, dir: string) => file === dir || file.startsWith(dir + path.sep);

function kindOf(ctx: Ctx, adapter: AdapterSpec, file: string): { kind: Kind; root?: string } {
  if (file === instructionTarget(ctx, adapter) || file === resolvePath(adapter.instructions.path, ctx)) return { kind: 'instructions' };
  if (adapter.skills && inside(file, resolvePath(adapter.skills.dir, ctx))) return { kind: 'skills', root: resolvePath(adapter.skills.dir, ctx) };
  if (adapter.hooks && file === resolvePath(adapter.hooks.file, ctx)) return { kind: 'hooks' };
  if (adapter.agents && inside(file, resolvePath(adapter.agents.dir, ctx))) return { kind: 'subagents', root: resolvePath(adapter.agents.dir, ctx) };
  if (adapter.sandbox && file === resolvePath(adapter.sandbox.config, ctx)) return { kind: 'sandbox' };
  return { kind: 'other' };
}

const signed = (c: FileChange) => {
  if (c.dir) return 'removed';
  if (c.before === null) return `new, ${lines(c.after).length} lines`;
  if (c.after === null) return 'removed';
  const { added, removed } = counts(c);
  return `+${added} −${removed}`;
};

/**
 * One tool's changes, a line per kind: files with their line counts, skills and subagents by name and what
 * happened to each. With `diff`, the changed lines of each file follow.
 */
export function describeChanges(ctx: Ctx, adapter: AdapterSpec, changes: FileChange[], opts: { diff?: boolean } = {}): string[] {
  const out: string[] = [];
  const by = new Map<Kind, Array<FileChange & { root?: string }>>();
  for (const c of changes) {
    const { kind, root } = kindOf(ctx, adapter, c.path);
    if (kind === 'other') continue;
    if (path.basename(c.path) === '.friday-managed') continue; // Friday's own marker, not content
    (by.get(kind) ?? by.set(kind, []).get(kind)!).push({ ...c, root });
  }
  const label = (k: string) => `  ${k.padEnd(13)}`;
  for (const kind of ['instructions', 'hooks', 'sandbox'] as const) {
    for (const c of by.get(kind) ?? []) out.push(`${label(kind)}${pretty(c.path, ctx)} (${signed(c)})`);
  }
  for (const kind of ['skills', 'subagents'] as const) {
    const list = by.get(kind);
    if (!list?.length) continue;
    const items = new Map<string, FileChange[]>();
    for (const c of list) {
      const name = path.relative(c.root!, c.path).split(path.sep)[0]!;
      (items.get(name) ?? items.set(name, []).get(name)!).push(c);
    }
    const what = [...items].map(([name, cs]) => {
      if (cs.some((c) => c.after === null && (c.dir || path.relative(list[0]!.root!, c.path) === name))) return `${name} removed`;
      if (cs.every((c) => c.before === null)) return `${name} added`;
      return `${name} updated`;
    });
    out.push(`${label(kind)}${pretty(list[0]!.root!, ctx)}: ${what.join(', ')}`);
  }
  if (opts.diff) {
    for (const kind of ['instructions', 'hooks', 'sandbox', 'skills', 'subagents'] as const) {
      for (const c of by.get(kind) ?? []) {
        if (c.dir) continue;
        out.push(`  --- ${pretty(c.path, ctx)}`);
        out.push(...hunks(c));
      }
    }
  }
  return out;
}
