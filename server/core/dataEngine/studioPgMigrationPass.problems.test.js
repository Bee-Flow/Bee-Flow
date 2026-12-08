// @typecheck
/**
 * A pass over the apps to move (studioPgMigrationPass.mts) when an app's move is refused field
 * by field: every reason is in the log, one line per field, and the problems are recorded on the
 * app with the message.
 *
 * Run: cd server && node --test core/dataEngine/studioPgMigrationPass.problems.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runMigrationPass } = require('./studioPgMigrationPass.mts');
const { MoveRefusedError } = require('./studioPgMoveProblems.mts');

/** @type {import('./studioPgMoveProblems.mts').MoveProblem[]} */
const PROBLEMS = [
    { table: 'bikes', tableId: 'tbl_bikes01', field: 'size_code', fieldId: 'fld_odd001', reasonId: 'unknown_function', reason: 'The expression calls a function this database does not have.', detail: 'function no_such_fn(bigint) does not exist' },
    { table: 'bikes', tableId: 'tbl_bikes01', field: 'label', fieldId: 'fld_label1', reasonId: 'computed_expr_too_long', reason: 'The stored computed field "label" is too long.' },
];

test('a refused move logs every field with its reason and records the problems on the app', async () => {
    /** @type {string[]} */
    const warned = [];
    /** @type {Array<{ id: string, message: string, problems: unknown }>} */
    const recorded = [];
    const summary = await runMigrationPass({
        listApps: async () => [{ id: 'app-1', user_id: 'u' }],
        migrateApp: async () => { throw new MoveRefusedError(PROBLEMS); },
        recordFailure: async (app, message, problems) => { recorded.push({ id: app.id, message, problems }); },
        warn: (line) => { warned.push(line); },
    });
    assert.deepEqual(summary.failed.map((f) => f.id), ['app-1']);
    assert.ok(warned.includes('[StudioEngine] app app-1: bikes.size_code: The expression calls a function this database does not have. (function no_such_fn(bigint) does not exist)'), warned.join('\n'));
    assert.ok(warned.includes('[StudioEngine] app app-1: bikes.label: The stored computed field "label" is too long.'), warned.join('\n'));
    assert.equal(recorded.length, 1);
    assert.deepEqual(recorded[0].problems, PROBLEMS, 'the problems travel to the app row');
    assert.match(recorded[0].message, /bikes\.size_code/);
});

test('a failure without fields is recorded with no problems', async () => {
    /** @type {unknown[]} */
    const recorded = [];
    await runMigrationPass({
        listApps: async () => [{ id: 'app-2', user_id: 'u' }],
        migrateApp: async () => { throw new Error('object storage is not reachable'); },
        recordFailure: async (_app, _message, problems) => { recorded.push(problems); },
        warn: () => {},
    });
    assert.deepEqual(recorded, [[]]);
});
