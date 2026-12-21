// @typecheck strict
/** Build the Linux Studio compiler sandbox during the server's own installation. */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

if (process.platform === 'linux') {
    mkdirSync('node_modules/.bin', { recursive: true });
    const run = spawnSync('cc', ['-O2', '-Wall', '-Wextra', 'scripts/studio-compiler.c', '-o', 'node_modules/.bin/studio-compiler'], { stdio: 'inherit' });
    if (run.error) throw run.error;
    if (run.status !== 0) throw new Error('Could not build the Linux Studio compiler sandbox.');
}
