// @typecheck
/**
 * Which cut-off runs of the clock may start again by themselves (./runRestart.mts): only one that is known to have
 * changed and sent nothing, and once per moment.
 *
 * Run: cd server && node --test core/cowork/runRestart.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { onlyReads, startsAgain } = require('./runRestart.mts');
const { fakeLookups } = require('./plan/plan.testkit');

const lookups = fakeLookups();
const read = { id: 'read', type: 'integration_action', tool: 'outlook_search' };
const think = { id: 'think', type: 'ai_step', prompt: 'Pick out the orders.' };
const send = { id: 'send', type: 'integration_action', tool: 'outlook_compose' };
const plan = (/** @type {object[]} */ ...steps) => ({ trigger: { kind: 'manual' }, steps, edges: [] });

const run = (over = {}) => ({ id: 'r1', scheduleId: 's1', automationRunId: null, triggerKind: 'schedule', planId: 'p1', ...over });
const facts = (/** @type {unknown} */ definition, cutOffBefore = 0) => ({ factsOf: async () => ({ definition, cutOffBefore }), lookups });
const never = { factsOf: async () => { throw new Error('not asked'); }, lookups };

test('a plan of steps that only read is told from one that changes or sends', () => {
    assert.strictEqual(onlyReads(plan(read, think), lookups), true);
    assert.strictEqual(onlyReads(plan(read, think, send), lookups), false);
    assert.strictEqual(onlyReads(plan({ id: 'tell', type: 'notification', title: 'Done' }), lookups), false);
    assert.strictEqual(onlyReads(plan({ id: 'ai', type: 'ai_step', allowTools: true }), lookups), false, 'tools that are not in the plan');
    assert.strictEqual(onlyReads(plan({ id: 'loop', type: 'loop', body: [send] }), lookups), false, 'a step inside a loop counts');
});

test('a plan that cannot be read, or has no steps, is not one that only reads', () => {
    for (const none of [null, undefined, 'text', {}, { steps: 'x' }, plan()]) assert.strictEqual(onlyReads(none, lookups), false);
});

test('a plan run without a run of the engine starts again, whatever its plan holds', async () => {
    assert.strictEqual(await startsAgain(run(), facts(plan(read, send))), true);
});

test('a plan run whose engine run began starts again only when every step reads', async () => {
    assert.strictEqual(await startsAgain(run({ automationRunId: 'engine-1' }), facts(plan(read, think))), true);
    assert.strictEqual(await startsAgain(run({ automationRunId: 'engine-1' }), facts(plan(read, send))), false);
});

test('once per moment: after an earlier cut-off of the same moment it is over', async () => {
    assert.strictEqual(await startsAgain(run(), facts(plan(read), 1)), false);
});

test('never a run without a plan, nor one its owner or an event started', async () => {
    assert.strictEqual(await startsAgain(run({ planId: null }), never), false);
    assert.strictEqual(await startsAgain(run({ triggerKind: 'manual' }), never), false);
    assert.strictEqual(await startsAgain(run({ triggerKind: 'webhook' }), never), false);
});

test('a run the store knows nothing to say about does not start again', async () => {
    assert.strictEqual(await startsAgain(run(), { factsOf: async () => null, lookups }), false);
});
