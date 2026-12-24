import type { Ctx } from '../lib/context.js';
import { type Config, DEFAULT_CONFIG } from './config.js';
import { checkGone, readPrograms } from '../background/programs.js';
import { addDigestLine, digestLines } from '../background/digest.js';

/**
 * What this home still has turned on that Friday no longer does by itself. Until 0.8.0 it could read two systems and
 * had three checks for them; everyone's systems differ, so that is the user's own tools now. Nothing of theirs is
 * changed (an older Friday reads the same files); they are told what stopped and what to do instead.
 */
export interface Gone {
  key: string;
  text: string;
}

export function goneFromFriday(ctx: Ctx, cfg: Config): Gone[] {
  const out: Gone[] = [];
  const known = new Set(['sources', ...Object.keys(DEFAULT_CONFIG.activity)]);
  if (cfg.activity.enabled) {
    for (const [name, v] of Object.entries(cfg.activity)) {
      if (known.has(name) || !v) continue;
      out.push({
        key: `gone:activity.${name}`,
        text: `Friday no longer reads ${name} by itself. To keep logging it, ask any of your harnesses: "Make a Friday tool that lists my ${name} activity, and add it to activity.sources." Or take activity.${name} out: \`friday config edit\``,
      });
    }
  }
  for (const p of readPrograms(ctx).programs) {
    if (p.enabled && p.check && p.check !== 'tool' && p.check !== 'command') out.push({ key: `gone:agent.${p.name}`, text: `The agent ${p.name} stopped: ${checkGone(p)} Or turn it off: \`friday agent off ${p.name}\`` });
  }
  return out;
}

/** Put it where the next chat and `friday review` bring it up, unless it is there already. */
export function tellOnce(ctx: Ctx, g: Gone): boolean {
  if (digestLines(ctx).some((l) => l.key === g.key)) return false;
  addDigestLine(ctx, 'Changed', g.text, g.key);
  return true;
}
