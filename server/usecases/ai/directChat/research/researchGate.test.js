/**
 * Who may start an Investigate turn, and how many at once (./researchGate.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchGate.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertResearchAllowed, acquireResearchSlot, runningFor, openResearch } = require('./researchGate.mts');
const { fakeTurn, limits } = require('../../../../testUtils/researchTurn.testkit');

const deps = (beta) => ({
    hasBeta: async () => beta,
    locale: async () => 'nl',
    translate: async (locale, key) => `${locale}:${key}`,
});

test('without the beta: a 403 research_not_enabled with the translated sentence', async () => {
    await assert.rejects(assertResearchAllowed({ session: {} }, 'u1', deps(false)), (e) => {
        assert.equal(e.status, 403);
        assert.equal(e.code, 'research_not_enabled');
        assert.equal(e.message, 'nl:chat_research.not_enabled');
        return true;
    });
    await assertResearchAllowed({ session: {} }, 'u1', deps(true));
});

test('a failing beta lookup refuses', async () => {
    const failing = { ...deps(true), hasBeta: async () => { throw new Error('db down'); } };
    await assert.rejects(assertResearchAllowed(null, 'u1', failing), { code: 'research_not_enabled' });
});

test('slots are capped per person, the release is idempotent, 0 is unlimited', () => {
    const a = acquireResearchSlot('slot-user', 2);
    const b = acquireResearchSlot('slot-user', 2);
    assert.equal(acquireResearchSlot('slot-user', 2), null);
    assert.ok(acquireResearchSlot('other-user', 2), 'another person is not affected');
    assert.equal(runningFor('slot-user'), 2);
    a();
    a();
    assert.equal(runningFor('slot-user'), 1);
    b();
    assert.equal(runningFor('slot-user'), 0);
    const many = Array.from({ length: 5 }, () => acquireResearchSlot('free-user', 0));
    assert.ok(many.every(Boolean));
    many.forEach((release) => release());
    assert.equal(runningFor('free-user'), 0);
});

test('busy: the research_busy error, the response ends, no run is made', async () => {
    const hold = acquireResearchSlot('busy-user', 1);
    const turn = fakeTurn({ userId: 'busy-user' });
    const opened = await openResearch(turn, limits({ concurrentPerUser: 1 }), deps(true));
    assert.equal(opened, false);
    assert.deepEqual(turn.events, [{ event: 'error', data: { error: 'nl:chat_research.busy', code: 'research_busy', errorType: 'transient' } }]);
    assert.equal(turn.res.writableEnded, true);
    assert.equal(turn.research, null);
    hold();
});

test('a free slot puts the run on the turn; its release frees the slot once', async () => {
    const turn = fakeTurn({ userId: 'open-user' });
    assert.equal(await openResearch(turn, limits({ concurrentPerUser: 1, maxMinutes: 1 }), deps(true)), true);
    assert.ok(turn.research.runId);
    assert.equal(runningFor('open-user'), 1);
    turn.research.release();
    turn.research.release();
    assert.equal(runningFor('open-user'), 0);
});

test("without limits handed in, the run gets its organisation's limits (researchLimitsFor)", async () => {
    const asked = [];
    const turn = fakeTurn({ userId: 'org-limits-user', userOrgForTiers: 'org-b' });
    const gate = { ...deps(true), limitsFor: async (orgId) => { asked.push(orgId); return limits({ concurrentPerUser: 1, maxSteps: 2 }); } };
    assert.equal(await openResearch(turn, undefined, gate), true);
    assert.deepEqual(asked, ['org-b']);
    assert.equal(turn.research.limits.maxSteps, 2);
    turn.research.release();
});
