// @typecheck
/**
 * The run row carries its profile: createRun stores it in run_profile, rowToRun
 * hands the stored one back (NULL on a legacy row), and profileOfRun derives a
 * legacy row's profile from its columns. Against a real Postgres (pglite).
 *
 * Run: cd server && node --test stores/automationStore/runs.profile.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { createRunWith } = require('./runs');
const { buildRunUpdate } = require('./runUpdate');
const { runStartId } = require('../../shared/automation/runStartId.mts');
const { randomUUID } = require('node:crypto');
const { rowToRun } = require('./rowMappers');
const { profileFor, profileOfRun } = require('../../core/automationModel/runProfile.mts');
const migration = require('../../migrations/automation-run-profile-2026-11');

const { pg, db } = pgliteDb();
const run = (/** @type {string} */ sql, /** @type {unknown[]} */ params) => db.query(sql, params);
const read = async (/** @type {string} */ id) => rowToRun((await pg.query('SELECT * FROM automation_runs WHERE id = $1', [id])).rows[0]);

before(async () => {
    await pg.exec(`
        CREATE TABLE automation_runs (
            id TEXT PRIMARY KEY, automation_id TEXT NOT NULL, version INTEGER, user_id TEXT NOT NULL,
            trigger_kind TEXT NOT NULL, trigger_payload JSONB, mode TEXT NOT NULL DEFAULT 'live', status TEXT NOT NULL,
            started_at TIMESTAMPTZ, parent_run_id TEXT, root_run_id TEXT, root_step_id TEXT,
            is_test BOOLEAN NOT NULL DEFAULT FALSE, started_by_user_id TEXT, caller_agent_id TEXT,
            caller_conversation_id TEXT, connections_mode TEXT, cancel_requested BOOLEAN NOT NULL DEFAULT FALSE
        );
        CREATE TABLE automation_approvals (id TEXT PRIMARY KEY);
        CREATE TABLE automation_form_pages (id TEXT PRIMARY KEY);
        CREATE TABLE automation_form_sessions (id TEXT PRIMARY KEY);
    `);
    await migration.up({ exec: (sql) => pg.exec(sql) });
});
after(async () => { await pg.close(); });

test('createRun stores the profile and rowToRun hands it back', async () => {
    const profile = profileFor({ mode: 'live', triggerKind: 'manual_step', startedByUserId: 'u1', partial: { mode: 'only', targetStepId: 'appr' } }, {});
    const id = await createRunWith(run, {
        automationId: 'a1', version: 2, userId: 'owner', triggerKind: 'manual_step', mode: 'live',
        isTest: true, startedByUserId: 'u1', runProfile: profile,
    });
    const row = await read(id);
    assert.deepEqual(row?.profile, profile);
    assert.deepEqual(profileOfRun(row), profile);
    assert.equal(row?.isTest, true);
});

test('a row without a profile reads back null and derives the legacy one', async () => {
    const id = await createRunWith(run, { automationId: 'a1', version: 1, userId: 'owner', triggerKind: 'webhook', mode: 'live' });
    const row = await read(id);
    assert.equal(row?.profile, null);
    const derived = profileOfRun(row);
    assert.equal(derived.kind, 'production');
    assert.equal(derived.holdsMarker, true);
    assert.deepEqual(derived.approverSeat, { kind: 'configured' });
});

test('one correlated start creates one run across concurrent submissions and survives other starts', async () => {
    const startRequestId = randomUUID();
    const args = {
        automationId: 'a1', version: 2, userId: 'owner', triggerKind: 'manual', startedByUserId: 'starter', startRequestId,
    };
    const id = runStartId('a1', 'starter', startRequestId);
    const results = await Promise.allSettled([createRunWith(run, args), createRunWith(run, args)]);
    assert.deepEqual(results.filter(x => x.status === 'fulfilled'), [{ status: 'fulfilled', value: id }]);
    assert.equal(results.find(x => x.status === 'rejected')?.reason.code, 'run_start_exists');
    assert.equal((await read(id))?.startedByUserId, 'starter');
    assert.equal(runStartId('a1', 'starter', startRequestId.toUpperCase()), id);
    assert.notEqual(await createRunWith(run, { ...args, startedByUserId: 'other' }), id);
    assert.notEqual(await createRunWith(run, { ...args, automationId: 'a2' }), id);
    assert.notEqual(await createRunWith(run, { ...args, startRequestId: randomUUID() }), id);
    assert.notEqual(await createRunWith(run, { ...args, startedByUserId: null }), id);
});

test('the guarded pause transition writes the checkpoint with its status and never overwrites it after a race', async () => {
    const profile = profileFor({ mode: 'live' });
    const id = await createRunWith(run, { automationId: 'a', version: 3, userId: 'owner', triggerKind: 'manual', runProfile: profile });
    const paused = { ...profile, walk: { v: 1, completed: ['t', 'send'], boundary: 'gate', pending: ['wait'] } };
    const update = (status, next) => buildRunUpdate(id, { status, profile: next }, { status: 'running', notCancelled: true });
    await pg.query("UPDATE automation_runs SET status = 'running' WHERE id = $1", [id]);
    const start = await read(id);
    const first = update('awaiting_approval', paused);
    const late = update('awaiting_form', profile);
    assert.ok(first && late);
    assert.equal(start.status, 'running');
    assert.equal((await run(first.sql, first.params)).rowCount, 1);
    assert.equal((await run(late.sql, late.params)).rowCount, 0);
    const row = await read(id);
    assert.equal(row.status, 'awaiting_approval');
    assert.deepEqual(row.profile, paused);
    assert.deepEqual(profileOfRun(row), profile);
});
