// @typecheck
/**
 * What routes/cowork.js does with a task's set-up, on the real router, use case and stores (PGlite behind db.js; only
 * the session gates are opened): a new task keeps what its owner chose on the confirmation, one that waits for its
 * steps neither starts now nor runs by hand, and the run history says how each run ended in its owner's words.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/cowork.setup.pg.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');

const h = require('../testUtils/routeHarness');
const { coworkOnEngine } = require('../core/cowork/coworkEngine.testkit');

const { pg, store } = coworkOnEngine('u-setup');
h.openGates();
const api = h.serve('/api/cowork', require('./cowork'), { user: { id: 'u-setup', organizationId: null } });
after(api.close);

const BASE = { title: 'Meeting overview', prompt: 'Summarise my meetings', nextRunAt: new Date().toISOString() };
const flush = () => new Promise((resolve) => setTimeout(resolve, 50));
const runsOf = async (/** @type {string} */ id) => (await pg.query('SELECT id FROM cowork_runs WHERE schedule_id = $1', [id])).rows.length;

test('a new task keeps what its owner chose, waits for its steps, and neither starts now nor runs by hand', async () => {
    const res = await api.call('POST', '/api/cowork', { body: { ...BASE, enabledApps: ['fireflies'], startNow: true, setup: { steps: true, sendsTo: ['me', 'sam@example.com', 'SAM@example.com'] } } });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual([res.body.setup.steps, res.body.setup.sendsTo], ['wanted', { me: true, others: ['sam@example.com'] }]);
    const id = res.body.id;
    await flush();
    const item = await store.getSchedule(id);
    assert.deepStrictEqual([item?.enabledApps, item?.setup?.steps, item?.isActive, item?.prompt], [['fireflies'], 'wanted', true, BASE.prompt], 'its sentence stays as written');
    assert.strictEqual(await runsOf(id), 0, 'nothing ran before its steps are approved');

    const now = await api.call('POST', `/api/cowork/${id}/run-now`);
    assert.deepStrictEqual([now.status, now.body.code], [409, 'cowork_waits_for_steps']);
    assert.strictEqual((await api.call('GET', `/api/cowork/${id}`)).body.setup.steps, 'wanted', 'the task says so itself');
});

test('retrying a confirmation after a lost response never creates or starts another assignment', async () => {
    const body = { ...BASE, nextRunAt: '2099-01-23T08:00:00Z', setup: { steps: true } };
    const headers = { 'Idempotency-Key': 'first-confirmation' };
    const first = await api.call('POST', '/api/cowork', { body, headers });
    assert.strictEqual(first.status, 200);
    const retry = await api.call('POST', '/api/cowork', { body: { ...body, startNow: true }, headers });
    assert.deepStrictEqual([retry.status, retry.body.code], [409, 'cowork_already_created']);
    assert.deepStrictEqual(retry.body.details, { id: first.body.id });
    assert.strictEqual(await runsOf(first.body.id), 0);
    const another = await api.call('POST', '/api/cowork', { body, headers: { 'Idempotency-Key': 'new-confirmation' } });
    assert.strictEqual(another.status, 200);
    assert.notStrictEqual(another.body.id, first.body.id);
});

test('a stale setup page cannot discard a task switched on in another tab', async () => {
    const body = { ...BASE, nextRunAt: '2099-01-23T08:00:00Z', setup: { steps: true } };
    const make = async () => {
        const res = await api.call('POST', '/api/cowork', { body });
        assert.strictEqual(res.status, 200);
        return `/api/cowork/${res.body.id}`;
    };
    const unused = await make();
    assert.strictEqual((await api.call('DELETE', unused + '?onlySetup=true')).body.success, true);
    assert.strictEqual((await api.call('GET', unused)).status, 404);
    const live = await make();
    assert.strictEqual((await api.call('PUT', live + '/setup', { body: { mode: 'ai' } })).status, 200);
    assert.strictEqual((await api.call('DELETE', live + '?onlySetup=true')).status, 409);
    assert.strictEqual((await api.call('DELETE', live + '?onlySetup=false')).status, 400);
    assert.strictEqual((await api.call('GET', live)).body.isActive, true);
});

test('a repeated pause stays paused and a stale resume preserves an intervening hold', async () => {
    const nextRunAt = '2099-01-23T08:00:00.000Z';
    const body = { ...BASE, nextRunAt, repeatInterval: 'biweekly', daysOfWeek: ['fri'], timeOfDay: '09:00', timezone: 'Europe/Amsterdam' };
    const created = await api.call('POST', '/api/cowork', { body });
    assert.strictEqual(created.status, 200);
    const id = created.body.id;
    const url = `/api/cowork/${id}`;
    const change = (/** @type {boolean} */ active) => api.call('PUT', url, { body: active ? { isActive: true, resumeFrom: 'owner' } : { isActive: false } });
    assert.strictEqual((await change(false)).body.success, true);
    assert.strictEqual((await change(false)).body.success, true);
    assert.strictEqual((await store.getSchedule(id))?.inactiveReason, 'owner');
    assert.strictEqual((await change(true)).body.success, true);
    assert.strictEqual((await store.getSchedule(id))?.nextRunAt, nextRunAt);
    await change(false);
    await store.updateSchedule(id, { isActive: false, inactiveReason: 'review' });
    assert.strictEqual((await change(true)).status, 409);
    assert.strictEqual((await api.call('POST', url + '/toggle')).status, 409);
    assert.strictEqual((await store.getSchedule(id))?.inactiveReason, 'review');
    assert.strictEqual(await runsOf(id), 0);
});

test('a lost confirmation is still recoverable when it filled the last slot', async () => {
    const userId = 'u-last-slot';
    const last = h.serve('/api/cowork', require('./cowork'), { user: { id: userId, organizationId: null } });
    const body = { ...BASE, nextRunAt: '2099-01-23T08:00:00Z' };
    const post = (/** @type {string} */ key) => last.call('POST', '/api/cowork', { body, headers: { 'Idempotency-Key': key } });
    try {
        const { maxSchedules } = (await last.call('GET', '/api/cowork')).body;
        for (let i = 1; i < maxSchedules; i++) await store.createSchedule({ ...body, userId });
        const first = await post('last-slot');
        assert.strictEqual(first.status, 200);
        const retry = await post('last-slot');
        assert.deepStrictEqual([retry.status, retry.body.details], [409, { id: first.body.id }]);
        const other = await post('other');
        assert.deepStrictEqual([other.status, other.body.code, other.body.details], [400, 'cowork_limit', undefined]);
        assert.strictEqual(await store.getScheduleCount(userId), maxSchedules);
    } finally {
        await last.close();
    }
});

test('the set-up of a new task is checked: recipients are "me" or an address, and nothing unknown', async () => {
    for (const setup of [{ sendsTo: ['sam'] }, { sendsTo: ['sam@example'] }, { sendsTo: 'me' }, { steps: 'yes' }, { askFirst: 1 }, { mode: 'ai' }, { sendsTo: Array.from({ length: 22 }, (_, i) => `p${i}@example.com`) }]) {
        assert.strictEqual((await api.call('POST', '/api/cowork', { body: { ...BASE, setup } })).status, 400, JSON.stringify(setup));
    }
});

test('a task that is the AI\'s keeps who it sends to; one without a set-up has none', async () => {
    const chosen = await api.call('POST', '/api/cowork', { body: { ...BASE, nextRunAt: new Date(Date.now() + 86_400_000).toISOString(), setup: { steps: false, sendsTo: ['sam@example.com'], askFirst: false } } });
    assert.deepStrictEqual(chosen.body.setup, { steps: null, cause: null, since: null, sendsTo: { me: false, others: ['sam@example.com'] }, askFirst: false, canUndo: false });
    const plain = await api.call('POST', '/api/cowork', { body: { ...BASE, nextRunAt: new Date(Date.now() + 86_400_000).toISOString() } });
    assert.strictEqual(plain.body.setup, null);
});

test('the run history says how each run ended in its owner\'s words; the raw error stays beside it', async () => {
    const item = await store.createSchedule({ userId: 'u-setup', title: 'Friday digest', prompt: 'Summarise.', nextRunAt: new Date(Date.now() + 86_400_000).toISOString() });
    const error = 'You no longer have permission to use "no_such_tool". Ask your organisation admin to re-enable this integration, or remove the step from the automation.';
    await pg.query(`INSERT INTO cowork_runs (id, schedule_id, user_id, status, trigger_kind, started_at, finished_at, error) VALUES ('run-ok', $1, 'u-setup', 'success', 'schedule', NOW() - INTERVAL '1 hour', NOW(), NULL), ('run-bad', $1, 'u-setup', 'error', 'schedule', NOW(), NOW(), $2)`, [item?.id, error]);
    const res = await api.call('GET', `/api/cowork/${item?.id}/runs`);
    assert.deepStrictEqual(res.body.runs.map((/** @type {any} */ r) => [r.id, r.plain]), [['run-bad', 'An app this assignment uses is no longer allowed.'], ['run-ok', null]]);
    assert.strictEqual(res.body.runs[0].error, error);
});

test('a completed one-off from before pause reasons can still be given a new time', async () => {
    const userId = 'u-setup';
    const old = await store.createSchedule({ ...BASE, userId, nextRunAt: '2021-01-11T09:00:00Z' });
    const id = old.id;
    await pg.query('UPDATE cowork_schedules SET is_active = FALSE, inactive_reason = NULL, last_run_at = next_run_at WHERE id = $1', [id]);
    assert.strictEqual((await store.getSchedule(id))?.inactiveReason, 'ended');
    const nextRunAt = '2099-01-23T09:00:00.000Z';
    const res = await api.call('PUT', `/api/cowork/${id}`, { body: { nextRunAt } });
    assert.strictEqual(res.status, 200);
    const moved = await store.getSchedule(id);
    assert.deepStrictEqual([moved?.nextRunAt, moved?.isActive, moved?.inactiveReason], [nextRunAt, true, null]);
    assert.strictEqual(await runsOf(id), 0);
});
