import { serverCommand } from './mcp-register.js';
import { type Ctx, pretty } from './context.js';
import type { Config } from './config.js';
import { readText } from './fsx.js';
import { extractBlock, wrapBlock } from './block.js';
import { capStatus } from './memory.js';
import { fileModeContent, instructionTarget, renderInstructions, resolveCommand } from './instructions.js';
import { detectAdapter, loadAdapters } from './adapters/registry.js';
import { gitLastError, isRepo } from './git.js';

export interface DoctorResult {
  lines: string[];
  problems: number;
}

const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function doctor(ctx: Ctx, cfg: Config): DoctorResult {
  const lines: string[] = [];
  let problems = 0;
  const warn = (s: string) => {
    lines.push(`  ! ${s}`);
    problems++;
  };

  lines.push(`Friday home  ${pretty(ctx.fridayHome, ctx)}  (history: ${isRepo(ctx) ? 'git' : 'off'})`);
  const gitError = gitLastError(ctx);
  if (gitError) warn(`last history commit failed: ${gitError}`);
  lines.push(`Command      ${resolveCommand(ctx, cfg)}`);
  lines.push('');
  lines.push('Always-loaded memory');
  for (const c of capStatus(ctx, cfg)) {
    const over = c.used > c.cap;
    lines.push(`  ${over ? '!' : ' '} ${c.file.padEnd(12)} ${String(c.used).padStart(5)} / ${c.cap} chars${over ? '  over cap: trim it, it costs tokens in every session' : ''}`);
    if (over) problems++;
  }

  lines.push('');
  lines.push('Tools');
  const adapters = loadAdapters(ctx);
  for (const a of adapters) {
    const installed = cfg.harnesses.includes(a.id);
    const det = detectAdapter(ctx, a);
    const label = `${a.id.padEnd(8)} ${a.name.padEnd(38)}`;
    if (!installed) {
      lines.push(det.detected ? `  + ${label} found, not installed → friday install ${a.id}` : `  · ${label} not found`);
      continue;
    }
    const target = instructionTarget(ctx, a);
    const text = readText(target);
    const body = renderInstructions(ctx, cfg, a);
    const expected = a.instructions.mode === 'file' ? fileModeContent(a, body) : wrapBlock(body);
    const actual = a.instructions.mode === 'file' ? text : extractBlock(text);
    let state: string;
    if (actual === null) {
      state = 'MISSING → friday install ' + a.id;
      problems++;
    } else if (actual !== expected) {
      state = 'stale → friday sync';
      problems++;
    } else state = 'current';
    lines.push(`  ✓ ${label} ${pretty(target, ctx)} · ${state} · ~${k(Math.ceil(body.length / 4))} tokens`);
    if (a.mcp && a.capabilities.mcp) {
      const reg = cfg.mcp?.[a.id];
      const now = serverCommand(ctx);
      lines.push(
        !reg
          ? `      mcp: not registered → friday sync (needs the ${a.mcp.add[0]} CLI on PATH)`
          : reg.join('\0') === now.join('\0')
            ? '      mcp: registered as "friday"'
            : '      mcp: registered with an old command (Friday or Node moved) → friday sync',
      );
    }
    if (a.instructions.maxBytes && text && Buffer.byteLength(text) > a.instructions.maxBytes * 0.75) {
      warn(`${pretty(target, ctx)} is ${k(Buffer.byteLength(text))}B; ${a.name} stops reading at ${k(a.instructions.maxBytes)}B (shared with project files).`);
    }
  }

  const has = (id: string) => cfg.harnesses.includes(id);
  if (has('copilot') && has('claude')) {
    lines.push('');
    lines.push('  note: VS Code can also load ~/.claude/rules. If Copilot in VS Code shows Friday twice, uninstall one of them there.');
  }
  if (!cfg.harnesses.length) {
    lines.push('');
    lines.push('  Nothing installed yet. Run `friday install` to add Friday to every tool found on this machine.');
  }
  return { lines, problems };
}
