// Run after `tsc`: records which commit and branch this build came from in dist/src/build.json, so
// `friday --version` and `friday sync` can show whether the build in use is the one just pulled. `friday update`
// checks files out without a branch, so it names the one it follows in FRIDAY_REF ('' for a release).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const git = (...args) => {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
};
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
// Checked out by hand without a branch (`git checkout --detach origin/main`): the branch of origin that is at this commit.
const at = () => {
  const names = (git('for-each-ref', '--points-at', 'HEAD', '--format=%(refname:lstrip=3)', 'refs/remotes/origin') ?? '').split('\n').filter((n) => n && n !== 'HEAD');
  return names.includes('main') ? 'main' : names[0];
};
const branch = process.env.FRIDAY_REF ?? (git('symbolic-ref', '--short', '-q', 'HEAD') || at());
const info = { version, commit: git('rev-parse', '--short=7', 'HEAD'), branch: branch || undefined, dirty: git('status', '--porcelain', '--untracked-files=no') ? true : undefined, built: new Date().toISOString() };
writeFileSync(new URL('../dist/src/build.json', import.meta.url), `${JSON.stringify(info, null, 2)}\n`);
