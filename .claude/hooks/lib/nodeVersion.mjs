// The Node a checkout pins in its .nvmrc, as a command for a hook to spawn.
// The hook process itself runs on whatever Node is first on PATH; a test run on another
// major than the checkout pins fails on native modules and on crypto that major lacks.
// Same major as the hook: that Node. Otherwise fnm, when it is installed. Otherwise null.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const majorOf = (v) => String(v).trim().replace(/^v/, '').split('.')[0];

export function pinnedVersion(repo) {
  try {
    return readFileSync(path.join(repo, '.nvmrc'), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

export function nodeCommand(repo, args, { current = process.version, execPath = process.execPath, hasFnm } = {}) {
  const pinned = pinnedVersion(repo);
  if (!pinned || majorOf(pinned) === majorOf(current)) return [execPath, args];
  const fnm = hasFnm ?? spawnSync('fnm', ['--version'], { stdio: 'ignore' }).status === 0;
  if (!fnm) return null;
  return ['fnm', ['exec', `--using=${pinned}`, '--', 'node', ...args]];
}
