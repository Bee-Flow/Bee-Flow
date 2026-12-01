// @typecheck
/**
 * The bell notice of a run that failed (./failureNotice.mts): the sentence of its history, in the owner's language,
 * never the raw error; and no notice at all for what its owner ended themselves (core/aiTaskRunner.js failRun).
 *
 * Run: cd server && node --test core/cowork/failureNotice.test.js
 */

'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert');
const { failureNotice } = require('./failureNotice.mts');
const { planOf } = require('./plan/plan.testkit');

const TASK = { id: 's1', userId: 'u1', title: 'Radar' };
const localeOf = async () => 'en';

test('the step by its title, never the error', async () => {
    const definition = planOf([{ id: 'read', type: 'set', label: 'Read the orders', fields: {} }]);
    const notice = await failureNotice(TASK, { message: 'TypeError: x is undefined at 10.0.0.7' }, { runId: 'r1', outcome: { kind: 'step_failed', stepId: 'read', errorClass: 'ToolError' } }, { localeOf, definitionOf: async () => definition });
    assert.deepStrictEqual(notice, { title: '"Radar" did not finish', message: '\'Read the orders\' did not work.' });
});

test('a code says its reason, and a step that cannot be read costs its name only', async () => {
    assert.match((await failureNotice(TASK, { message: 'x' }, { outcome: { kind: 'budget' } }, { localeOf })).message, /AI budget/);
    const unread = await failureNotice(TASK, { message: 'x' }, { runId: 'r1', outcome: { kind: 'step_failed', stepId: 'read' } }, { localeOf, definitionOf: async () => { throw new Error('gone'); } });
    assert.strictEqual(unread.message, 'A step did not work.');
});

test('what its owner stopped alarms nobody, and is kept as stopped', async () => {
    const notifications = require('../../stores/notificationStore');
    const told = mock.method(notifications, 'createNotification', async () => ({}));
    const { failRun } = require('../aiTaskRunner');
    const { RunStoppedError } = require('./runDeadline.mts');
    const closes = /** @type {any[]} */ ([]);
    const store = /** @type {any} */ ({ markError: async (/** @type {any[]} */ ...a) => { closes.push(a[2]); }, finishOneOff: async () => {} });
    await /** @type {any} */ (failRun)(TASK, new RunStoppedError(), { manual: true, store, close: { runId: 'r1' } });
    assert.deepStrictEqual(closes, [{ runId: 'r1', outcome: { kind: 'stopped' } }]);
    assert.strictEqual(told.mock.callCount(), 0);
    mock.restoreAll();
});
