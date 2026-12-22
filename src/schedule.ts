import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Ctx } from './context.js';
import { type Config, saveConfig } from './config.js';
import { findBin, readText, removePath, writeText } from './fsx.js';
import { activitySources } from './activity.js';
import { loadPrograms } from './programs.js';
import { selfArgv } from './self.js';

/**
 * Runs `friday job run` every `job.every` minutes with the operating system's own scheduler, so no
 * Friday process stays resident:
 * - macOS: a LaunchAgent, ~/Library/LaunchAgents/friday.job.plist (label friday.job)
 * - Linux: a systemd user timer, ~/.config/systemd/user/friday-job.{service,timer}; crontab when
 *   systemd isn't there, as one line marked `# friday-job`
 * - Windows: a Task Scheduler task named friday-job
 * Files are written first; activating them needs the scheduler's CLI, and when it's missing Friday
 * prints the command to run.
 */

export const LABEL = 'friday.job';
const UNIT = 'friday-job';
const CRON_MARK = '# friday-job';

export function jobArgv(ctx: Ctx): string[] {
  const argv = [...selfArgv(ctx), 'job', 'run', '--scheduled'];
  if (ctx.fridayHome !== path.join(ctx.home, '.friday')) argv.push('--home', ctx.fridayHome);
  return argv;
}

export interface ScheduleReport {
  status: 'active' | 'written' | 'removed' | 'none';
  files: string[];
  /** A command the user runs when Friday couldn't activate the schedule itself. */
  manual?: string;
}

function run(ctx: Ctx, argv: string[], input?: string): { ok: boolean; out: string } {
  const bin = findBin(argv[0]!, ctx);
  if (!bin) return { ok: false, out: `${argv[0]} not found` };
  const r = spawnSync(bin, argv.slice(1), { env: ctx.env, encoding: 'utf8', input, timeout: 30_000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sh = (a: string) => (/^[\w./:=@-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
const win = (a: string) => (/^[\w./:=@\\-]+$/.test(a) ? a : `"${a}"`);

export function scheduleFiles(ctx: Ctx): string[] {
  if (ctx.platform === 'darwin') return [path.join(ctx.home, 'Library', 'LaunchAgents', `${LABEL}.plist`)];
  if (ctx.platform === 'linux') {
    const dir = path.join(ctx.env.XDG_CONFIG_HOME || path.join(ctx.home, '.config'), 'systemd', 'user');
    return [path.join(dir, `${UNIT}.service`), path.join(dir, `${UNIT}.timer`)];
  }
  return [];
}

function logFile(ctx: Ctx): string {
  return path.join(ctx.fridayHome, '.cache', 'job.log');
}

export function installSchedule(ctx: Ctx, cfg: Config): ScheduleReport {
  const argv = jobArgv(ctx);
  const every = Math.max(5, Math.round(cfg.job.every));
  if (ctx.platform === 'darwin') {
    const [plist] = scheduleFiles(ctx);
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${argv.map((a) => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>StartInterval</key><integer>${every * 60}</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>${xml(logFile(ctx))}</string>
  <key>StandardErrorPath</key><string>${xml(logFile(ctx))}</string>
</dict>
</plist>
`;
    const changed = writeText(ctx, plist!, body);
    if (ctx.dryRun) return { status: 'written', files: [plist!] };
    const uid = String(os.userInfo().uid);
    if (changed) run(ctx, ['launchctl', 'bootout', `gui/${uid}/${LABEL}`]);
    const r = changed ? run(ctx, ['launchctl', 'bootstrap', `gui/${uid}`, plist!]) : { ok: true, out: '' };
    return r.ok ? { status: 'active', files: [plist!] } : { status: 'written', files: [plist!], manual: `launchctl bootstrap gui/${uid} ${sh(plist!)}` };
  }
  if (ctx.platform === 'linux') {
    const [service, timer] = scheduleFiles(ctx);
    writeText(ctx, service!, `[Unit]\nDescription=Friday: distill finished AI sessions into memory\n\n[Service]\nType=oneshot\nNice=10\nExecStart=${argv.map(sh).join(' ')}\n`);
    writeText(ctx, timer!, `[Unit]\nDescription=Run Friday's background job every ${every} minutes\n\n[Timer]\nOnBootSec=5min\nOnUnitActiveSec=${every}min\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n`);
    if (ctx.dryRun) return { status: 'written', files: [service!, timer!] };
    if (findBin('systemctl', ctx)) {
      const r = run(ctx, ['systemctl', '--user', 'daemon-reload']);
      const e = r.ok ? run(ctx, ['systemctl', '--user', 'enable', '--now', `${UNIT}.timer`]) : r;
      if (e.ok) return { status: 'active', files: [service!, timer!] };
    }
    // No user systemd (containers, WSL without it): crontab, one marked line.
    removePath(ctx, service!);
    removePath(ctx, timer!);
    const line = `*/${every} * * * * ${argv.map(sh).join(' ')} >> ${sh(logFile(ctx))} 2>&1 ${CRON_MARK}`;
    const current = run(ctx, ['crontab', '-l']);
    if (findBin('crontab', ctx)) {
      const kept = (current.ok ? current.out : '').split('\n').filter((l) => l.trim() && !l.includes(CRON_MARK));
      const r = run(ctx, ['crontab', '-'], `${[...kept, line].join('\n')}\n`);
      if (r.ok) return { status: 'active', files: [] };
    }
    return { status: 'none', files: [], manual: `(crontab -l 2>/dev/null; echo ${sh(line)}) | crontab -` };
  }
  if (ctx.platform === 'win32') {
    const tr = argv.map(win).join(' ');
    const create = ['schtasks', '/Create', '/F', '/SC', 'MINUTE', '/MO', String(every), '/TN', UNIT, '/TR', tr];
    if (ctx.dryRun) return { status: 'written', files: [] };
    const r = run(ctx, create);
    return r.ok ? { status: 'active', files: [] } : { status: 'none', files: [], manual: create.map(win).join(' ') };
  }
  return { status: 'none', files: [] };
}

export function removeSchedule(ctx: Ctx): ScheduleReport {
  const files: string[] = [];
  if (ctx.platform === 'darwin') {
    const [plist] = scheduleFiles(ctx);
    if (readText(plist!) !== null) {
      if (!ctx.dryRun) run(ctx, ['launchctl', 'bootout', `gui/${os.userInfo().uid}/${LABEL}`]);
      if (removePath(ctx, plist!)) files.push(plist!);
    }
  } else if (ctx.platform === 'linux') {
    const [service, timer] = scheduleFiles(ctx);
    if (readText(timer!) !== null && !ctx.dryRun) run(ctx, ['systemctl', '--user', 'disable', '--now', `${UNIT}.timer`]);
    for (const f of [service!, timer!]) if (removePath(ctx, f)) files.push(f);
    const current = run(ctx, ['crontab', '-l']);
    if (current.ok && current.out.includes(CRON_MARK) && !ctx.dryRun) {
      const kept = current.out.split('\n').filter((l) => l.trim() && !l.includes(CRON_MARK));
      run(ctx, ['crontab', '-'], kept.length ? `${kept.join('\n')}\n` : '');
      files.push('crontab');
    }
  } else if (ctx.platform === 'win32' && !ctx.dryRun) {
    if (run(ctx, ['schtasks', '/Delete', '/F', '/TN', UNIT]).ok) files.push(`Task Scheduler: ${UNIT}`);
  }
  return { status: files.length ? 'removed' : 'none', files };
}

/** Something the user turned on has to run by itself: background learning, a program, or a source to look at. */
function needsSchedule(ctx: Ctx, cfg: Config): boolean {
  if (!cfg.harnesses.length) return false;
  return cfg.job.enabled || (cfg.activity.enabled && activitySources(cfg).length > 0) || loadPrograms(ctx).some((p) => p.enabled);
}

/**
 * Make the scheduler match friday.json: running when there is background work, gone when there isn't. The first time it
 * is on, sessions from now on count as live, and `backfill` says how far back it reads besides.
 */
export function applySchedule(ctx: Ctx, cfg: Config, backfill?: number | 'all'): ScheduleReport {
  if (backfill !== undefined) cfg.job.backfillDays = backfill;
  if (!needsSchedule(ctx, cfg)) {
    if (backfill !== undefined) saveConfig(ctx, cfg);
    return removeSchedule(ctx);
  }
  if (cfg.job.enabled) cfg.job.liveFrom ??= ctx.now().toISOString();
  cfg.job.path = ctx.env.PATH ?? ctx.env.Path ?? cfg.job.path;
  saveConfig(ctx, cfg);
  return installSchedule(ctx, cfg);
}
