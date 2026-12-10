/**
 * The command around the move (scripts/migrateStudioAppsToPg.js runMove): what a dry run and a
 * real run print, where the report goes and what the exit code says. The move itself is faked
 * here; migrateStudioAppsToPg.test.js runs the real one.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test scripts/migrateStudioAppsToPg.cli.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

const { parseArgs, runMove } = require('./migrateStudioAppsToPg');
const { MoveRefusedError } = require('../core/dataEngine/studioPgMoveProblems.mts');

const APPS = [
    { id: 'a1', user_id: 'u1', name: 'Bike shop' },
    { id: 'a2', user_id: 'u1', name: 'Orders' },
    { id: 'a3', user_id: 'u1', name: 'Notes' },
];
const REFUSED = new MoveRefusedError([
    { table: 'orders', tableId: 't1', field: 'total', fieldId: 'f1', reasonId: 'unknown_function', reason: 'The expression calls a function this database does not have.', detail: 'function hex(text) does not exist' },
    { table: 'orders', tableId: 't1', field: 'label', fieldId: 'f2', reasonId: 'type_mismatch', reason: 'The expression mixes types the database cannot combine.' },
]);

function fakeRun(opts, extra = {}) {
    const lines = [];
    const calls = [];
    const deps = {
        apps: APPS,
        migrate: async (app, o) => {
            calls.push(`move ${app.id}${o.dryRun ? ' dry' : ''}`);
            if (app.id === 'a2') throw REFUSED;
            return { id: app.id, name: app.name, status: o.dryRun ? 'dry-run-ok' : 'migrated' };
        },
        recordFailure: async (app) => { calls.push(`record ${app.id}`); },
        writeReport: async (file, text) => { calls.push(`report ${file}`); assert.ok(JSON.parse(text).apps.length > 0); },
        log: (line) => lines.push(line),
        ...extra,
    };
    return runMove(opts, deps).then((out) => ({ ...out, lines, calls }));
}

test('a dry run tries every app, names every field Postgres refuses, and exits 1', async () => {
    const opts = parseArgs(['--all', '--dry-run']);
    assert.equal(opts.keepGoing, true, 'a rehearsal never stops at the first app');
    assert.equal(opts.report, path.join(os.tmpdir(), 'studio-pg-migration-report.json'), 'the image\'s working directory is not writable');
    const out = await fakeRun(opts);
    assert.deepEqual(out.calls, ['move a1 dry', 'move a2 dry', 'move a3 dry', `report ${opts.report}`], 'a dry run records nothing on the app');
    assert.equal(out.exitCode, 1);
    const text = out.lines.join('\n');
    assert.match(text, /Orders \(a2\)/);
    assert.match(text, /orders\.total: The expression calls a function this database does not have\. \(function hex\(text\) does not exist\)/);
    assert.match(text, /orders\.label: The expression mixes types the database cannot combine\./);
    assert.ok(out.lines.some((l) => l.includes(`report written to ${opts.report}`)));
    assert.equal(out.report.apps.find((a) => a.id === 'a2').problems.length, 2);
});

test('a real run stops at the first app that fails unless told to go on, and records it', async () => {
    const out = await fakeRun(parseArgs(['--all', '--report', 'move.json']));
    assert.deepEqual(out.calls, ['move a1', 'move a2', 'record a2', `report ${path.resolve('move.json')}`]);
    assert.equal(out.exitCode, 1);
    const going = await fakeRun(parseArgs(['--all', '--keep-going']));
    assert.deepEqual(going.calls.filter((c) => c.startsWith('move')), ['move a1', 'move a2', 'move a3']);
    const fine = await runMove(parseArgs(['--app', 'a1']), {
        apps: [APPS[0]], migrate: async (app) => ({ id: app.id, name: app.name, status: 'migrated' }),
        recordFailure: async () => {}, writeReport: async () => {}, log: () => {},
    });
    assert.equal(fine.exitCode, 0);
});

test('--verbose prints, per refused field, the author\'s expression and the Postgres SQL, and no row value', async () => {
    assert.equal(parseArgs(['--all']).verbose, false);
    assert.equal(parseArgs(['--all', '--verbose']).verbose, true);
    const model = { tables: [{ id: 't1', key: 'orders', fields: [
        { id: 'f0', key: 'qty', type: 'number' },
        { id: 'f1', key: 'total', type: 'computed', computed: { type: 'number', stored: true, expr: 'qty * 2' } },
        { id: 'f2', key: 'label', type: 'computed', computed: { type: 'text', stored: true, expr: "qty IS NOT 'x'" } },
    ] }] };
    const out = await fakeRun(parseArgs(['--app', 'a2', '--verbose']), { apps: [APPS[1]], loadModel: async () => model });
    const text = out.lines.join('\n');
    assert.match(text, /orders\.total: The expression calls a function[^\n]*\n {6}expression: qty \* 2\n {6}postgres: {3}.*"total".*"qty".* \* 2/);
    assert.match(text, /expression: qty IS NOT 'x'\n {6}postgres: {3}.*DISTINCT FROM 'x'/);
    const quiet = await fakeRun(parseArgs(['--app', 'a2']), { apps: [APPS[1]], loadModel: async () => model });
    assert.doesNotMatch(quiet.lines.join('\n'), /expression:/);
});
