// @typecheck
/**
 * A task that starts on an event needs its steps or an agent (./coworkStepsNeeded.mts): neither comes off while the
 * other is not there, for every kind of event.
 *
 * Run: cd server && node --test usecases/coworkStepsNeeded.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { assertMayLoseSteps, assertMayLoseAgent } = require('./coworkStepsNeeded.mts');
const { removePlan } = require('./coworkPlan.mts');
const { chooseMode } = require('./coworkSetup.mts');

const EVENTS = ['app_event', 'webhook', 'row', 'file', 'after_cowork'];
const refused = (/** @type {any} */ e) => e.status === 409 && e.code === 'cowork_needs_steps';

test('the steps stay on a task that starts on an event and has no agent', () => {
    for (const triggerKind of EVENTS) {
        assert.throws(() => assertMayLoseSteps({ triggerKind }), refused, triggerKind);
        assert.doesNotThrow(() => assertMayLoseSteps({ triggerKind, agentId: 'a1' }));
    }
    assert.doesNotThrow(() => assertMayLoseSteps({ triggerKind: 'schedule' }));
});

test('an approval choice cannot disappear when the owner changes how the task runs', async () => {
    for (const independence of ['asks_everything', 'asks_before_sending']) {
        const item = { id: 's1', userId: 'u1', independence, planAutomationId: 'plan' };
        await assert.rejects(removePlan({ item }, /** @type {any} */ ({})), refused);
        await assert.rejects(chooseMode({ item, mode: 'ai' }, /** @type {any} */ ({})), refused);
    }
    const setup = { askFirst: true };
    assert.throws(() => assertMayLoseSteps({ setup }), refused);
    assert.doesNotThrow(() => assertMayLoseSteps({ setup, independence: 'on_its_own' }));
});

test('the agent stays on a task that starts on an event and has no steps, nor is getting any', () => {
    for (const triggerKind of EVENTS) assert.throws(() => assertMayLoseAgent({ triggerKind, agentId: 'a1' }), refused, triggerKind);
    for (const over of [{ planId: 'p' }, { planAutomationId: 'a' }, { setup: { steps: 'wanted' } }]) assert.doesNotThrow(() => assertMayLoseAgent({ triggerKind: 'row', ...over }));
    assert.doesNotThrow(() => assertMayLoseAgent({ triggerKind: 'schedule' }));
});

test('taking the steps off, and letting the AI work it out, both ask it and change nothing', async () => {
    const item = /** @type {any} */ ({ id: 's1', userId: 'u1', triggerKind: 'webhook', planAutomationId: 'a', agentId: null });
    const untouched = /** @type {any} */ (new Proxy({}, { get: () => { throw new Error('nothing may be read or written'); } }));
    await assert.rejects(removePlan({ item }, { ...untouched, store: untouched }), refused);
    await assert.rejects(chooseMode({ item, mode: 'ai' }, /** @type {any} */ ({ store: untouched })), refused);
});
