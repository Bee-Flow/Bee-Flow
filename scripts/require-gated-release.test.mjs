import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.join(import.meta.dirname, 'require-gated-release.sh');
const SHA = 'a'.repeat(40);
const TAG = 'v2026.12.03';
const plan = { server: `sha256:${'1'.repeat(64)}`, 'agent-hub': `sha256:${'2'.repeat(64)}`, 'pwt-runner': `sha256:${'3'.repeat(64)}` };
const planText = digests => Object.entries(digests).map(([svc, digest]) => `${svc} ${SHA} ${digest}`).join('\n') + '\n';

// runs: [{ id, artifacts: { <attempt>: digests } }] newest first; tagged: the digests :<TAG> already names.
function check({ runs = [], tagged = {}, event = 'release' } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'require-gated-'));
    try {
        const bin = path.join(dir, 'bin');
        fs.mkdirSync(bin);
        fs.writeFileSync(path.join(dir, 'runs.txt'), runs.map(r => `${r.id} https://github.com/o/r/actions/runs/${r.id}\n`).join(''));
        for (const run of runs) for (const [attempt, digests] of Object.entries(run.artifacts || {})) {
            const target = path.join(dir, 'artifacts', String(run.id), `shipped-images-${attempt}`);
            fs.mkdirSync(target, { recursive: true });
            fs.writeFileSync(path.join(target, 'shipped-images.txt'), planText(digests));
        }
        fs.mkdirSync(path.join(dir, 'tags'));
        for (const [svc, digest] of Object.entries(tagged)) fs.writeFileSync(path.join(dir, 'tags', svc), digest);
        // gh api ... prints what the --jq filter would; gh run download copies a run's artifacts.
        fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  api) cat "${dir}/runs.txt" ;;
  run) id="$3"; out=""; while [[ $# -gt 0 ]]; do [[ "$1" == --dir ]] && out="$2"; shift; done
       [[ -d "${dir}/artifacts/$id" ]] || { echo "no valid artifacts found to download" >&2; exit 1; }
       mkdir -p "$out"; cp -r "${dir}/artifacts/$id/." "$out/" ;;
esac
`, { mode: 0o755 });
        fs.writeFileSync(path.join(bin, 'crane'), `#!/usr/bin/env bash
ref="\${2##*/}"; svc="\${ref%%:*}"; tag="\${ref#*:}"
[[ "$tag" == "${TAG}" && -f "${dir}/tags/$svc" ]] && cat "${dir}/tags/$svc" && exit 0
exit 1
`, { mode: 0o755 });
        const planFile = path.join(dir, 'plan.txt');
        fs.writeFileSync(planFile, planText(plan));
        const result = spawnSync('bash', [SCRIPT, SHA, TAG, planFile], { encoding: 'utf8',
            env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, IMAGE_PREFIX: 'ghcr.io/bee-flow', REPO: 'o/r', GITHUB_EVENT_NAME: event } });
        return { status: result.status, out: result.stdout + result.stderr };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('a green prod run that gated exactly these images lets the release through', () => {
    const { status, out } = check({ runs: [{ id: 7, artifacts: { 1: plan } }] });
    assert.equal(status, 0, out);
    assert.match(out, /passed the gates of https:\/\/github\.com\/o\/r\/actions\/runs\/7/);
});
test('without such a run, or when the run gated other images, the release does not move :latest', () => {
    for (const runs of [[], [{ id: 7 }], [{ id: 7, artifacts: { 1: { ...plan, server: `sha256:${'9'.repeat(64)}` } } }], [{ id: 7, artifacts: { 1: { server: plan.server } } }]]) {
        const { status, out } = check({ runs });
        assert.equal(status, 1, out);
        assert.match(out, /No green channel=prod run of build-push-ghcr.yml on aaaaaaaaa gated these images/);
    }
});
test('the way out it gives works: a prod run while main is at that commit, then publishing the release again', () => {
    // A published release that failed here is turned back into a draft (release-latest.yml unpublish-on-failure):
    // publishing it again starts this check anew, while dispatching release-latest leaves it a draft.
    const published = check({ event: 'release' }).out;
    assert.match(published, /while main is at aaaaaaaaa/);
    assert.match(published, /gh release edit v2026\.12\.03 --draft=false/);
    assert.doesNotMatch(published, /gh workflow run release-latest\.yml/);
    // Publishing an existing release again by hand (workflow_dispatch) leaves it published: dispatch again.
    assert.match(check({ event: 'workflow_dispatch' }).out, /gh workflow run release-latest\.yml -f tag=v2026\.12\.03/);
});
test('an older green run still counts when a newer one has no artifact', () => {
    assert.equal(check({ runs: [{ id: 9 }, { id: 7, artifacts: { 1: plan } }] }).status, 0);
});
test('after a re-run the highest attempt decides', () => {
    const other = { ...plan, 'agent-hub': `sha256:${'8'.repeat(64)}` };
    assert.equal(check({ runs: [{ id: 7, artifacts: { 1: other, 2: plan } }] }).status, 0);
    assert.equal(check({ runs: [{ id: 7, artifacts: { 1: plan, 2: other } }] }).status, 1);
});
test('publishing a release again passes when every image already carries its tag', () => {
    assert.equal(check({ tagged: plan }).status, 0);
    // One image that the tag does not name yet is a new release of that service: it needs the gate.
    assert.equal(check({ tagged: { ...plan, server: `sha256:${'9'.repeat(64)}` } }).status, 1);
});
