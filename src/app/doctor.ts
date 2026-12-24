import { goneFromFriday } from '../home/gone.js';
import { type Ctx, pretty } from '../lib/context.js';
import { type Config, configPath, configProblems, editedByHand } from '../home/config.js';
import { brokenHarnesses, loadHarnesses } from '../harnesses/registry.js';
import { arrived, detectHarness } from '../harnesses/presence.js';
import type { HarnessSpec } from '../harnesses/types.js';
import { findCli, howToInstall } from '../harnesses/clis.js';
import { extractBlock, wrapBlock } from '../lib/block.js';
import { findBin, readText } from '../lib/fsx.js';
import { gitLastError, isRepo } from '../lib/git.js';
import { hooksIdle } from '../install/hooks.js';
import { hookTrouble } from '../install/run-hook.js';
import { scriptChats } from '../harnesses/script.js';
import { fileModeContent, instructionTarget, renderInstructions } from '../install/instructions.js';
import { serverCommand } from '../install/mcp-register.js';
import { capStatus } from '../memory/memory.js';
import { stoppedSchedules } from '../background/app-schedule.js';
import { doneBy, jobRunners, runnerCtx } from '../background/runner.js';
import { lastRound, needsSchedule, scheduleActive, SCHEDULER_OFF } from '../background/schedule.js';
import { buildInfo, buildOrigin, isOurLauncher, launcherPath, otherFriday, ownCommand, pathCommand, pathFiles, staleBuild } from './self.js';
import { ago, list, plural, title } from '../ui/ui.js';

/** `friday doctor`: is everything set up right, and if not, the command that fixes it. */
export interface DoctorResult {
  lines: string[];
  problems: number;
}

export function doctor(ctx: Ctx, cfg: Config): DoctorResult {
  const lines: string[] = [];
  let problems = 0;
  const good = (s: string) => lines.push(`  ✓ ${s}`);
  const bad = (s: string) => {
    lines.push(`  ! ${s}`);
    problems++;
  };
  const section = (name: string) => lines.push('', title(ctx, name));

  lines.push(title(ctx, 'Friday', `${buildInfo().version}${buildOrigin() ? `, ${buildOrigin()}` : ''}`));
  const stale = staleBuild(ctx);
  if (stale) bad(stale);
  const command = pathCommand(ctx);
  const other = otherFriday(ctx);
  if (other) bad(`Another program here is called friday too: ${pretty(other, ctx)}. That name starts it, not me. I start with \`${ownCommand(ctx)}\``);
  else if (cfg.harnesses.length && !isOurLauncher(ctx)) bad(`No \`friday\` command at ${pretty(launcherPath(ctx), ctx)}: \`friday sync\` puts it there.`);
  else if (command && pathFiles(ctx).length) good(`Open a new terminal to use the \`friday\` command: its folder is in ${pathFiles(ctx).map((f) => pretty(f, ctx)).join(', ')}.`);
  else if (command && cfg.harnesses.length) lines.push(`  · To run \`friday\` from any terminal, add its folder to your PATH:`, `      ${command}`);
  else if (cfg.harnesses.length) good('The `friday` command works from any terminal.');

  section('Settings');
  const wrong = configProblems(ctx);
  for (const p of wrong) bad(p);
  if (editedByHand(ctx)) bad("friday.json was edited and isn't applied yet: `friday sync`");
  if (!wrong.length && !editedByHand(ctx)) good(`${pretty(configPath(ctx), ctx)} is fine.`);
  for (const g of goneFromFriday(ctx, cfg)) bad(g.text);
  if (cfg.job.enabled && !doneBy(ctx, cfg)) bad('Background learning is on, but no harness is picked for it: `friday agent update learning`');

  for (const r of cfg.job.enabled ? jobRunners(ctx, cfg) : []) if (!findCli(runnerCtx(ctx, cfg), r.harness, true)) bad(howToInstall(ctx, r.harness));
  for (const x of stoppedSchedules(ctx, cfg)) bad(`${x.text}. Say "catch up with Friday" in any chat to do what waits. To add the task again: \`friday agent update learning --with ${x.harness.id}/schedule\``);
  if (needsSchedule(ctx, cfg)) {
    const active = scheduleActive(ctx);
    if (active === false) bad(`${SCHEDULER_OFF}: \`friday sync\``);
    else if (active) good(`Your computer starts background work every ${plural(cfg.job.every, 'minute')}, last ${ago(ctx, lastRound(ctx))}.`);
  }

  section('Memory');
  for (const c of capStatus(ctx, cfg)) {
    const used = `${c.file}: ${c.used.toLocaleString('en-US')} of ${c.cap.toLocaleString('en-US')} characters`;
    if (c.used > c.cap) bad(`${used}. Every chat starts with it, so shorten it: \`friday edit ${c.file.replace('.md', '').toLowerCase()}\``);
    else good(used);
  }
  const gitError = gitLastError(ctx);
  if (gitError) bad(`The last change couldn't be saved to your memory's history: ${gitError}`);
  else if (isRepo(ctx)) good('Every change is kept: `friday undo --list`');

  section('Harnesses');
  const all = loadHarnesses(ctx);
  for (const l of brokenHarnesses(ctx)) bad(l);
  for (const a of all.filter((x) => cfg.harnesses.includes(x.id))) checkTool(ctx, cfg, a, good, bad);
  if (!cfg.harnesses.length && !cfg.waiting.length) bad("Friday isn't in any harness yet: `friday install`");
  const gone = all.filter((a) => cfg.harnesses.includes(a.id) && !detectHarness(ctx, a).detected);
  if (gone.length) lines.push(`  · ${list(gone.map((a) => a.name))}: has Friday's files, but isn't on this computer that Friday can see. To take them out: \`friday harness remove ${gone.map((a) => a.id).join(' ')}\``);
  const here = arrived(ctx, cfg);
  for (const a of here) bad(`${a.name} is on this computer now: \`friday sync\` adds Friday to it`);
  for (const a of all.filter((x) => cfg.waiting.includes(x.id) && !here.includes(x))) lines.push(`  · ${a.name}: not on this computer yet, and nothing was written for it`);
  const others = all.filter((a) => !cfg.harnesses.includes(a.id) && !cfg.waiting.includes(a.id) && detectHarness(ctx, a).detected);
  if (others.length) lines.push(`  · Also on this computer: ${list(others.map((a) => a.name))}. Add one: \`friday harness add ${others[0]!.id}\``);
  if (cfg.harnesses.includes('copilot') && cfg.harnesses.includes('claude')) {
    lines.push("  · VS Code can also read Claude Code's rules. If Copilot shows Friday twice there, keep it in one of the two: `friday harness remove claude`");
  }
  lines.push('', problems ? `${plural(problems, 'thing')} to fix.` : 'Everything is set up right.');
  return { lines, problems };
}

/** What a harness's own script got wrong, now or the last time a chat started. */
function scriptProblem(ctx: Ctx, a: HarnessSpec): string | undefined {
  if (!a.script) return undefined;
  try {
    if (a.transcripts?.format === 'script') scriptChats(ctx, a);
  } catch (e) {
    return (e as Error).message;
  }
  return hookTrouble(ctx, a);
}

function checkTool(ctx: Ctx, cfg: Config, a: HarnessSpec, good: (s: string) => void, bad: (s: string) => void): void {
  const command = a.mcp?.add[0];
  const target = instructionTarget(ctx, a);
  const text = readText(target);
  const body = renderInstructions(ctx, cfg, a);
  const own = a.instructions.mode === 'file';
  const actual = own ? text : extractBlock(text);
  if (actual === null) return bad(`${a.name}: Friday's part is gone from ${pretty(target, ctx)}: \`friday harness add ${a.id}\``);
  if (actual !== (own ? fileModeContent(a, body) : wrapBlock(body))) return bad(`${a.name} has an older copy of your memory: \`friday sync\``);
  const registered = cfg.mcp?.[a.id];
  // Without the tool's command its MCP server can't be added; the AI there uses Friday from the terminal, so that's fine.
  if (command && a.capabilities.mcp && !registered && !cfg.noMcp?.includes(a.id) && findBin(command, ctx)) return bad(`${a.name} doesn't have Friday's MCP server yet: \`friday sync\``);
  if (registered && registered.join('\0') !== serverCommand(ctx).join('\0')) return bad(`${a.name} starts Friday's MCP server from an old place: \`friday sync\``);
  const bytes = Buffer.byteLength(text ?? '');
  if (a.instructions.maxBytes && bytes > a.instructions.maxBytes * 0.75) return bad(`${pretty(target, ctx)} is nearly at the ${Math.round(a.instructions.maxBytes / 1000)} KB ${a.name} reads, and what's after that is ignored.`);
  const script = scriptProblem(ctx, a);
  if (script) return bad(`${script}. \`friday harness check ${a.id}\` tries it again.`);
  const idle = hooksIdle(ctx, a);
  if (idle) return bad(`${a.name}: my hooks haven't run in ${plural(idle, 'chat')} since they were added, so those chats started without your notes. ${a.hooks?.notice ?? `Restart ${a.name}. If that changes nothing, its settings may not allow hooks.`}`);
  good(`${a.name}: up to date, about ${(Math.ceil(body.length / 400) * 100).toLocaleString('en-US')} tokens in each chat`);
}
