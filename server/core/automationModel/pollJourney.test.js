'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pollJourney, matchesCancelTarget } = require('./pollJourney.mts');

const owner = { userId: 'owner', organizationId: 'org' };
const automation = { ...owner, id: 'auto' };
const scope = { ...owner, triggerKind: 'manual', automationId: 'auto', accept: leg => leg.allowed };
const root = { id: 'first', userId: owner.userId, triggerKind: 'manual', automationId: 'auto', startedByUserId: 'owner', allowed: true };
const middle = { ...root, id: 'middle', parentRunId: root.id, rootRunId: root.id };
const end = { ...middle, id: 'last', parentRunId: middle.id };
const poll = (legs, current = automation) => pollJourney({
    getAutomation: async () => current, getRunsInChain: async () => legs,
}, root, scope);

test('bridge polling follows parents even when timestamps or ids sort legs out of order', async () => {
    const journey = await poll([end, root, middle]);
    assert.deepEqual(journey, { legs: [root, middle, end], current: end });
    assert.deepEqual(await poll([root]), { legs: [root], current: root });
});

test('the current owner and organisation must still match, as must every leg and bridge grant', async () => {
    for (const change of [{ userId: 'other' }, { organizationId: 'other' }, { id: 'other' }]) {
        assert.equal(await poll([root], { ...automation, ...change }), null);
    }
    for (const change of [
        { allowed: false }, { userId: 'other' }, { startedByUserId: 'other' }, { triggerKind: 'studio_app' },
        { automationId: 'other' }, { organizationId: 'other' }, { rootRunId: 'other' }, { parentRunId: 'other' },
    ]) {
        assert.equal(await poll([root, { ...middle, ...change }, end]), null);
    }
    assert.equal(await poll([root, middle, { ...end, parentRunId: root.id }]), null);
    assert.equal(await poll([root, end]), null);
    assert.equal(await poll([middle, end]), null);
    assert.equal(await poll([root, null]), null);
});

test('stale cancellation targets do not follow a new leg or an answered wait', () => {
    const target = { expectedLegId: 'leg', expectedStepId: 'step' };
    const run = { id: 'leg', awaitingStepId: 'step', status: 'awaiting_time' };
    for (const status of ['awaiting_time', 'awaiting_callback', 'awaiting_form', 'awaiting_approval']) {
        assert.equal(matchesCancelTarget({ ...run, status }, target), true);
    }
    assert.equal(matchesCancelTarget({ ...run, id: 'next' }, target), false);
    assert.equal(matchesCancelTarget({ ...run, status: 'running' }, target), false);
    assert.equal(matchesCancelTarget(run, { expectedStepId: 'earlier' }), false);
    assert.equal(matchesCancelTarget(run, {}), true);
});
