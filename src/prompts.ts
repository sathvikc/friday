import { Cancelled, type Ctx } from './context.js';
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

/** Draw a list and let the keys move it until Enter, or until `watch` has an answer of its own. */
function pickWithKeys<T>(ctx: Ctx, choices: Array<Choice<T>>, start: ListState, many: boolean, watch?: () => T | undefined): Promise<T[]> {
  const { stdin, stdout } = process;
  const clip = (l: string) => {
    // One screen line per choice, or redrawing would lose count.
    const max = (stdout.columns || 80) - 1;
    let seen = 0;
    return l.replace(/\x1b\[\d+m|[\s\S]/g, (t) => (t.length > 1 ? t : seen++ < max ? t : ''));
  };
  const help = style(ctx, 'dim', many ? '    ↑ ↓ to move, space to pick, a for all, Enter to go on' : '    ↑ ↓ to move, Enter to choose');
  let s = start;
  const height = choices.length + 1;
  const draw = (again: boolean) => {
    const lines = [...listLines(ctx, choices, s, many), help].map(clip);
    stdout.write(`${again ? `\x1b[${height}A` : ''}${lines.map((l) => `\x1b[2K${l}\n`).join('')}`);
  };
  return new Promise((resolve, reject) => {
    const timer = watch && setInterval(() => {
      const seen = watch();
      if (seen === undefined) return;
      stop();
      resolve([seen]);
    }, 1500);
    const stop = () => {
      clearInterval(timer);
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write(`\x1b[${height}A\x1b[J\x1b[?25h`); // the list goes, the cursor comes back
      const picked = choices.filter((_c, i) => s.on[i]).map((c) => c.label);
      if (s.done) say(ctx, `  ${style(ctx, 'cyan', '❯')} ${picked.join(', ') || 'None'}`);
    };
    const onKey = (data: string) => {
      // Fast typing and pasted keys arrive together.
      for (const key of data.match(/\x1b\[[A-D]|[\s\S]/g) ?? []) {
        try {
          s = press(s, key, many);
        } catch (e) {
          stop();
          reject(e as Error);
          return;
        }
        if (s.done) break;
      }
      if (s.done) {
        stop();
        resolve(choices.filter((_c, i) => s.on[i]).map((c) => c.value));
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

/** A line to change in place: at a keyboard it is there to edit, anywhere else it is typed anew. Left empty, it stays as it was. */
export async function editLine(ctx: Ctx, label: string, text: string): Promise<string> {
  const a = ctx.keys ? await ctx.prompt(`  ${label}: `, text) : await ctx.prompt(`  ${label}, in your words ${style(ctx, 'dim', '(Enter keeps it)')}: `);
  return a.trim() || text;
}
