import fs from 'node:fs';
import { type Ctx, FridayError } from '../lib/context.js';
import { closest, COMMANDS, type Command, findCommand, optionsOf } from './help.js';
import { say } from './ui.js';

/**
 * Reading a command line, and what a handler gets from it.
 */

export interface Args {
  /** The command as typed; '' for `friday` alone. */
  cmd: string;
  pos: string[];
  flags: Record<string, string | boolean>;
  /** Every value of an option given more than once. */
  multi: Record<string, string[]>;
}

const SHORT: Record<string, string> = { h: 'help', v: 'version', V: 'version' };

/** Read a command line. Which options there are, and which take a value, comes from help.ts. */
export function parseArgs(argv: string[]): Args {
  // The command is the first word; `--home` and `--from` may come before it, with their value.
  let at = 0;
  while (at < argv.length && argv[at]!.startsWith('-') && argv[at] !== '-') at += argv[at] === '--home' || argv[at] === '--from' ? 2 : 1;
  const cmd = argv[at] ?? '';
  const known = optionsOf(findCommand(cmd));
  const out: Args = { cmd, pos: [], flags: {}, multi: {} };
  let rest = false;
  for (let i = 0; i < argv.length; i++) {
    if (i === at) continue;
    const a = argv[i]!;
    if (rest || a === '-' || !a.startsWith('-')) {
      out.pos.push(a);
      continue;
    }
    if (a === '--') {
      rest = true;
      continue;
    }
    const [typed, ...eq] = a.replace(/^--?/, '').split('=');
    const name = SHORT[typed!] ?? typed!;
    const takes = known.get(name);
    if (!takes) {
      const near = closest(name, [...known.keys()]);
      throw new FridayError(`\`friday${cmd ? ` ${cmd}` : ''}\` has no option ${a.split('=')[0]}.${near ? ` Did you mean --${near}?` : ''}\nHelp: \`friday${cmd && findCommand(cmd) ? ` ${cmd}` : ''} --help\``);
    }
    let value: string | boolean = eq.length ? eq.join('=') : true;
    if (!eq.length && takes !== 'none') {
      const next = argv[i + 1];
      if (next !== undefined && i + 1 !== at && (takes === 'needed' || !next.startsWith('-'))) {
        value = next;
        i++;
      } else if (takes === 'needed') throw new FridayError(`--${name} needs a value.\nHelp: \`friday ${cmd} --help\``);
    }
    out.flags[name] = value;
    (out.multi[name] ??= []).push(String(value));
  }
  return out;
}

/** One command being run: what it was given, and how it answers. */
export class Call {
  readonly say: (line?: string) => void;
  constructor(
    readonly ctx: Ctx,
    readonly args: Args,
    /** What follows `tool run <name>` or `server add <name> --`: it belongs to that tool or server, options included. */
    readonly rest: string[] = [],
  ) {
    this.say = (line = '') => say(ctx, line);
  }
  get pos(): string[] {
    return this.args.pos;
  }
  /** Print someone's content as it is: a file, a note, a tool's output. */
  out(text: string): void {
    this.ctx.out(text);
  }
  flag(name: string): boolean {
    return !!this.args.flags[name];
  }
  str(name: string): string | undefined {
    const v = this.args.flags[name];
    return typeof v === 'string' ? v : undefined;
  }
  /** This call as another command: the same options and home, other words. */
  as(cmd: string, ...pos: string[]): Call {
    return new Call(this.ctx, { ...this.args, cmd, pos }, this.rest);
  }
  /** What was typed after the command, or stdin for `-`. */
  text(): string {
    const joined = this.pos.join(' ');
    return joined === '-' ? fs.readFileSync(0, 'utf8') : joined;
  }
  /** Numbers in `1,2 3`. */
  numbers(from: number): number[] {
    return this.pos.slice(from).join(',').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  }
  /** The command was typed in a way it doesn't take: say how it's meant. */
  usage(why?: string): never {
    const c = findCommand(this.args.cmd)!;
    const forms = c.usage.map((u) => `  friday ${u}`).join('\n');
    throw new FridayError(`${why ?? `\`friday ${c.name}\` doesn't take that.`}\n\nUsage\n${forms}\n\nHelp: \`friday ${c.name} --help\``);
  }
  /** A part of a command (`job on`): the first word, checked against the ones there are. */
  part(known: string[], fallback: string): string {
    const typed = this.pos[0];
    if (typed === undefined) return fallback;
    if (known.includes(typed)) return typed;
    const near = closest(typed, known);
    return this.usage(`\`friday ${this.args.cmd}\` has no "${typed}".${near ? ` Did you mean \`friday ${this.args.cmd} ${near}\`?` : ''}`);
  }
}

export type Handler = (c: Call) => number | Promise<number>;

export function unknownCommand(name: string): never {
  const near = closest(name, COMMANDS.flatMap((c: Command) => [c.name, ...(c.aliases ?? [])]));
  throw new FridayError(`There's no command "${name}".${near ? ` Did you mean \`friday ${near}\`?` : ''}\nEvery command: \`friday --help\``);
}
