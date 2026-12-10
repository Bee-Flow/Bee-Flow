// @typecheck
/**
 * The failure of an app's move as its row keeps it (studioPgMigrationIo.mts): the message, the
 * problems per field and the model version they are about; which apps a later look tries again
 * (a failed app whose model changed since); and the engine state its owner reads.
 *
 * Run: cd server && node --test core/dataEngine/studioPgMigrationIo.failure.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { listAppsToMove, recordMoveFailure, readEngineState, failedMoves } = require('./studioPgMigrationIo.mts');

/** @type {any} */
let pg = null;
const q = (/** @type {string} */ sql, /** @type {unknown[]} */ params) => pgliteQuery(pg)(sql, params);
const db = {
    getAll: async (/** @type {string} */ sql, /** @type {unknown[]} */ params) => (await q(sql, params)).rows,
    run: async (/** @type {string} */ sql, /** @type {unknown[]} */ params) => q(sql, params),
};

/** @type {import('./studioPgMoveProblems.mts').MoveProblem[]} */
const PROBLEMS = [{ table: 'bikes', tableId: 'tbl_bikes01', field: 'size_code', fieldId: 'fld_odd001', reasonId: 'unknown_function', reason: 'The expression calls a function this database does not have.' }];

test.before(async () => {
    const { newPglite } = require('../../testUtils/pgliteTemplate');
    pg = newPglite();
    await pg.exec(`
        CREATE TABLE studio_apps (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT, engine TEXT NOT NULL DEFAULT 'sqlite', db_size BIGINT DEFAULT 0,
            engine_migration_error TEXT, engine_migration_problems JSONB, engine_migration_model_version INT,
            engine_migrated_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE studio_app_data_meta (app_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, model JSONB NOT NULL DEFAULT '{}'::jsonb, model_version INTEGER NOT NULL DEFAULT 0);
        INSERT INTO studio_apps (id, user_id, engine, created_at) VALUES
            ('a-new', 'u', 'sqlite', NOW() - interval '3 hours'),
            ('a-failed', 'u', 'sqlite', NOW() - interval '2 hours'),
            ('a-moved', 'u', 'pg', NOW() - interval '1 hour');
        INSERT INTO studio_app_data_meta (app_id, owner_user_id, model_version) VALUES ('a-failed', 'u', 4), ('a-new', 'u', 1);
    `);
});

test.after(async () => { if (pg) await pg.close(); });

test('a failure keeps its message, its problems and the model version it is about', async () => {
    await recordMoveFailure({ id: 'a-failed' }, 'Postgres refused a field of this app', PROBLEMS, db);
    const { rows } = await q('SELECT engine_migration_error, engine_migration_problems, engine_migration_model_version FROM studio_apps WHERE id = $1', ['a-failed']);
    assert.equal(rows[0].engine_migration_error, 'Postgres refused a field of this app');
    assert.deepEqual(rows[0].engine_migration_problems, PROBLEMS);
    assert.equal(rows[0].engine_migration_model_version, 4);
});

test('a later look leaves a failed app alone until its model changes, then tries it again', async () => {
    const ids = async () => (await listAppsToMove({ onlyNew: true }, db)).map((a) => a.id);
    assert.deepEqual(await ids(), ['a-new'], 'the failed app waits: nothing changed');
    await q('UPDATE studio_app_data_meta SET model_version = 5 WHERE app_id = $1', ['a-failed']);
    assert.deepEqual(await ids(), ['a-new', 'a-failed'], 'its model changed since the failure: the change may be the fix');
    await recordMoveFailure({ id: 'a-failed' }, 'still refused', PROBLEMS, db);
    assert.deepEqual(await ids(), ['a-new'], 'refused again at this version: it waits for the next change');
    assert.deepEqual((await listAppsToMove({ onlyNew: false }, db)).map((a) => a.id), ['a-new', 'a-failed'], 'the start pass tries every app that is not on Postgres');
});

test('the owner reads the engine, the message and the problems', async () => {
    assert.deepEqual(await readEngineState('a-failed', db), { engine: 'sqlite', error: 'still refused', problems: PROBLEMS, migratedAt: null });
    const moved = await readEngineState('a-moved', db);
    assert.equal(moved && moved.engine, 'pg');
    assert.deepEqual(moved && moved.problems, []);
    assert.equal(await readEngineState('a-none', db), null);
});

test('the failed moves among a list of apps', async () => {
    assert.deepEqual(await failedMoves(['a-new', 'a-failed', 'a-moved'], db), [{ id: 'a-failed', problems: PROBLEMS }]);
    assert.deepEqual(await failedMoves([], db), []);
});
