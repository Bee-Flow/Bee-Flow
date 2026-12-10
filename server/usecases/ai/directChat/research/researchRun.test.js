/**
 * The run state of an Investigate turn (./researchRun.mts): the stop signals, the soft stop, the release.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchRun.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkSoftStop, clientStopped, abortError, turnRoleModel } = require('./researchRun.mts');
const { fakeTurn, startRun } = require('../../../../testUtils/researchTurn.testkit');

test('the run\'s signal follows the client and the hard stop', () => {
    const a = fakeTurn();
    const runA = startRun(a);
    assert.equal(runA.signal.aborted, false);
    a.clientAbort.abort();
    assert.equal(runA.signal.aborted, true);
    assert.equal(clientStopped(a), true);
    runA.release();

    const b = fakeTurn();
    const runB = startRun(b);
    runB.hardStop.abort(new Error('research_hard_stop'));
    assert.equal(runB.signal.aborted, true);
    assert.equal(clientStopped(b), false, 'a hard stop is not the client');
    runB.release();
});

test('the soft stop: time or tokens, once, noted in limitsHit', () => {
    const turn = fakeTurn();
    const run = startRun(turn, { maxMinutes: 1, maxTokens: 100 }, {});
    assert.equal(checkSoftStop(run, run.startedAt), null);
    run.tokensUsed = 100;
    assert.equal(checkSoftStop(run, run.startedAt), 'tokens');
    run.deadlineAt = run.startedAt;
    assert.equal(checkSoftStop(run, run.startedAt + 1), 'tokens', 'the first one sticks');
    assert.deepEqual(run.snapshot.limitsHit, ['tokens']);
    run.release();
    const unlimited = startRun(fakeTurn(), { maxMinutes: 0, maxTokens: 0 });
    assert.equal(unlimited.deadlineAt, null);
    unlimited.tokensUsed = 10 ** 9;
    assert.equal(checkSoftStop(unlimited), null);
    unlimited.release();
});

test('release frees the slot once; emit survives a gone stream', () => {
    const turn = fakeTurn();
    const run = startRun(turn);
    run.release();
    run.release();
    assert.equal(run.released.count, 1);
    assert.equal(run.signal.aborted, true, 'a researcher still running stops with the turn');
    assert.equal(turn.clientAbort.signal.aborted, false, 'the turn\'s own signal is left alone');
    turn.send = () => { throw new Error('gone'); };
    assert.doesNotThrow(() => run.emit('swarm_sources', { found: 1, read: 0 }));
});

test('the turn\'s own model as a role model; an AbortError', () => {
    const turn = fakeTurn();
    assert.deepEqual(turnRoleModel(turn), { tier: 'swarm', modelId: 'm-swarm', adapter: turn.adapter, config: turn.config, apiKey: 'k', apiUrl: '', options: null });
    assert.equal(abortError().name, 'AbortError');
});
