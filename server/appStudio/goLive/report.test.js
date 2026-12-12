'use strict';

/**
 * The full round (goLive/report.mts): one check per app at a time (the job row is the lock),
 * every test of the app with its revision, unchanged parts listed as run, one retry on infra.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/report.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { startFullRound, runningRound, roundProgress, removedTests, buildReport } = require('./report.mts');

function fakeJobs() {
    const jobs = [];
    return {
        jobs,
        port: {
            start: async (appId, tableId, kind) => {
                if (jobs.some((j) => j.appId === appId && j.status === 'running')) return null;
                jobs.push({ appId, tableId, kind, status: 'running', jobId: String(jobs.length + 1), rows: 2, done: 0, startedAt: '2026-12-11T10:00:00.000Z' });
                return String(jobs.length);
            },
            beat: async (jobId, p) => { Object.assign(jobs[Number(jobId) - 1], { done: p.done }); return true; },
            finish: async (jobId, status) => { jobs[Number(jobId) - 1].status = status; },
            latest: async (appId) => [...jobs].reverse().find((j) => j.appId === appId) ?? null,
        },
    };
}

const tests = [
    { id: 't_a', name: 'approve', kind: 'action', revision: 2, status: 'passed' },
    { id: 't_b', name: 'intake', kind: 'action', revision: 5, status: 'passed' },
];

function request(onResult, affected = ['t_a']) {
    return { appId: 'app_1', ownerId: 'owner', fingerprint: 'fp', testCount: 2, revisions: new Map([['t_a', 2], ['t_b', 5]]), affected: new Set(affected), onResult };
}

test('the round runs every test with tier full; unchanged parts are run, not skipped', async () => {
    const { port } = fakeJobs();
    const calls = [];
    let result = null;
    const deps = { jobs: () => port, log: { warn() {} }, runTests: async (args) => { calls.push(args); return { verdict: 'passed', tests }; } };
    const r = await startFullRound(request(async (round) => { result = round; }), deps);
    await r.done;
    assert.deepEqual(calls, [{ appId: 'app_1', tier: 'full' }]);
    assert.deepEqual(result.tests.map((t) => [t.id, t.revision, t.status, t.part]), [['t_a', 2, 'passed', 'changed'], ['t_b', 5, 'passed', 'unchanged']]);
    const doc = buildReport({ tier: 'full', fingerprint: 'fp', parts: {}, platformVersion: 'v1', round: result });
    assert.deepEqual(doc.counts, { tests: 2, passed: 2 });
});

test('a second check of the same app does not start next to the first', async () => {
    const { port } = fakeJobs();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const deps = { jobs: () => port, log: { warn() {} }, runTests: async () => { await gate; return { verdict: 'passed', tests }; } };
    const first = await startFullRound(request(async () => {}), deps);
    const second = await startFullRound(request(async () => {}), deps);
    assert.equal(first.started, true);
    assert.equal(second.started, false);
    assert.deepEqual(await runningRound('app_1', deps), { running: true, jobId: '1' });
    release();
    await first.done;
    assert.equal((await runningRound('app_1', deps)).running, false);
});

test('infra runs once more, labelled as the retry', async () => {
    const { port } = fakeJobs();
    const verdicts = ['infra', 'passed'];
    let result = null;
    const deps = { jobs: () => port, log: { warn() {} }, runTests: async () => ({ verdict: verdicts.shift(), tests }) };
    await (await startFullRound(request(async (round) => { result = round; }), deps)).done;
    assert.equal(result.verdict, 'passed');
    assert.equal(result.retried, true);
});

test('a test of the previous publication that is gone is named', () => {
    assert.deepEqual(removedTests({ tests: [{ id: 't_a', name: 'approve', revision: 2 }, { id: 't_x', name: 'old', revision: 1 }] }, [{ id: 't_a' }]), [{ id: 't_x', name: 'old', revision: 1 }]);
    assert.deepEqual(removedTests(null, [{ id: 't_a' }]), []);
});

test('the round says how far it is: each test that ends is written to its job at once', async () => {
    const { port } = fakeJobs();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const seen = [];
    const deps = {
        jobs: () => port, log: { warn() {} },
        runTests: async (_args, _user, onProgress) => {
            onProgress(1, 2);
            await Promise.resolve();
            seen.push(await roundProgress('app_1', deps));
            await held;
            onProgress(2, 2);
            return { verdict: 'passed', tests };
        },
    };
    assert.equal(await roundProgress('app_1', deps), null, 'no check yet');
    const r = await startFullRound(request(async () => {}), deps);
    while (!seen.length) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(seen[0], { running: true, done: 1, total: 2, startedAt: '2026-12-11T10:00:00.000Z' });
    release();
    await r.done;
    assert.deepEqual(await roundProgress('app_1', deps), { running: false, done: 2, total: 2, startedAt: '2026-12-11T10:00:00.000Z' });
});

test('a round that ends without a handled result says so: it threw, its handler threw, or it lost its job', async () => {
    const ends = async (deps, onResult) => {
        let told = 0;
        await (await startFullRound({ ...request(onResult), onLost: async () => { told += 1; } }, deps)).done;
        return told;
    };
    const quiet = { warn() {} };
    const withJobs = (runTests) => { const { port } = fakeJobs(); return { jobs: () => port, log: quiet, runTests }; };
    assert.equal(await ends(withJobs(async () => { throw new Error('runner down'); }), async () => {}), 1);
    const green = () => withJobs(async () => ({ verdict: 'passed', tests }));
    assert.equal(await ends(green(), async () => { throw new Error('report not saved'); }), 1);
    const taken = fakeJobs();
    const lostJob = { jobs: () => ({ ...taken.port, beat: async () => false }), log: quiet, runTests: async () => ({ verdict: 'passed', tests }) };
    assert.equal(await ends(lostJob, async () => { throw new Error('never called'); }), 1);
    assert.equal(await ends(green(), async () => {}), 0, 'a handled result is no loss');
});
