import { Cancelled, type Ctx } from '../lib/context.js';
import { say, style } from './ui.js';

/**
 * Questions for a person at a terminal. With a real keyboard (ctx.keys) lists are picked with the arrow
 * keys; anywhere else the same questions take a typed line, so they work over any connection and in tests.
 */

export interface Choice<T> {
  label: string;
  /** Shown in grey beside the label. */
  hint?: string;
  value: T;
  /** Picked to begin with. */
  on?: boolean;
  /** Not one of the things listed but a way out, so "all" leaves it alone. */
  apart?: boolean;
}

export interface ListState {
  at: number;
  on: boolean[];
  apart?: boolean[];
  done?: boolean;
}

/** What a key does to a list. Apart from the terminal, so it can be tested. */
export function press(s: ListState, key: string, many: boolean): ListState {
  const n = s.on.length;
  const only = (i: number) => s.on.map((_x, j) => j === i);
  if (key === '\x03' || key === '\x04') throw new Cancelled();
  if (key === '\r' || key === '\n') return { ...s, on: many ? s.on : only(s.at), done: true };
  if (key === '\x1b[A' || key === 'k') return { ...s, at: (s.at + n - 1) % n };
  if (key === '\x1b[B' || key === 'j') return { ...s, at: (s.at + 1) % n };
  if (many && key === ' ') return { ...s, on: s.on.map((x, i) => (i === s.at ? !x : x)) };
  if (many && key === 'a') {
    const all = s.on.every((x, i) => x || s.apart?.[i]);
    return { ...s, on: s.on.map((x, i) => (s.apart?.[i] ? x : !all)) };
  }
  if (/^[1-9]$/.test(key) && Number(key) <= n) {
    const i = Number(key) - 1;
    return many ? { at: i, on: s.on.map((x, j) => (j === i ? !x : x)) } : { at: i, on: only(i), done: true };
  }
  return s;
}

function listLines<T>(ctx: Ctx, choices: Array<Choice<T>>, s: ListState, many: boolean): string[] {
  const width = Math.max(...choices.map((c) => c.label.length));
  return choices.map((c, i) => {
    const here = i === s.at;
    const box = many ? (s.on[i] ? style(ctx, 'green', '◉') : '◯') : here ? style(ctx, 'green', '●') : '○';
    const label = here ? style(ctx, 'bold', c.label) : c.label;
    return `  ${here ? style(ctx, 'cyan', '❯') : ' '} ${box} ${label}${' '.repeat(width - c.label.length)}  ${style(ctx, 'dim', c.hint ?? '')}`.trimEnd();
  });
}

/** Something the keys change until it is `done`. */
interface Screen<S extends { done?: boolean }> {
  start: S;
  press: (s: S, key: string) => S;
  /** As many lines every time, or redrawing would lose count. */
  lines: (s: S) => string[];
  /** The line that stays once it is answered. */
  answer: (s: S) => string;
}

/** Draw a screen and let the keys change it until Enter, or until `watch` has an answer of its own. */
function drive<S extends { done?: boolean }, W>(ctx: Ctx, screen: Screen<S>, watch?: () => W | undefined): Promise<{ state: S } | { seen: W }> {
  const { stdin, stdout } = process;
  const clip = (l: string) => {
    const max = (stdout.columns || 80) - 1;
    let seen = 0;
    return l.replace(/\x1b\[\d+m|[\s\S]/gu, (t) => (t.startsWith('\x1b') ? t : seen++ < max ? t : ''));
  };
  let s = screen.start;
  const height = screen.lines(s).length;
  const draw = (again: boolean) => {
    stdout.write(`${again ? `\x1b[${height}A` : ''}${screen.lines(s).map((l) => `\x1b[2K${clip(l)}\n`).join('')}`);
  };
  return new Promise((resolve, reject) => {
    const timer = watch && setInterval(() => {
      const seen = watch();
      if (seen === undefined) return;
      stop();
      resolve({ seen });
    }, 1500);
    const stop = () => {
      clearInterval(timer);
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write(`\x1b[${height}A\x1b[J\x1b[?25h`); // the list goes, the cursor comes back
      if (s.done) say(ctx, `  ${style(ctx, 'cyan', '❯')} ${screen.answer(s)}`);
    };
    const onKey = (data: string) => {
      for (const key of keysIn(data)) {
        try {
          s = screen.press(s, key);
        } catch (e) {
          stop();
          reject(e as Error);
          return;
        }
        if (s.done) break;
      }
      if (s.done) {
        stop();
        resolve({ state: s });
      } else draw(true);
    };
    stdout.write('\x1b[?25l');
    draw(false);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    stdin.on('data', onKey);
  });
}

/** Fast typing and pasted text arrive together. A line break inside pasted text is a space, not Enter. */
export function keysIn(data: string): string[] {
  const keys = data.match(/\x1b\[[0-9;]*[A-Za-z~]|[\s\S]/gu) ?? [];
  return keys.map((k, i) => ((k === '\r' || k === '\n') && i < keys.length - 1 ? ' ' : k));
}

async function pickWithKeys<T>(ctx: Ctx, choices: Array<Choice<T>>, start: ListState, many: boolean, watch?: () => T | undefined): Promise<T[]> {
  const help = style(ctx, 'dim', many ? '    ↑ ↓ to move, space to pick, a for all, Enter to go on' : '    ↑ ↓ to move, Enter to choose');
  const picked = (s: ListState) => choices.filter((_c, i) => s.on[i]);
  const r = await drive(ctx, {
    start,
    press: (s, key) => press(s, key, many),
    lines: (s) => [...listLines(ctx, choices, s, many), help],
    answer: (s) => picked(s).map((c) => c.label).join(', ') || 'None',
  }, watch);
  return 'seen' in r ? [r.seen] : picked(r.state).map((c) => c.value);
}

async function pick<T>(ctx: Ctx, choices: Array<Choice<T>>, many: boolean, watch?: () => T | undefined): Promise<T[]> {
  const start: ListState = { at: Math.max(0, choices.findIndex((c) => c.on)), on: choices.map((c) => !!c.on), apart: choices.map((c) => !!c.apart) };
  if (many) start.at = 0;
  if (ctx.keys) return pickWithKeys(ctx, choices, start, many, watch);
  const width = Math.max(...choices.map((c) => c.label.length));
  choices.forEach((c, i) => say(ctx, `  ${String(i + 1).padStart(2)}. ${many ? `[${c.on ? 'x' : ' '}] ` : ''}${c.label.padEnd(width)}  ${style(ctx, 'dim', c.hint ?? '')}`.trimEnd()));
  const current = choices.flatMap((c, i) => (c.on ? [i + 1] : []));
  for (;;) {
    const a = (await ctx.prompt(many ? `  Numbers, comma-separated ("all", "none") [${current.join(',') || 'none'}]: ` : `  Number [${current[0] ?? 1}]: `)).trim().toLowerCase();
    if (!a) return many ? choices.filter((c) => c.on).map((c) => c.value) : [choices[(current[0] ?? 1) - 1]!.value];
    if (many && (a === 'all' || a === 'a')) return choices.filter((c) => !c.apart || c.on).map((c) => c.value);
    if (many && a === 'none') return [];
    const picked = a.split(/[\s,]+/).filter(Boolean).map((t) => (/^\d+$/.test(t) ? choices[Number(t) - 1] : choices.find((c) => c.label.toLowerCase() === t || String(c.value).toLowerCase() === t)));
    if (picked.length && picked.every(Boolean) && (many || picked.length === 1)) return [...new Set(picked.map((c) => c!.value))];
    say(ctx, `  ! "${a}" isn't one of these. Type ${many ? 'numbers from the list, like 1,2' : 'one number from the list'}.`);
  }
}

export const pickMany = <T>(ctx: Ctx, choices: Array<Choice<T>>): Promise<T[]> => pick(ctx, choices, true);
/** `watch` is asked every moment while the list is open; what it answers is the pick. */
export const pickOne = async <T>(ctx: Ctx, choices: Array<Choice<T>>, watch?: () => T | undefined): Promise<T> => (await pick(ctx, choices, false, watch))[0]!;

/** Enter leaves a question looking unanswered, so the answer it kept is written in. Only where the line is still one line. */
function showAnswer(ctx: Ctx, question: string, answer: string): void {
  const width = ctx.look.width;
  if (!ctx.keys || !ctx.write || !width || question.length + answer.length + 12 > width) return;
  ctx.write('\x1b[1A\r\x1b[2K');
  say(ctx, `  ${question} ${style(ctx, 'cyan', answer)}`);
}

export async function confirm(ctx: Ctx, question: string, yes: boolean): Promise<boolean> {
  for (;;) {
    const a = (await ctx.prompt(`  ${question} ${style(ctx, 'dim', yes ? '[Y/n]' : '[y/N]')} `)).trim().toLowerCase();
    const answer = !a ? yes : a === 'y' || a === 'yes' ? true : a === 'n' || a === 'no' ? false : undefined;
    if (answer !== undefined) {
      showAnswer(ctx, question, answer ? 'Yes' : 'No');
      return answer;
    }
    say(ctx, '  ! Type y or n.');
  }
}

/** A line of text; Enter gives `fallback`. */
export async function ask(ctx: Ctx, question: string, fallback = ''): Promise<string> {
  const a = await ctx.prompt(`  ${question}${fallback ? ` ${style(ctx, 'dim', `[${fallback}]`)}` : ''}: `);
  if (!a.trim() && fallback) showAnswer(ctx, `${question}:`, fallback);
  return a.trim() || fallback;
}

// ---------- an answer with words ----------

/** One of a few answers. Where `words` is set, what the person types while it is highlighted goes with it. */
export interface Answer<T> {
  label: string;
  hint?: string;
  value: T;
  words?: boolean;
}

export interface AnswerState {
  at: number;
  words: string[];
  done?: boolean;
}

export function pressAnswer(s: AnswerState, key: string, choices: Array<Answer<unknown>>): AnswerState {
  const n = choices.length;
  if (key === '\x03' || key === '\x04') throw new Cancelled();
  if (key === '\r' || key === '\n') return { ...s, done: true };
  if (key === '\x1b[A') return { ...s, at: (s.at + n - 1) % n };
  if (key === '\x1b[B' || key === '\t') return { ...s, at: (s.at + 1) % n };
  if (!choices[s.at]!.words) return s;
  const typed = s.words[s.at]!;
  const next = key === '\x7f' || key === '\b' ? [...typed].slice(0, -1).join('') : key === '\x15' ? '' : /^[^\x00-\x1f\x7f]$/u.test(key) ? typed + key : typed;
  return { ...s, words: s.words.map((w, i) => (i === s.at ? next : w)) };
}

/** `yes`, `no: too strict`, `later`, or only the words: what a person typed on a line of its own. */
export function readAnswer<T>(line: string, choices: Array<Answer<T>>): { value: T; words: string } | undefined {
  const t = line.trim();
  if (!t) return { value: choices[0]!.value, words: '' };
  for (const c of choices) {
    const name = c.label.toLowerCase();
    const m = new RegExp(`^(?:${name}|${name[0]})(?:$|[\\s,.:;!]+)`, 'i').exec(t);
    if (!m) continue;
    const words = t.slice(m[0].length).trim();
    return { value: c.value, words: c.words ? words : '' };
  }
  return choices[0]!.words ? { value: choices[0]!.value, words: t } : undefined;
}

/** Ask for one answer. At a keyboard the person can start typing on any that takes words. */
export async function answer<T>(ctx: Ctx, choices: Array<Answer<T>>): Promise<{ value: T; words: string }> {
  const wordy = choices.filter((c) => c.words).map((c) => c.label);
  if (!ctx.keys) {
    say(ctx, style(ctx, 'dim', `  ${choices.map((c) => `${c.label}: ${c.hint}`).join(' · ')}`));
    for (;;) {
      const got = readAnswer(await ctx.prompt(`  ${choices.map((c) => c.label).join(', ')}${wordy.length ? ', with your own words after it if you like' : ''} ${style(ctx, 'dim', `[${choices[0]!.label}]`)}: `), choices);
      if (got) return got;
      say(ctx, `  ! Type ${choices.map((c) => c.label.toLowerCase()).join(' or ')}.`);
    }
  }
  const width = Math.max(...choices.map((c) => c.label.length));
  const room = Math.max(20, (process.stdout.columns || 80) - width - 12);
  const help = style(ctx, 'dim', `    ↑ ↓ to move, Enter to answer${wordy.length ? `. Type to add your own words to ${wordy.join(' or ')}` : ''}`);
  const r = await drive<AnswerState, never>(ctx, {
    start: { at: 0, words: choices.map(() => '') },
    press: (s, key) => pressAnswer(s, key, choices),
    lines: (s) => [
      ...choices.map((c, i) => {
        const here = i === s.at;
        const typed = s.words[i]!;
        // The end of long words stays in view, where the typing is.
        const shown = typed ? `${typed.length > room ? `…${typed.slice(1 - room)}` : typed}${here ? style(ctx, 'cyan', '▏') : ''}` : style(ctx, 'dim', c.hint ?? '');
        return `  ${here ? style(ctx, 'cyan', '❯') : ' '} ${here ? style(ctx, 'bold', c.label) : c.label}${' '.repeat(width - c.label.length)}  ${shown}`;
      }),
      help,
    ],
    answer: (s) => `${choices[s.at]!.label}${s.words[s.at]!.trim() ? `, ${s.words[s.at]!.trim()}` : ''}`,
  });
  if ('seen' in r) throw new Cancelled(); // nothing is watched
  return { value: choices[r.state.at]!.value, words: r.state.words[r.state.at]!.trim() };
}
