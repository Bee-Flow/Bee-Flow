import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { checkVectors } from './vectorCheck.mjs';

const vectors = JSON.parse(fs.readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));

test('the server reproduces and opens every recorded exchange', () => {
    assert.ok(vectors.cases.length >= 4);
    assert.deepEqual(checkVectors(vectors), []);
});

test('vectors.json is what its generator writes', () => {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('./vectors.gen.mjs', import.meta.url)), '--check'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
});

test('a changed byte in a recorded exchange is noticed', () => {
    const changed = structuredClone(vectors);
    const ct = changed.cases[0].request.ct;
    changed.cases[0].request.ct = (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1);
    const problems = checkVectors(changed);
    assert.ok(problems.length > 0);
    assert.match(problems.join('\n'), /login/);
});
