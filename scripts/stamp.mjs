// Run after `tsc`: records which commit and branch this build came from in dist/src/build.json, so
// `friday --version` and `friday sync` can show whether the build in use is the one just pulled.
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
const info = { version, commit: git('rev-parse', '--short', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), dirty: git('status', '--porcelain', '--untracked-files=no') ? true : undefined, built: new Date().toISOString() };
writeFileSync(new URL('../dist/src/build.json', import.meta.url), `${JSON.stringify(info, null, 2)}\n`);
