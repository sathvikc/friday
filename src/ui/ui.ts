import type { Ctx } from '../lib/context.js';

/**
 * How Friday looks in a terminal, in one place, so every command reads the same:
 * - a bold title, then lines indented by two, with a blank line between sections;
 * - `✓` done, `!` needs a look, `✗` failed: never color alone;
 * - commands in `backticks`: cyan in a terminal, left in backticks when piped;
 * - lines wrap under their own column in a terminal, and are never wrapped or colored when piped, so
 *   scripts and agents get plain text. NO_COLOR, --no-color and TERM=dumb turn color off.
 */
export interface Look {
  color: boolean;
  /** The terminal's width; unset when output isn't a terminal, and then nothing is wrapped. */
  width?: number;
  /** The terminal's font may lack ✓ and friends (the old Windows console). */
  ascii?: boolean;
}

/** The look for a stream: color only for a person at a terminal. */
export function lookFor(env: NodeJS.ProcessEnv, stream: { isTTY?: boolean; columns?: number }, platform: NodeJS.Platform = process.platform): Look {
  const tty = !!stream.isTTY;
  const color = env.FORCE_COLOR && env.FORCE_COLOR !== '0' ? true : tty && !env.NO_COLOR && env.TERM !== 'dumb';
  return {
    color,
    ...(tty ? { width: Math.min(stream.columns || 80, 100) } : {}),
    ...(tty && platform === 'win32' && !env.WT_SESSION && !env.TERM_PROGRAM ? { ascii: true } : {}),
  };
}

const CODES = { bold: [1, 22], dim: [2, 22], red: [31, 39], green: [32, 39], yellow: [33, 39], cyan: [36, 39] } as const;
export type Style = keyof typeof CODES;

export function style(ctx: Ctx, how: Style, text: string): string {
  const [on, off] = CODES[how];
  return ctx.look.color && text ? `\x1b[${on}m${text}\x1b[${off}m` : text;
}

const ANSI = /\x1b\[\d+m/g;
/** Characters a line takes on screen. */
export const visible = (s: string) => s.replace(ANSI, '').length;

const ASCII: Record<string, string> = { '✓': '+', '✗': 'x', '·': '-', '…': '...', '→': '->', '❯': '>', '◉': '[x]', '◯': '[ ]', '●': '(o)', '○': '( )', '—': '-', '−': '-' };
const MARKS: Record<string, Style> = { '✓': 'green', '!': 'yellow', '✗': 'red' };

/** Stands in for a space the wrapping mustn't break at. Not whitespace to a regex, unlike a no-break space. */
const GLUE = '\u0001';

/** Where a wrapped line continues: under its value column when it has one, else under its text. */
function hang(line: string): number {
  const plain = line.replace(ANSI, '');
  const column = /^(\s*\S+(?: \S+)*? {2,})\S/.exec(plain)?.[1]?.length ?? 0;
  if (column && column <= 44) return column;
  return /^\s*(?:(?:[-·✓!✗]|\d+[.)]) +)?/.exec(plain)![0].length;
}

function wrap(line: string, width: number): string {
  // Exactly six spaces in means something to copy, like a command: breaking it would break the paste.
  if (visible(line) <= width || /^ {6}\S/.test(line)) return line;
  const indent = Math.min(hang(line), Math.floor(width / 2));
  const lead = /^\s*/.exec(line)![0];
  const out: string[] = [];
  let current = lead;
  // Runs of spaces stay with the word before them, so columns keep their gap.
  for (const word of line.slice(lead.length).match(/\S+\s*/g) ?? []) {
    if (visible(current) + visible(word.trimEnd()) > width && current.trim()) {
      out.push(current.trimEnd());
      current = ' '.repeat(indent);
    }
    current += word;
  }
  out.push(current.trimEnd());
  return out.join('\n');
}

/** One of Friday's own lines, ready to print. */
export function paint(ctx: Ctx, text: string): string {
  return text
    .split('\n')
    .map((raw) => {
      // A command never breaks over two lines, unless it is too long to help it.
      let line = ctx.look.width ? raw.replace(/`[^`]{1,50}`/g, (code) => code.replaceAll(' ', GLUE)) : raw;
      if (ctx.look.color) {
        line = line.replace(/`([^`]+)`/g, (_m, code: string) => style(ctx, 'cyan', code));
        line = line.replace(/^(\s*)([✓!✗])(?= )/, (_m, lead: string, mark: string) => lead + style(ctx, MARKS[mark]!, mark));
      }
      if (ctx.look.ascii) line = line.replace(/[✓✗·…→❯◉◯●○—−]/g, (c) => ASCII[c]!);
      return ctx.look.width ? wrap(line, ctx.look.width).replaceAll(GLUE, ' ') : line;
    })
    .join('\n');
}

/** Print Friday's own words. Content (a rendered file, a note, a tool's output) goes to `ctx.out` untouched. */
export const say = (ctx: Ctx, text = ''): void => ctx.out(paint(ctx, text));

/** A title, with an aside in grey: `Friday 0.4.0  main @ 1a2b3c4`. */
export const title = (ctx: Ctx, text: string, aside = ''): string => `${style(ctx, 'bold', text)}${aside ? `  ${style(ctx, 'dim', aside)}` : ''}`;

/** `label  value` lines with the values in one column. */
export function rows(ctx: Ctx, items: Array<[label: string, value: string]>, opts: { indent?: number; width?: number } = {}): string[] {
  const pad = ' '.repeat(opts.indent ?? 2);
  const width = Math.max(opts.width ?? 0, ...items.map(([l]) => l.length));
  return items.map(([l, v]) => `${pad}${style(ctx, 'dim', l)}${' '.repeat(width - l.length + 3)}${v}`.trimEnd());
}

/** A table with a grey header; columns are as wide as their widest cell. */
export function table(ctx: Ctx, header: string[], body: string[][], indent = 2): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((r) => visible(r[i] ?? ''))));
  const line = (cells: string[]) => `${' '.repeat(indent)}${cells.map((c, i) => c + ' '.repeat(widths[i]! - visible(c))).join('   ')}`.trimEnd();
  return [style(ctx, 'dim', line(header)), ...body.map(line)];
}

/** A step that takes a moment: shown while it runs, then ticked in place. Piped, only the result prints, and nothing when `done` has nothing to say. */
export function step<T>(ctx: Ctx, label: string, work: () => T, done: (r: T) => string | undefined = () => label, indent = 2): T {
  const pad = ' '.repeat(indent);
  const live = ctx.write && ctx.look.width;
  if (live) ctx.write!(paint(ctx, `${pad}… ${label}`).split('\n')[0]!);
  try {
    const r = work();
    if (live) ctx.write!('\r\x1b[2K');
    const line = done(r);
    if (line !== undefined) say(ctx, `${pad}✓ ${line}`);
    return r;
  } catch (e) {
    if (live) ctx.write!('\r\x1b[2K');
    say(ctx, `${pad}✗ ${label}`);
    throw e;
  }
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export const list = (names: string[], max = 6): string => (names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', '));

/** A size the way a person reads it: `340 KB`, `96 MB`, `1.2 GB`. */
export function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('en-US')} KB`;
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** An ISO time the way a person says it: `just now`, `12 minutes ago`, `yesterday 14:05`, `2026-12-01`. */
export function ago(ctx: Ctx, iso: string | undefined): string {
  if (!iso) return 'never';
  const then = new Date(iso);
  const now = ctx.now();
  const min = Math.round((now.getTime() - then.getTime()) / 60_000);
  if (Number.isNaN(min)) return iso;
  if (min >= 0 && min < 1) return 'just now';
  if (min >= 0 && min < 60) return `${plural(min, 'minute')} ago`;
  if (min >= 0 && min < 12 * 60) return `${plural(Math.round(min / 60), 'hour')} ago`;
  const day = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const clock = `${pad2(then.getHours())}:${pad2(then.getMinutes())}`;
  if (day(then) === day(now)) return `today ${clock}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return day(then) === day(yesterday) ? `yesterday ${clock}` : day(then);
}
