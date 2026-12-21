'use strict';

/**
 * The waiting publication through the check (goLive/gate.mts) with the real waiting book on PGlite
 * (./waitingPublication.testkit.js): a publication asked in one server process, whose round is lost
 * with that process, is published by the round another process runs, as the person who asked and
 * with what they asked; and a publication nobody followed for days is never published by a later round.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/waitingPublication.gate.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { goLiveGate, requestFullRound } = require('./gate.mts');
const { variant, gateWorld, publishThrough, testRow, report } = require('./goLive.testkit');
const { waitingWorld } = require('./waitingPublication.testkit');

const db = waitingWorld();
test.before(() => db.setUp());
test.after(() => db.close());

const tests = [testRow('t_a', 'approve', 'act_approve')];
const request = { isPublished: true, goLiveAcks: ['k'] };

/** Process A takes the publication and starts its round, then stops; process B runs "Run every test". */
async function askInAThenRunInB(name, beforeB = () => {}) {
    const w = gateWorld({ tests });
    const resumed = [];
    const idle = async () => ({ running: false, jobId: null });
    const bookA = db.book();
    const bookB = db.book({ resumeOf: () => async (...asked) => { resumed.push(asked); return { ok: true, publishedVersion: 9 }; } });
    const def = variant((d) => { d.meta.name = name; }).def;
    const lostRound = async () => ({ started: true, jobId: 'job_a' });
    const asked = await publishThrough(goLiveGate, { ...w, deps: { ...w.deps, waiting: bookA, startRound: lostRound, runningRound: idle } }, def, { acks: ['k'], request });
    assert.equal(asked.status, 202);
    beforeB();
    const rounds = [];
    const depsB = { ...w.deps, waiting: bookB, runningRound: idle, startRound: async (req) => { rounds.push(req); return { started: true, jobId: 'job_b' }; } };
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: true, publishedDefinition: w.published };
    assert.equal((await requestFullRound({ app, def, actorId: 'owner' }, depsB)).started, true);
    await rounds[0].onResult(report('passed', tests));
    return { w, resumed, fingerprint: asked.body.goLive.fingerprint, status: await bookA.status('app_1') };
}

test('a round that ends in another process publishes the request, as the person who asked', async () => {
    const { w, resumed, status, fingerprint } = await askInAThenRunInB('Orders 20');
    assert.deepEqual(resumed, [['app_1', 'owner', { ...request, expectedFingerprint: fingerprint }]]);
    assert.equal(w.resumed, 0, "process A's own continuation died with it");
    assert.deepEqual([status.state, status.publishedVersion], ['published', 9]);
});

test('a publication nobody followed for days is ended before a later round, never published by it', async () => {
    const { resumed, status } = await askInAThenRunInB('Orders 21', () => { db.clock.at += 3 * 24 * 60 * 60 * 1000; });
    assert.deepEqual(resumed, []);
    assert.deepEqual([status.state, status.msg], ['refused', { key: 'studio_golive.waiting_interrupted' }]);
});
