// @typecheck
/**
 * A start that throws while it asks whether it may run (the policy cannot be read, the item's budget pause fails) after
 * an event or a mail claimed its row closes that row with the error, instead of leaving it open for the reaper. The
 * store is the real module with its writes replaced per test.
 *
 * Run: cd server && node --test core/cowork/coworkRunner.startThrow.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const coworkStore = require('../../stores/coworkStore');
const { executeCowork } = require('./coworkRunner');

const OPEN_POLICY = { readOnly: false, unattendedApps: null, monthlyBudget: null };
const item = /** @type {any} */ ({ id: 'cw-1', userId: 'u1', title: 'Inbox', prompt: 'Sort the mail.', agentId: 'a-1', repeatInterval: null, daysOfWeek: null, nextRunAt: null, planId: null, setup: null });

/** @param {Record<string, unknown>} over */
function world(over) {
    const told = /** @type {any[]} */ ([]);
    const ran = /** @type {any[]} */ ([]);
    mock.method(coworkStore, 'markError', async (...args) => { told.push(['markError', ...args]); return true; });
    mock.method(coworkStore, 'releaseRun', async (...args) => { told.push(['releaseRun', ...args]); });
    const deps = /** @type {any} */ ({
        policyOf: async () => OPEN_POLICY, orgRefusal: async () => null, budgetRefusal: async () => null,
        executeTask: async () => { ran.push(true); },
        ...over,
    });
    return { told, ran, deps };
}

afterEach(() => mock.restoreAll());

test('the policy cannot be read: the row an event claimed closes with the error, and the error still reaches the caller', async () => {
    const { told, ran, deps } = world({ policyOf: async () => { throw new Error('config down'); } });
    await assert.rejects(executeCowork(item, { trigger: { runId: 'run-ev' } }, deps), /config down/);
    assert.deepEqual(ran, []);
    assert.equal(told.length, 1);
    const [op, id, err, close] = told[0];
    assert.deepEqual([op, id, close.runId], ['markError', 'cw-1', 'run-ev']);
    assert.match(String(err?.message ?? err), /config down/);
});

test('the item budget pause throws: the same for a mail row', async () => {
    const { told, deps } = world({ budgetRefusal: async () => { throw new Error('pause failed'); } });
    await assert.rejects(executeCowork(item, { trigger: { runId: 'run-mail' } }, deps), /pause failed/);
    assert.deepEqual(told.map((t) => [t[0], t[3]?.runId]), [['markError', 'run-mail']]);
});

test('a start that holds no row of its own has nothing to close', async () => {
    const { told, deps } = world({ policyOf: async () => { throw new Error('config down'); } });
    await assert.rejects(executeCowork(item, { due: true }, deps), /config down/);
    assert.deepEqual(told, []);
});
