import fs from 'node:fs';
import path from 'node:path';
import { type Ctx, pretty } from '../lib/context.js';
import { listDir, readText, removePath, writeText } from '../lib/fsx.js';
import { projectName } from '../harnesses/source.js';
import { isJobRun, renderConversation, snippetAround, transcriptSources, type TranscriptHit, type TranscriptSource } from './transcripts.js';
import { queryTerms, rank, recencyWeight } from './search.js';
import { scrubSecrets } from '../lib/scrub.js';
import { tryConfig } from '../home/config.js';
import { sessionsDir } from '../home/layout.js';

/**
 * Every harness's sessions as plain conversation: `~/.friday/memory/sessions/<harness>/<YYYY-MM>/<file>.md`, the
 * user's and the agent's messages word for word, nothing else (no tool calls, tool output or injected
 * context). One file per conversation, kept current as the session grows, and still there after the
 * tool deletes its own transcript. The conversations are part of the user's history with their AI, so
 * `sessions/` is in Friday's git repo. With `scrub` on, secrets are replaced before anything is written
 * (scrub.ts), and turning it on scrubs the files already there on the next refresh. Deleting a file
 * removes it from now on; it stays in git history until history is purged.
 *
 * A catch-up with Friday isn't part of that history, so it is left out (catchup.ts).
 *
 * `.index.json` maps each conversation to its archive file and the sources it was built from, so a
 * refresh only re-reads what changed. A file the user deletes stays deleted.
 */
interface IndexEntry {
  /** Archive file relative to sessions/, unset while the session has no turns yet. */
  out?: string;
  /** Source path → mtime (ms) at the last refresh. */
  sources: Record<string, number>;
  removed?: true;
}
interface ArchiveIndex {
  /** 2: sessions/ is in git. 1 (older): kept out of git. */
  version: 2;
  /** Every file was scrubbed since `scrub` was last turned on; cleared while it's off. */
  scrubbed?: true;
  sessions: Record<string, IndexEntry>;
}

export { sessionsDir };
const indexPath = (ctx: Ctx) => path.join(sessionsDir(ctx), '.index.json');

function loadIndex(ctx: Ctx): ArchiveIndex {
  try {
    const parsed = JSON.parse(readText(indexPath(ctx)) ?? '') as { version: number; scrubbed?: true; sessions: Record<string, IndexEntry> };
    if (parsed.version === 2 && parsed.sessions) return parsed as ArchiveIndex;
    if (parsed.version === 1 && parsed.sessions) return migrate(ctx, parsed.sessions);
  } catch {
    /* missing or unreadable: start over, files are rewritten in place */
  }
  return { version: 2, sessions: {} };
}

/** Version 1 archives were kept out of git: stop ignoring sessions/ so the next commit takes them in. */
function migrate(ctx: Ctx, sessions: Record<string, IndexEntry>): ArchiveIndex {
  const ignore = path.join(ctx.fridayHome, '.gitignore');
  const raw = readText(ignore);
  if (raw !== null && /^sessions\/?$/m.test(raw)) writeText(ctx, ignore, raw.replace(/^sessions\/?\n?/m, ''));
  const index: ArchiveIndex = { version: 2, sessions };
  writeText(ctx, indexPath(ctx), JSON.stringify(index) + '\n');
  return index;
}

/**
 * `scrub` was turned on since the last refresh: scrub every archived file in place (a source may be
 * gone, so re-rendering can't be relied on). Returns whether the index changed.
 */
function scrubExisting(ctx: Ctx, index: ArchiveIndex, on: boolean): boolean {
  if (!on) {
    if (!index.scrubbed) return false;
    delete index.scrubbed;
    return true;
  }
  if (index.scrubbed) return false;
  for (const e of Object.values(index.sessions)) {
    if (!e.out || e.removed) continue;
    const file = path.join(sessionsDir(ctx), e.out);
    const raw = readText(file);
    if (raw === null) continue;
    const s = scrubSecrets(raw);
    if (s.count) writeText(ctx, file, s.text);
  }
  index.scrubbed = true;
  return true;
}

const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stamp = (d: Date) => `${day(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

function render(ctx: Ctx, group: TranscriptSource[], body: string, project: string | undefined, cwd: string | undefined, scrub: boolean): string {
  const first = body.match(/^## User\n\n(.*)$/m)?.[1] ?? '';
  const title = first.replace(/\s+/g, ' ').trim().slice(0, 80) || `${group[0]!.tool} session`;
  const started = new Date(Math.min(...group.map((s) => s.started.getTime())));
  const last = new Date(Math.max(...group.map((s) => s.mtime.getTime())));
  const lines = [
    `# ${title}`,
    '',
    `- Tool: ${group[0]!.tool}`,
    ...(cwd ? [`- Project: ${project ?? path.basename(cwd)} (${pretty(cwd, ctx)})`] : []),
    `- Session: ${group[0]!.key}`,
    `- Started: ${stamp(started)} · last activity ${stamp(last)}`,
    `- Source: ${group.map((s) => pretty(s.file, ctx)).join(', ')}`,
    '',
    '',
  ];
  const text = lines.join('\n') + body;
  return scrub ? scrubSecrets(text).text : text;
}

/**
 * Bring the archive up to date with every harness's transcripts. Throws a write error (EROFS, EACCES)
 * when ~/.friday isn't writable here, e.g. inside an agent's sandbox: callers fall back to the raw
 * transcripts.
 */
export function archiveSessions(ctx: Ctx, opts: { tool?: string } = {}): { created: number; updated: number; total: number; bytes: number } {
  const root = sessionsDir(ctx);
  const index = loadIndex(ctx);
  const scrub = !!tryConfig(ctx)?.scrub;
  const groups = new Map<string, TranscriptSource[]>();
  for (const src of transcriptSources(ctx, Infinity, opts.tool)) {
    // Sessions the background job ran (Copilot and Devin save them) are Friday's own, not the user's.
    if (isJobRun(src.cwd())) continue;
    const id = `${src.tool}:${src.key}`;
    groups.set(id, [...(groups.get(id) ?? []), src]);
  }
  let created = 0;
  let updated = 0;
  let dirty = scrubExisting(ctx, index, scrub);
  for (const [id, group] of groups) {
    group.sort((x, y) => (x.file < y.file ? -1 : 1));
    const entry = index.sessions[id];
    if (entry?.removed) continue;
    if (entry?.out && !fs.existsSync(path.join(root, entry.out))) {
      index.sessions[id] = { ...entry, removed: true }; // the user deleted it: don't bring it back
      dirty = true;
      continue;
    }
    const sources = Object.fromEntries(group.map((s) => [s.file, s.mtime.getTime()]));
    if (entry && JSON.stringify(entry.sources) === JSON.stringify(sources)) continue;
    // The tool pruned part of a multi-file session: re-rendering would drop those turns from the copy.
    if (entry && Object.keys(entry.sources).some((f) => !(f in sources))) continue;
    const body = renderConversation(group.flatMap((s) => s.turns({ dedupe: false })));
    if (!body && group.some((s) => s.unread?.())) continue; // next time
    let out = entry?.out;
    // It turned out to be a chat for catching up, which isn't kept.
    if (!body && out && group.some((s) => s.caughtUp?.())) {
      removePath(ctx, path.join(root, out));
      out = undefined;
    }
    if (body) {
      if (!ctx.dryRun) fs.mkdirSync(root, { recursive: true, mode: 0o700 }); // every conversation, verbatim: owner only
      const cwd = group.map((s) => s.cwd()).find(Boolean);
      const project = cwd ? projectName(cwd, ctx.home) : undefined;
      if (!out) {
        const started = new Date(Math.min(...group.map((s) => s.started.getTime())));
        const name = [day(started), `${pad(started.getHours())}${pad(started.getMinutes())}`, slug(project ?? (cwd ? path.basename(cwd) : '')), group[0]!.key.slice(0, 8)];
        out = path.join(group[0]!.tool, day(started).slice(0, 7), `${name.filter(Boolean).join('-')}.md`);
      }
      if (writeText(ctx, path.join(root, out), render(ctx, group, body, project, cwd, scrub))) entry?.out ? updated++ : created++;
    }
    index.sessions[id] = { ...(out ? { out } : {}), sources };
    dirty = true;
  }
  if (dirty) writeText(ctx, indexPath(ctx), JSON.stringify(index) + '\n');
  const kept = Object.values(index.sessions).flatMap((e) => (e.out && !e.removed ? [path.join(root, e.out)] : []));
  const bytes = kept.reduce((n, f) => n + (fs.statSync(f, { throwIfNoEntry: false })?.size ?? 0), 0);
  return { created, updated, total: kept.length, bytes };
}

/**
 * Search the archive with the same BM25 ranking as memory and the raw transcripts: one doc per turn,
 * weighted by the session's recency; newer sessions win ties.
 */
export function searchArchive(ctx: Ctx, query: string | string[], limit = 10): TranscriptHit[] {
  const root = sessionsDir(ctx);
  const files: Array<{ tool: string; file: string; mtime: Date }> = [];
  for (const tool of listDir(root)) {
    if (tool === 'saved') continue; // conversations agents wrote out: recall reads them line by line
    for (const month of listDir(path.join(root, tool))) {
      for (const name of listDir(path.join(root, tool, month))) {
        if (!name.endsWith('.md')) continue;
        const file = path.join(root, tool, month, name);
        try {
          files.push({ tool, file, mtime: fs.statSync(file).mtime });
        } catch {
          /* vanished */
        }
      }
    }
  }
  files.sort((x, y) => y.mtime.getTime() - x.mtime.getTime());
  const docs: Array<{ text: string; weight: number; tool: string; file: string; line: number; role: TranscriptHit['role']; mtime: Date }> = [];
  for (const { tool, file, mtime } of files) {
    const weight = recencyWeight((ctx.now().getTime() - mtime.getTime()) / 86_400_000);
    const lines = (readText(file) ?? '').split('\n');
    let role: TranscriptHit['role'] | null = null;
    let start = 0;
    let text: string[] = [];
    const flush = () => {
      const body = text.join('\n').trim();
      if (role && body) docs.push({ text: body, weight, tool, file, line: start, role, mtime });
    };
    lines.forEach((l, i) => {
      const h = /^## (User|Assistant)$/.exec(l);
      if (h) {
        flush();
        role = h[1] === 'User' ? 'user' : 'assistant';
        start = i + 3;
        text = [];
      } else if (role) text.push(l);
    });
    flush();
  }
  const qTerms = queryTerms(query);
  return rank(docs, query, { limit }).map(({ doc: d, score, matched, total }) => ({
    tool: d.tool,
    file: d.file,
    line: d.line,
    role: d.role,
    snippet: snippetAround(d.text, qTerms),
    mtime: d.mtime,
    score,
    matched,
    total,
  }));
}
