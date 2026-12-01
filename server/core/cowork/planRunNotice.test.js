/**
 * How a notification step of a plan run announces itself in the bell (./planRunNotice.mts).
 *
 * Run: cd server && node --test core/cowork/planRunNotice.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { planRunNotice } = require('./planRunNotice.mts');

const store = (plans) => ({ getPlanOfAutomationRun: async (id) => plans[id] ?? null });

test('a run a Cowork item started announces itself as Cowork, with the way to the item', async () => {
    assert.deepStrictEqual(await planRunNotice({ runId: 'run-1', rootRunId: 'run-1' }, store({ 'run-1': { scheduleId: 'w1' } })),
        { category: 'cowork', taskId: 'w1', link: '/app/cowork/w1' });
});

test('a journey that continued after a pause is found by its first run', async () => {
    assert.strictEqual((await planRunNotice({ runId: 'run-2', rootRunId: 'run-1' }, store({ 'run-1': { scheduleId: 'w1' } })))?.taskId, 'w1');
});

test('a run of an automation of its own is no Cowork notice', async () => {
    assert.strictEqual(await planRunNotice({ runId: 'run-9' }, store({})), null);
    assert.strictEqual(await planRunNotice({}, store({})), null);
});
