import type { Ctx } from '../lib/context.js';
import type { Config } from '../home/config.js';
import type { HarnessSpec } from './types.js';
import { signIn } from './clis.js';
import { exists } from '../lib/fsx.js';
import { describeRunner } from './models.js';
import { type JobRunner, type Runner, runHeadless, runnerCtx, spendCall } from '../background/runner.js';
import { step } from '../ui/ui.js';

/**
 * A small test of a harness and model: ask it to say hello the way background work asks it, and when that
 * fails say why in plain words. Harnesses differ in how much they tell about their models, so this is the one
 * check that works for all of them.
 */

const HELLO = 'Reply with one short, friendly hello and nothing else. Use no tools and read no files.';
const SECONDS = '60';

export type Trouble = 'sign-in' | 'model' | 'effort' | 'quota' | 'slow' | 'other';

export interface Hello {
  ok: boolean;
  /** What went wrong and what to do about it. */
  why?: string;
  trouble?: Trouble;
}

/** What kind of failure the harness's own words describe. The model comes before the sign-in: "you may not have access to this model" is about the model. */
export function troubleIn(message: string): Trouble {
  if (/didn't answer within/.test(message)) return 'slow';
  if (/quota|rate.?limit|usage limit|too many requests|\b429\b|out of credits|insufficient credit|billing/i.test(message)) return 'quota';
  if (/reasoning.?effort|\beffort\b/i.test(message)) return 'effort';
  // "doesn't recognize the model" is also said beside a missing sign-in, so a plain "not logged in" wins over it.
  if (/not (?:logged|signed) in|please run \S*login/i.test(message)) return 'sign-in';
  if (/(unknown|invalid|unsupported|unrecogni[sz]ed|no such|selected|recogni[sz]e the) model|model\b.{0,80}(not (found|supported|available|exist|enabled)|n't (exist|available|supported)|does not exist|unknown|invalid|unsupported|unavailable)/i.test(message)) return 'model';
  if (/log ?in|sign ?in|unauthori[sz]ed|authenticat|forbidden|\b40[13]\b|api.?key/i.test(message)) return 'sign-in';
  return 'other';
}

function explain(ctx: Ctx, a: HarnessSpec, r: JobRunner, message: string): Hello {
  const how = signIn(ctx, a);
  const trouble = troubleIn(message);
  const said = message.replace(/^.*? exited \S+:\s*/, '').trim();
  const model = r.model ?? 'its default model';
  const why = {
    'sign-in': `${a.name} isn't signed in for terminal use.${how ? ` Run \`${how}\` in another terminal, then try again.` : ''}`,
    model: `${a.name} doesn't take the model "${model}". The name may be off, or your plan doesn't include it.`,
    effort: `${model} doesn't take the effort you picked.`,
    quota: `${a.name} is out of quota for now. The setup is fine; it works again once your quota is back.`,
    slow: `${a.name} didn't answer within a minute.`,
    other: `${a.name} didn't answer.`,
  }[trouble];
  // Always its own words too: the guess above can be wrong.
  return { ok: false, trouble, why: `${why}${said && trouble !== 'slow' ? `\n    It said: "${said}"` : ''}` };
}

/** One small model call. Counted against the day's budget, once there is a home to count it in. */
export function sayHello(ctx: Ctx, cfg: Config, a: HarnessSpec, r: JobRunner, run: Runner = runHeadless): Hello {
  const quiet = runnerCtx({ ...ctx, out: () => {}, env: { FRIDAY_RUNNER_TIMEOUT: SECONDS, ...ctx.env } }, cfg);
  if (exists(ctx.fridayHome) && !ctx.dryRun) spendCall(ctx, cfg);
  let result: Hello = { ok: true };
  const who = describeRunner(r, a.name);
  try {
    step(ctx, `Saying hello to ${who}`, () => {
      const answer = run(quiet, a, HELLO, { model: r.model, effort: r.effort, tier: r.tier }).trim();
      if (!answer) throw new Error(`${a.name} exited 0: it gave an empty answer`);
      return answer.split('\n').at(-1)!.slice(0, 80);
    }, (answer) => `${who} works. It said: "${answer}"`);
  } catch (e) {
    result = explain(ctx, a, r, (e as Error).message);
  }
  return result;
}
