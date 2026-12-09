/**
 * The command around the restore (scripts/restoreStudioComputedFields.js): its flags, what it
 * prints per app and field, and its exit code. The restore itself is faked here;
 * core/dataEngine/studioPgRestoreComputed.test.js runs the real one on PGlite.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test scripts/restoreStudioComputedFields.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseRestoreArgs, runRestore } = require('./restoreStudioComputedFields');

const REPORTS = {
    a1: {
        id: 'a1', name: 'Bike shop', status: 'restored', version: 7,
        fields: [
            { table: 'orders', field: 'total', computedType: 'number', status: 'restored' },
            { table: 'orders', field: 'code', computedType: 'text', status: 'refused', reason: 'The expression calls a function this database does not have.' },
        ],
        leftAlone: [{ table: 'orders', field: 'note', reason: 'the field is no longer in the table' }],
    },
    a2: { id: 'a2', name: 'Notes', status: 'no-backup', fields: [], leftAlone: [] },
    a3: { id: 'a3', name: null, status: 'nothing', fields: [], leftAlone: [] },
};

async function run(argv, reports = REPORTS, extra = {}) {
    const lines = [];
    const seen = [];
    const opts = parseRestoreArgs(argv);
    const out = await runRestore(opts, {
        apps: Object.keys(reports).map((id) => ({ id, user_id: 'u1', name: reports[id].name })),
        restoreOne: async (app, o) => { seen.push(`${app.id}${o.dryRun ? ' dry' : ''}`); return reports[app.id]; },
        log: (line) => lines.push(line),
        ...extra,
    });
    return { ...out, lines, seen, opts };
}

test('without --apply it is a dry run; --apply and --dry-run together, or no app, are refused', () => {
    assert.equal(parseRestoreArgs(['--all']).dryRun, true);
    assert.equal(parseRestoreArgs(['--all', '--dry-run']).dryRun, true);
    assert.equal(parseRestoreArgs(['--app', 'a1', '--apply']).dryRun, false);
    assert.throws(() => parseRestoreArgs(['--all', '--apply', '--dry-run']), /not both/);
    assert.throws(() => parseRestoreArgs(['--apply']), /--app <id> or --all/);
    assert.throws(() => parseRestoreArgs(['--all', '--aply']), /Unknown option/);
});

test('every app and field is named with what happened or would happen, and a refused field makes the exit code 1', async () => {
    const dry = await run(['--all']);
    assert.deepEqual(dry.seen, ['a1 dry', 'a2 dry', 'a3 dry']);
    const text = dry.lines.join('\n');
    assert.match(text, /Bike shop \(a1\)/);
    assert.match(text, /orders\.total: would be restored as a stored computed field \(number\)/);
    assert.match(text, /orders\.code: not restored, Postgres refuses it: The expression calls a function this database does not have\. It stays a plain field\./);
    assert.match(text, /orders\.note: left alone: the field is no longer in the table/);
    assert.match(text, /Notes \(a2\)\n {2}no SQLite backup in object storage: nothing to restore from/);
    assert.match(text, /DRY RUN/);
    assert.equal(dry.exitCode, 1);

    const applied = await run(['--app', 'a1', '--apply'], { a1: { ...REPORTS.a1, fields: [REPORTS.a1.fields[0]] } });
    assert.match(applied.lines.join('\n'), /orders\.total: restored as a stored computed field \(number\)[^]*saved as data model version 7/);
    assert.equal(applied.exitCode, 0);
});

test('--verbose adds the expression and the Postgres SQL under a refused field, never a row value', async () => {
    assert.equal(parseRestoreArgs(['--all']).verbose, false);
    assert.equal(parseRestoreArgs(['--all', '--verbose']).verbose, true);
    const model = { tables: [{ id: 't1', key: 'orders', fields: [
        { id: 'f0', key: 'qty', type: 'number' },
        { id: 'f1', key: 'code', type: 'number' },
    ] }] };
    const reports = { a1: { ...REPORTS.a1, fields: [{ ...REPORTS.a1.fields[1], computedType: 'integer', expr: 'CAST(code AS INTEGER) + qty' }] } };
    const loaded = [];
    const out = await run(['--app', 'a1', '--verbose'], reports, { loadModel: async (app) => { loaded.push(app.id); return model; } });
    const text = out.lines.join('\n');
    assert.match(text, /orders\.code: not restored[^\n]*\n {6}expression: CAST\(code AS INTEGER\) \+ qty\n {6}postgres: {3}.*"code".*"qty"/);
    assert.deepEqual(loaded, ['a1']);
    const quiet = await run(['--app', 'a1'], reports, { loadModel: async () => model });
    assert.doesNotMatch(quiet.lines.join('\n'), /expression:/);
});
