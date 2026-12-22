// CI: background work with the computer's real scheduler, on a throwaway machine. Friday has to be installed there.
// Turns on an agent that needs no model, has the scheduler start a round, and takes everything out again.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [cli] = process.argv.slice(2);
const home = path.join(os.homedir(), '.friday');
const friday = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
const sh = (cmd, ...args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}`.trim() };
};
const must = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `\n${detail}`}`);
  if (!ok) process.exitCode = 1;
  return ok;
};

fs.mkdirSync(path.join(home, 'programs'), { recursive: true });
fs.writeFileSync(path.join(home, 'programs', 'tick.md'), '---\nenabled: false\nevery: 5m\ncommand: ["node", "-e", "console.log(\'tick\')"]\n---\n');
const on = friday('program', 'on', 'tick');
const scheduled = must(!on.includes("couldn't be set up"), 'the scheduler took the entry', on);
const round = path.join(home, '.cache', 'round.json');

if (scheduled) {
  const doctor = spawnSync(process.execPath, [cli, 'doctor'], { encoding: 'utf8' }).stdout;
  must(doctor.includes('Your computer starts background work'), 'doctor sees it', doctor);
  if (process.platform === 'win32') {
    const xml = sh('schtasks', '/Query', '/TN', 'friday-job', '/XML').out;
    must(/<DisallowStartIfOnBatteries>false/.test(xml), 'runs on battery', xml);
    console.log(sh('schtasks', '/Query', '/TN', 'friday-job', '/V', '/FO', 'LIST').out);
  }
  fs.rmSync(round, { force: true });
  const timer = path.join(os.homedir(), '.config', 'systemd', 'user', 'friday-job.timer');
  const kick =
    process.platform === 'win32' ? ['schtasks', '/Run', '/TN', 'friday-job']
    : process.platform === 'darwin' ? ['launchctl', 'kickstart', '-k', `gui/${os.userInfo().uid}/friday.job`]
    : fs.existsSync(timer) ? ['systemctl', '--user', 'start', 'friday-job.service']
    : undefined;
  if (kick) {
    const r = sh(...kick);
    for (let i = 0; i < 60 && !fs.existsSync(round); i++) await new Promise((done) => setTimeout(done, 1000));
    const log = path.join(home, '.cache', 'job.log');
    must(fs.existsSync(round), `${kick[0]} started a round`, r.out);
    console.log(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '(no job.log)');
  } else console.log('cron: nothing to start by hand');
}

friday('program', 'off', 'tick');
const gone = process.platform === 'win32' ? sh('schtasks', '/Query', '/TN', 'friday-job') : process.platform === 'darwin' ? sh('launchctl', 'print', `gui/${os.userInfo().uid}/friday.job`) : sh('crontab', '-l');
must(process.platform === 'linux' ? !gone.out.includes('friday-job') : !gone.ok, 'the entry is gone when nothing needs it', gone.out);
