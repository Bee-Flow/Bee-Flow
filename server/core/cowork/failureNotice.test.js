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

/** A store that records what a failed run writes on its item. */
function recordingStore(over = {}) {
    const wrote = /** @type {any[]} */ ([]);
    const rec = (/** @type {string} */ name) => async (/** @type {any[]} */ ...a) => { wrote.push([name, a[0], a[2]?.outcome?.kind]); };
    return { wrote, store: /** @type {any} */ ({ markError: rec('markError'), finishOneOff: rec('finishOneOff'), advanceSchedule: rec('advanceSchedule'), passMoment: rec('passMoment'), ...over }) };
}
const failing = async (/** @type {Error} */ err, /** @type {object} */ opts, /** @type {any} */ store) => {
    const told = mock.method(require('../../stores/notificationStore'), 'createNotification', async () => ({}));
    await /** @type {any} */ (require('../aiTaskRunner').failRun)(TASK, err, { store, close: { runId: 'r1' }, ...opts });
    const count = told.mock.callCount();
    mock.restoreAll();
    return count;
};

test('a run that was closed meanwhile writes nothing on its item and tells nobody', async () => {
    const { RunTakenOverError } = require('./runDeadline.mts');
    const { wrote, store } = recordingStore();
    assert.deepStrictEqual([await failing(new RunTakenOverError(), { manual: false }, store), wrote], [0, []]);
    const late = recordingStore({ markError: async () => false });
    assert.strictEqual(await failing(new Error('boom'), { manual: true }, late.store), 0, 'its row was closed before it failed');
});

test('a run by hand that its owner stopped does not let the moment that came meanwhile start after it', async () => {
    const { RunStoppedError } = require('./runDeadline.mts');
    const { wrote, store } = recordingStore();
    await failing(new RunStoppedError(), { manual: true }, store);
    assert.deepStrictEqual(wrote, [['passMoment', 's1', undefined], ['markError', 's1', 'stopped']]);
    const failed = recordingStore();
    await failing(new Error('boom'), { manual: true }, failed.store);
    assert.deepStrictEqual(failed.wrote, [['markError', 's1', undefined]], 'one that failed leaves its moment');
});

test('a provider that refuses the key is kept as the AI that is not available', async () => {
    const { wrote, store } = recordingStore();
    await failing(Object.assign(new Error('Unauthorized'), { status: 401 }), { manual: true }, store);
    assert.deepStrictEqual(wrote, [['markError', 's1', 'ai_unavailable']]);
});
