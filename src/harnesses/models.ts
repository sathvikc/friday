import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Ctx } from '../lib/context.js';
import type { Config } from '../home/config.js';
import { findBin, readText, writeText } from '../lib/fsx.js';
import type { HarnessSpec, ModelInfo } from './types.js';
import { style, table } from '../ui/ui.js';

/**
 * The models each harness can run, so the user can pick who does background work and with what: context
 * window, effort levels, routing tiers and, when known, price. Three layers, later ones win per field:
 *
 * 1. what Friday ships in the harness (`models.known`: aliases, routers, list prices);
 * 2. what the tool's own CLI lists (`models.discover`), cached for a day, since catalogs change monthly;
 * 3. the user's `models` in friday.json, for prices on their contract or models only they can see.
 */

const DAY = 86_400_000;

interface Cache {
  [tool: string]: { at: number; models: ModelInfo[] };
}

function cachePath(ctx: Ctx): string {
  return path.join(ctx.fridayHome, '.cache', 'models.json');
}

/** Read a catalog from the tool's CLI output. Unknown or broken output gives nothing, never an error. */
export function parseCatalog(format: string, text: string): ModelInfo[] {
  try {
    if (format === 'codex-catalog') {
      const raw = JSON.parse(text.slice(text.indexOf('{'))) as { models?: Array<Record<string, unknown>> };
      return (raw.models ?? [])
        .filter((m) => m.visibility === 'list' && typeof m.slug === 'string')
        .map((m) => ({
          id: m.slug as string,
          name: typeof m.display_name === 'string' ? m.display_name : undefined,
          context: typeof m.context_window === 'number' ? m.context_window : undefined,
          efforts: Array.isArray(m.supported_reasoning_levels)
            ? (m.supported_reasoning_levels as Array<{ effort?: string } | string>).map((l) => (typeof l === 'string' ? l : (l.effort ?? ''))).filter(Boolean)
            : undefined,
          defaultEffort: typeof m.default_reasoning_level === 'string' ? m.default_reasoning_level : undefined,
          note: typeof m.description === 'string' ? m.description : undefined,
        }));
    }
    if (format === 'copilot-config-help') {
      // `model`: … then one `- "id"` line per model, until the next setting.
      const at = text.search(/^\s*`model`:/m);
      if (at === -1) return [];
      const out: ModelInfo[] = [];
      for (const line of text.slice(at).split('\n').slice(1)) {
        const m = /^\s*-\s*"([^"]+)"\s*$/.exec(line);
        if (m) out.push({ id: m[1]! });
        else if (line.trim() && out.length) break;
      }
      return out;
    }
  } catch {
    /* a format change upstream: fall back to what Friday ships */
  }
  return [];
}

function discover(ctx: Ctx, harness: HarnessSpec): ModelInfo[] | null {
  const spec = harness.models?.discover;
  if (!spec) return null;
  const bin = findBin(spec.argv[0]!, ctx);
  if (!bin) return null;
  const r = spawnSync(bin, spec.argv.slice(1), {
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: 32 * 1024 * 1024,
    shell: /\.(cmd|bat)$/i.test(bin),
    env: { ...ctx.env, FRIDAY_INTERNAL: '1' },
    windowsHide: true,
  });
  if (r.status !== 0) return null;
  const models = parseCatalog(spec.format, r.stdout ?? '');
  return models.length ? models : null;
}

function merge(...lists: Array<ModelInfo[] | undefined>): ModelInfo[] {
  const by = new Map<string, ModelInfo>();
  for (const list of lists) {
    for (const m of list ?? []) {
      const prev = by.get(m.id);
      const defined = Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)) as unknown as ModelInfo;
      by.set(m.id, prev ? { ...prev, ...defined } : defined);
    }
  }
  return [...by.values()];
}

/** Models of one harness: shipped, discovered (cached a day; `refresh` re-reads), then the user's own. */
export function modelsFor(ctx: Ctx, cfg: Config, harness: HarnessSpec, opts: { refresh?: boolean } = {}): ModelInfo[] {
  let cache: Cache = {};
  try {
    cache = JSON.parse(readText(cachePath(ctx)) ?? '{}') as Cache;
  } catch {
    /* rebuilt below */
  }
  let found = cache[harness.id];
  if (harness.models?.discover && (opts.refresh || !found || ctx.now().getTime() - found.at > DAY)) {
    const models = discover(ctx, harness);
    if (models) {
      found = { at: ctx.now().getTime(), models };
      cache[harness.id] = found;
      if (fs.existsSync(ctx.fridayHome)) writeText(ctx, cachePath(ctx), `${JSON.stringify(cache)}\n`);
    }
  }
  return merge(harness.models?.known, found?.models, cfg.models?.[harness.id]);
}

export interface RunnerChoice {
  tool: string;
  model?: string;
  effort?: string;
  tier?: string;
  via?: 'schedule' | 'chat';
}

/** What's wrong with a runner against the catalog, if anything (an unknown model is fine: catalogs lag). */
export function checkRunner(models: ModelInfo[], r: RunnerChoice): string | undefined {
  const m = r.model ? models.find((x) => x.id === r.model) : undefined;
  if (r.effort && m?.efforts && !m.efforts.includes(r.effort)) return `${r.model} takes effort ${m.efforts.join(', ')}, not ${r.effort}`;
  if (r.tier && m && !m.router) return `${r.model} isn't a router, so tier ${r.tier} does nothing`;
  if (r.tier && m?.tiers && !m.tiers.includes(r.tier)) return `${r.model} takes tier ${m.tiers.join(', ')}, not ${r.tier}`;
  return undefined;
}

export function describeRunner(r: RunnerChoice, harnessName = r.tool): string {
  if (r.via) return r.via === 'schedule' ? `${harnessName}, on its app's schedule` : `${harnessName}, in a chat when you ask`;
  const bits = [r.model ?? 'default model', r.tier && `${r.tier} tier`, r.effort && `${r.effort} effort`].filter(Boolean);
  return `${harnessName} (${bits.join(', ')})`;
}

const k = (n: number) => (n >= 1_000_000 ? `${n / 1_000_000}M` : `${Math.round(n / 1000)}K`);

/** One table row per model, for `friday harness models`. */
export function modelRows(ctx: Ctx, models: ModelInfo[]): string[] {
  return table(ctx, ['Model', 'Context', 'Effort or profile', 'Price in / out', ''], models.map((m) => [
    m.id,
    m.context ? k(m.context) : m.router ? 'varies' : '-',
    (m.tiers ?? m.efforts)?.join(', ') ?? '-',
    m.price ? `$${m.price.input} / $${m.price.output}` : '-',
    style(ctx, 'dim', [m.name && m.name !== m.id ? m.name : '', m.note ?? ''].filter(Boolean).join(': ')),
  ]));
}
