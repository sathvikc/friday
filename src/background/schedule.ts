import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Ctx } from '../lib/context.js';
import { type Config, saveConfig } from '../home/config.js';
import { cacheFile, findBin, readJson, readText, removePath, writeText } from '../lib/fsx.js';
import { activitySources } from './activity.js';
import { loadPrograms } from './programs.js';
import { selfArgv } from '../app/self.js';

/**
 * Runs `friday job run` every `job.every` minutes with the operating system's own scheduler, so no
 * Friday process stays resident:
 * - macOS: a LaunchAgent, ~/Library/LaunchAgents/friday.job.plist (label friday.job)
 * - Linux: a systemd user timer, ~/.config/systemd/user/friday-job.{service,timer}; crontab when
 *   systemd isn't there, as one line marked `# friday-job`
 * - Windows: a Task Scheduler task named friday-job
 * All three come back by themselves after a restart, once the user signs in (cron: with the computer).
 * Files are written first; activating them needs the scheduler's CLI, and when it's missing Friday
 * prints the command to run. A chat starts a round too (`roundFromChat`), which covers a computer that just
 * woke up and one whose IT blocks scheduled tasks.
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
  const r = spawnSync(bin, argv.slice(1), { env: ctx.env, encoding: 'utf8', input, timeout: 30_000, windowsHide: true });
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
    if (!changed && scheduleActive(ctx)) return { status: 'active', files: [plist!] };
    run(ctx, ['launchctl', 'bootout', `gui/${uid}/${LABEL}`]);
    run(ctx, ['launchctl', 'enable', `gui/${uid}/${LABEL}`]);
    const r = run(ctx, ['launchctl', 'bootstrap', `gui/${uid}`, plist!]);
    return r.ok ? { status: 'active', files: [plist!] } : { status: 'written', files: [plist!], manual: `launchctl bootstrap gui/${uid} ${sh(plist!)}` };
  }
  if (ctx.platform === 'linux') {
    const [service, timer] = scheduleFiles(ctx);
    writeText(ctx, service!, `[Unit]\nDescription=Friday: distill finished AI sessions into memory\n\n[Service]\nType=oneshot\nNice=10\nStandardOutput=append:${logFile(ctx)}\nStandardError=append:${logFile(ctx)}\nExecStart=${argv.map(sh).join(' ')}\n`);
    writeText(ctx, timer!, `[Unit]\nDescription=Run Friday's background job every ${every} minutes\n\n[Timer]\nOnBootSec=1min\n${repeats(every)}\n\n[Install]\nWantedBy=timers.target\n`);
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
    const file = path.join(ctx.fridayHome, '.cache', `${UNIT}.xml`);
    writeText(ctx, file, taskXml(argv, every));
    const create = ['schtasks', '/Create', '/F', '/TN', UNIT, '/XML', file];
    if (ctx.dryRun) return { status: 'written', files: [] };
    return run(ctx, create).ok ? { status: 'active', files: [] } : { status: 'none', files: [], manual: create.map(win).join(' ') };
  }
  return { status: 'none', files: [] };
}

/**
 * When the timer fires again: on the clock where that divides evenly, because only such a timer catches up on a time
 * the computer slept through or was off (`Persistent`); every so many minutes awake otherwise.
 */
function repeats(every: number): string {
  if (60 % every === 0) return `OnCalendar=*:0/${every}\nPersistent=true`;
  if (every % 60 === 0 && 24 % (every / 60) === 0) return `OnCalendar=0/${every / 60}:00\nPersistent=true`;
  return `OnUnitActiveSec=${every}min`;
}

/**
 * The task in full, because `schtasks /SC MINUTE` leaves Microsoft's defaults: not started on battery, and stopped
 * when the plug comes out. `--detach` makes the round go on by itself, so the console window the task opens is gone
 * at once. Hiding it altogether takes `conhost --headless`, which company security tools report as an attack.
 */
function taskXml(argv: string[], every: number): string {
  const [command, ...args] = [...argv, '--detach'];
  return `<?xml version="1.0"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Friday's background work, every ${every} minutes</Description></RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <Repetition><Interval>PT${every}M</Interval></Repetition>
      <StartBoundary>2026-01-01T00:00:00</StartBoundary>
    </TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(command!)}</Command><Arguments>${xml(args.map(win).join(' '))}</Arguments></Exec></Actions>
</Task>
`;
}

/** Whether the computer's scheduler has Friday's entry and will run it; undefined when it can't be asked. */
export function scheduleActive(ctx: Ctx): boolean | undefined {
  if (ctx.platform === 'darwin') return findBin('launchctl', ctx) ? run(ctx, ['launchctl', 'print', `gui/${os.userInfo().uid}/${LABEL}`]).ok : undefined;
  if (ctx.platform === 'win32') {
    if (!findBin('schtasks', ctx)) return undefined;
    const task = run(ctx, ['schtasks', '/Query', '/TN', UNIT, '/XML']);
    // The task's own switch; the words `schtasks` prints otherwise depend on the language of Windows.
    return task.ok && !/<Settings>[\s\S]*<Enabled>false<\/Enabled>[\s\S]*<\/Settings>/.test(task.out);
  }
  if (readText(scheduleFiles(ctx)[1] ?? '') !== null) {
    const timer = run(ctx, ['systemctl', '--user', 'is-active', `${UNIT}.timer`]);
    // It answers `inactive` when it looked; anything else is systemd itself out of reach, as over some ssh sessions.
    return timer.ok ? true : /^(inactive|failed|unknown)$/m.test(timer.out) ? false : undefined;
  }
  return findBin('crontab', ctx) ? run(ctx, ['crontab', '-l']).out.includes(CRON_MARK) : undefined;
}

/** What `friday status` and `friday doctor` say about an entry that is gone or switched off. */
export const SCHEDULER_OFF = "Your computer's scheduler doesn't start background work, so it only runs when you open a chat";

/** What to tell the user when the scheduler couldn't be set up. */
export function scheduleProblem(s: ScheduleReport): string | undefined {
  return s.manual && `! Your computer's scheduler couldn't be set up, so background work only starts when you open a chat. To let it start by itself, run:\n      ${s.manual}`;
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
export function needsSchedule(ctx: Ctx, cfg: Config): boolean {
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

// ---------- rounds ----------

const roundFile = (ctx: Ctx) => cacheFile(ctx, 'round.json');

/** When the last background round started, whoever started it. */
export function lastRound(ctx: Ctx): string | undefined {
  return readJson<{ at?: string }>(roundFile(ctx), {}).at;
}

export function noteRound(ctx: Ctx): void {
  writeText(ctx, roundFile(ctx), `${JSON.stringify({ at: ctx.now().toISOString() })}\n`);
}

/** Start a round in a process of its own, which goes on when this one ends. What it says goes to job.log. */
export function detachRound(ctx: Ctx): void {
  ctx.detach(jobArgv(ctx), { log: logFile(ctx) });
}

/** A chat started: when the last round is older than the schedule allows, start one, without keeping the chat waiting. */
export function roundFromChat(ctx: Ctx, cfg: Config): boolean {
  if (!needsSchedule(ctx, cfg)) return false;
  const last = lastRound(ctx);
  if (last && ctx.now().getTime() - Date.parse(last) < cfg.job.every * 60_000) return false;
  noteRound(ctx); // first, so chats opened together start one
  detachRound(ctx);
  return true;
}
