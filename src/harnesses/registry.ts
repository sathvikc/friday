import path from 'node:path';
import { type Ctx, FridayError, pretty } from '../lib/context.js';
import { listDir, readText } from '../lib/fsx.js';
import { BUILTIN_HARNESSES } from './builtin.js';
import type { HarnessSpec } from './types.js';

/** Where the user's own harnesses are. */
export const harnessesDir = (ctx: Ctx): string => path.join(ctx.fridayHome, 'harnesses');
/** Where they were before 0.10.0. Still read, and never moved: a Friday from before looks only there. */
const olderHarnessesDir = (ctx: Ctx): string => path.join(ctx.fridayHome, 'adapters');

/** The file a harness of the user's own is in, broken or not. */
export function harnessFile(ctx: Ctx, id: string): string | undefined {
  const { harnesses, broken } = readHarnesses(ctx);
  return harnesses.find((a) => a.id === id)?.file ?? broken.find((b) => b.id === id)?.file;
}

const isPath = (v: unknown): boolean => (typeof v === 'string' && !!v.trim()) || (!!v && typeof v === 'object' && typeof (v as { default?: unknown }).default === 'string');
const isWords = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === 'string');
/** Paths per system, like `{ "darwin": ["/Applications/…"] }`. */
const isPlaces = (v: unknown): boolean => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((p) => isWords(p));

/** What is wrong with a harness as someone wrote it. Every part is looked at before any is used, so a slip never stops a command. */
export function harnessProblems(spec: HarnessSpec): string[] {
  const problems: string[] = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return ['it has to be one { … } object'];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(spec.id ?? '')) problems.push('id must be lowercase letters, digits and dashes');
  if (!spec.name) problems.push('name is required');
  if (!spec.instructions || !['block', 'file'].includes(spec.instructions.mode)) problems.push('instructions.mode must be "block" or "file"');
  if (!spec.instructions?.path) problems.push('instructions.path is required');
  if (!spec.capabilities || typeof spec.capabilities !== 'object') problems.push('capabilities is required');
  const parts: Array<[string, unknown, (v: unknown) => boolean, string]> = [
    ['detect.paths', spec.detect?.paths, (v) => Array.isArray(v) && v.every(isPath), 'must be a list of paths'],
    ['detect.bins', spec.detect?.bins, isWords, 'must be a list of names'],
    ['instructions.path', spec.instructions?.path, isPath, 'must be a path'],
    ['instructions.preferExisting', spec.instructions?.preferExisting, (v) => Array.isArray(v) && v.every(isPath), 'must be a list of paths'],
    ['script', spec.script, (v) => isWords(v) && (v as string[]).length > 0, 'must be a list of words, like ["node", "./acme.mjs"]'],
    ['skills.dir', spec.skills && (spec.skills.dir ?? null), isPath, 'must be a path'],
    ['agents.dir', spec.agents && (spec.agents.dir ?? null), isPath, 'must be a path'],
    ['agents.ext', spec.agents && (spec.agents.ext ?? null), (v) => typeof v === 'string', 'must be a file ending like ".md"'],
    ['hooks.file', spec.hooks && (spec.hooks.file ?? null), isPath, 'must be a path'],
    ['hooks.events', spec.hooks && (spec.hooks.events ?? null), (v) => !!v && typeof v === 'object' && isWords(Object.values(v)), 'must name the event for each of start, prompt, end and compact it has'],
    ['mcp.add', spec.mcp && (spec.mcp.add ?? null), isWords, 'must be a list of words'],
    ['mcp.remove', spec.mcp && (spec.mcp.remove ?? null), isWords, 'must be a list of words'],
    ['mcp.config', spec.mcp && (spec.mcp.config ?? null), isPath, 'must be a path'],
    ['headless.argv', spec.headless && (spec.headless.argv ?? null), (v) => isWords(v) && (v as string[]).length > 0, 'must be a list of words'],
    ['headless.older', spec.headless?.older, (v) => !!v && typeof (v as { says?: unknown }).says === 'string' && isWords((v as { argv?: unknown }).argv), 'must have "says" (text) and "argv" (a list of words)'],
    ['headless.cli.inside', spec.headless?.cli?.inside, isPlaces, 'must give a list of paths for each of darwin, win32 and linux it has'],
    ['schedule.app', spec.schedule && (spec.schedule.app ?? null), (v) => typeof v === 'string' && !!v, 'must be what people call the app'],
    ['schedule.here', spec.schedule?.here, isPlaces, 'must give a list of paths for each of darwin, win32 and linux it has'],
    ['import.files', spec.import && (spec.import.files ?? null), (v) => Array.isArray(v) && v.every(isPath), 'must be a list of paths'],
  ];
  for (const [name, value, fits, want] of parts) if (value !== undefined && !fits(value)) problems.push(`${name} ${want}`);
  if (spec.hooks && !['claude', 'copilot', 'antigravity', 'script'].includes(spec.hooks.format)) problems.push('hooks.format must be "claude", "copilot", "antigravity" or "script" (a script of your own, for any other shape)');
  if (!spec.script && (spec.hooks?.format === 'script' || spec.transcripts?.format === 'script')) problems.push('script is required for the format "script": the words that start it, like ["node", "./acme.mjs"]');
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
    if (input.format && ![...(i ? [] : ['script']), 'jsonl', 'devin-sqlite', 'vscode-chat'].includes(input.format)) {
      problems.push(`${prefix}.format must be "jsonl", "devin-sqlite", "vscode-chat"${i ? '' : ' or "script"'}`);
    }
    if (input.format !== 'script' && (!isPath(input.dir) || typeof input.match !== 'string')) problems.push(`${prefix} needs dir, a path, and match, a regular expression for the file names`);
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
  return problems;
}

/** A harness file Friday can't use, and why. */
export interface BrokenHarness {
  id: string;
  file: string;
  problem: string;
}

/** Every harness: the built-ins, then each JSON file of the user's own. A file with a built-in's id replaces that one. */
function readHarnesses(ctx: Ctx): { harnesses: HarnessSpec[]; broken: BrokenHarness[] } {
  const byId = new Map<string, HarnessSpec>(BUILTIN_HARNESSES.map((a) => [a.id, a]));
  const broken = new Map<string, BrokenHarness>();
  for (const dir of [olderHarnessesDir(ctx), harnessesDir(ctx)]) {
    for (const name of listDir(dir)) {
      if (!name.endsWith('.json')) continue;
      const file = path.join(dir, name);
      let id = name.slice(0, -5);
      let problem: string | undefined;
      try {
        const spec = JSON.parse(readText(file) ?? '') as HarnessSpec;
        if (typeof spec?.id === 'string' && spec.id) id = spec.id;
        const problems = harnessProblems(spec);
        if (!problems.length) {
          byId.set(id, { ...spec, detect: spec.detect ?? {}, file });
          broken.delete(id);
          continue;
        }
        problem = problems.join('; ');
      } catch (e) {
        problem = e instanceof SyntaxError ? `it isn't valid JSON (${e.message})` : (e as Error).message;
      }
      // A built-in it stands in for is left out as well: its own paths may be ones the user moved away from.
      byId.delete(id);
      broken.set(id, { id, file, problem });
    }
  }
  return { harnesses: [...byId.values()].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100)), broken: [...broken.values()] };
}

export const loadHarnesses = (ctx: Ctx): HarnessSpec[] => readHarnesses(ctx).harnesses;

const brokenText = (ctx: Ctx, b: BrokenHarness) => `${pretty(b.file, ctx)} can't be used, so ${b.id} is left out: ${b.problem}. Fix it, then \`friday harness check ${b.id}\``;

/** One line per harness file that was left out. */
export const brokenHarnesses = (ctx: Ctx): string[] => readHarnesses(ctx).broken.map((b) => brokenText(ctx, b));

/** Why this one isn't among the harnesses, when its file is there. */
export function brokenHarness(ctx: Ctx, id: string): string | undefined {
  const b = readHarnesses(ctx).broken.find((x) => x.id === id.toLowerCase());
  return b && brokenText(ctx, b);
}

export function getHarness(ctx: Ctx, id: string): HarnessSpec {
  const all = loadHarnesses(ctx);
  const a = all.find((x) => x.id === id);
  if (!a) throw new FridayError(brokenHarness(ctx, id) ?? `Unknown harness "${id}". Known: ${all.map((x) => x.id).join(', ')}`);
  return a;
}

/** Its name, or its id when Friday can't read what it is. */
export const harnessName = (ctx: Ctx, id: string): string => loadHarnesses(ctx).find((a) => a.id === id)?.name ?? id;
