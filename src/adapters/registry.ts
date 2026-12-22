import path from 'node:path';
import { type Ctx, FridayError, resolvePath } from '../context.js';
import { exists, findBin, listDir, readText } from '../fsx.js';
import { BUILTIN_ADAPTERS } from './builtin.js';
import type { AdapterSpec } from './types.js';

export function customAdapterDir(ctx: Ctx): string {
  return path.join(ctx.fridayHome, 'adapters');
}

export function validateAdapter(spec: AdapterSpec, source: string): AdapterSpec {
  const problems: string[] = [];
  if (!spec || typeof spec !== 'object') throw new FridayError(`${source}: not an object`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(spec.id ?? '')) problems.push('id must be lowercase letters, digits and dashes');
  if (!spec.name) problems.push('name is required');
  if (!spec.instructions || !['block', 'file'].includes(spec.instructions.mode)) problems.push('instructions.mode must be "block" or "file"');
  if (!spec.instructions?.path) problems.push('instructions.path is required');
  if (!spec.capabilities) problems.push('capabilities is required');
  if (spec.hooks && !['claude', 'copilot'].includes(spec.hooks.format)) problems.push('hooks.format must be "claude" or "copilot" (leave hooks out for any other shape)');
  if (spec.agents && !['markdown', 'toml'].includes(spec.agents.format)) problems.push('agents.format must be "markdown" or "toml"');
  if (spec.transcripts?.sources !== undefined && !Array.isArray(spec.transcripts.sources)) {
    problems.push('transcripts.sources must be an array');
  }
  const transcriptInputs = spec.transcripts
    ? [spec.transcripts, ...(Array.isArray(spec.transcripts.sources) ? spec.transcripts.sources : [])]
    : [];
  transcriptInputs.forEach((input, i) => {
    const prefix = i === 0 ? 'transcripts' : `transcripts.sources[${i - 1}]`;
    if (!input || typeof input !== 'object') {
      problems.push(`${prefix} must be an object`);
      return;
    }
    if (input.format && !['jsonl', 'devin-sqlite', 'vscode-chat'].includes(input.format)) {
      problems.push(`${prefix}.format must be "jsonl", "devin-sqlite" or "vscode-chat"`);
    }
    if (input.keyNamespace !== undefined && (typeof input.keyNamespace !== 'string' || !input.keyNamespace.trim())) {
      problems.push(`${prefix}.keyNamespace must be a non-empty string`);
    }
    for (const key of ['match', 'exclude', 'include', 'key'] as const) {
      const re = input[key];
      if (re === undefined) continue;
      try {
        new RegExp(re);
      } catch {
        problems.push(`${prefix}.${key} must be a valid regular expression`);
      }
    }
  });
  if (problems.length) throw new FridayError(`Invalid adapter ${source}: ${problems.join('; ')}`);
  return { ...spec, detect: spec.detect ?? {} };
}

/** Built-ins plus any JSON adapters in ~/.friday/adapters/ (a custom adapter with a built-in id replaces it). */
export function loadAdapters(ctx: Ctx): AdapterSpec[] {
  const byId = new Map<string, AdapterSpec>();
  for (const a of BUILTIN_ADAPTERS) byId.set(a.id, a);
  const dir = customAdapterDir(ctx);
  for (const file of listDir(dir)) {
    if (!file.endsWith('.json')) continue;
    const full = path.join(dir, file);
    let spec: AdapterSpec;
    try {
      spec = JSON.parse(readText(full) ?? '') as AdapterSpec;
    } catch (e) {
      throw new FridayError(`Could not parse adapter ${full}: ${(e as Error).message}`);
    }
    const v = validateAdapter(spec, full);
    byId.set(v.id, v);
  }
  return [...byId.values()].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

export function getAdapter(ctx: Ctx, id: string): AdapterSpec {
  const a = loadAdapters(ctx).find((x) => x.id === id);
  if (!a) {
    const ids = loadAdapters(ctx).map((x) => x.id).join(', ');
    throw new FridayError(`Unknown tool "${id}". Known: ${ids}`);
  }
  return a;
}

export function detectAdapter(ctx: Ctx, a: AdapterSpec): { detected: boolean; via?: string } {
  for (const p of a.detect.paths ?? []) {
    const full = resolvePath(p, ctx);
    if (exists(full)) return { detected: true, via: full };
  }
  for (const b of a.detect.bins ?? []) {
    const found = findBin(b, ctx);
    if (found) return { detected: true, via: found };
  }
  return { detected: false };
}
