import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.join(import.meta.dirname, 'resolve-shipped-images.sh');
const PREFIX = 'ghcr.io/bee-flow';

// A history of four commits and a registry whose tags say which commit built which service.
function setup(tagsByService) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resolve-shipped-'));
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    const commits = [];
    for (let i = 0; i < 4; i++) {
        git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', `c${i}`);
        commits.push(git('rev-parse', 'HEAD'));
    }
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const registry = path.join(dir, 'registry');
    fs.mkdirSync(registry);
    for (const [svc, built] of Object.entries(tagsByService(commits))) {
        fs.writeFileSync(path.join(registry, svc), built.map(c => `dev-sha-${c}\nrc-1-1\n`).join(''));
    }
    // crane ls <prefix>/<svc>; crane digest <prefix>/<svc>:<tag> (a digest derived from the tag).
    fs.writeFileSync(path.join(bin, 'crane'), `#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  ls) cat "${registry}/\${2##*/}" ;;
  digest) ref="\${2##*/}"; echo "sha256:$(printf '%s' "$ref" | sha256sum | cut -c1-64)" ;;
esac
`, { mode: 0o755 });
    const run = commit => {
        const plan = path.join(dir, 'plan.txt');
        const result = spawnSync('bash', [SCRIPT, commit, plan], { cwd: dir, encoding: 'utf8',
            env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, IMAGE_PREFIX: PREFIX } });
        const lines = result.status === 0 ? fs.readFileSync(plan, 'utf8').trim().split('\n').map(l => l.split(' ')) : [];
        return { status: result.status, out: result.stdout + result.stderr, plan: Object.fromEntries(lines.map(([svc, c, d]) => [svc, { commit: c, digest: d }])) };
    };
    return { commits, run, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const digestOf = (svc, commit) => `sha256:${execFileSync('sha256sum', { input: `${svc}:dev-sha-${commit}`, encoding: 'utf8' }).slice(0, 64)}`;

test('each service ships its newest image at or before the release commit, never a later one', t => {
    const r = setup(c => ({ server: [c[0], c[2], c[3]], 'agent-hub': [c[1]], 'pwt-runner': [c[0], c[2], c[3]], guard: [c[0]] }));
    t.after(r.cleanup);
    const { status, plan } = r.run(r.commits[2]);
    assert.equal(status, 0);
    assert.deepEqual(plan, {
        server: { commit: r.commits[2], digest: digestOf('server', r.commits[2]) },
        'agent-hub': { commit: r.commits[1], digest: digestOf('agent-hub', r.commits[1]) },
        'pwt-runner': { commit: r.commits[2], digest: digestOf('pwt-runner', r.commits[2]) },
        guard: { commit: r.commits[0], digest: digestOf('guard', r.commits[0]) },
    });
});
test('a missing required service fails, a missing optional one is left out', t => {
    const r = setup(c => ({ server: [c[0]], 'pwt-runner': [c[0]], classify: [] }));
    t.after(r.cleanup);
    const { status, out } = r.run(r.commits[3]);
    assert.equal(status, 1);
    assert.match(out, /No agent-hub image built at or before/);
    const ok = setup(c => ({ server: [c[0]], 'agent-hub': [c[0]], 'pwt-runner': [c[0]] }));
    t.after(ok.cleanup);
    const result = ok.run(ok.commits[3]);
    assert.equal(result.status, 0);
    assert.deepEqual(Object.keys(result.plan), ['server', 'agent-hub', 'pwt-runner']);
    assert.match(result.out, /guard: no image built at or before/);
});
test('server and pwt-runner from different commits fail the Playwright lockstep', t => {
    const r = setup(c => ({ server: [c[2]], 'agent-hub': [c[0]], 'pwt-runner': [c[1]] }));
    t.after(r.cleanup);
    const { status, out } = r.run(r.commits[3]);
    assert.equal(status, 1);
    assert.match(out, /they must ship together/);
});
