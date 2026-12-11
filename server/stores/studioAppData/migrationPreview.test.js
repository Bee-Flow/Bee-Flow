/**
 * migrationPreview.mts: the dry run of a data model change (counts against the
 * current schema, nothing written), the save report and the fixed failure
 * reasons. The per-app engine is a real in-memory better-sqlite3 database
 * behind the engine's query() shape.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/migrationPreview.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const dataModel = require('../../appStudio/dataModel');
const { bindCycleDeps } = require('./cycleDeps');
const {
    previewAgainst, buildMigrationReport, migrationFailureReason, migrationFailureFor, FAILURE_REASONS, summariseMigration,
} = require('./migrationPreview.mts');

let Database = null;
try { Database = require('better-sqlite3'); new Database(':memory:').close(); } catch { Database = null; }
const skip = (t) => !Database && t.skip('better-sqlite3 native binding unavailable');

/** A fake per-app engine over one sqlite handle; counts every query. */
function engineOver(db) {
    const calls = [];
    return {
        calls,
        query: async (_owner, _app, sql) => { calls.push(sql); return { rows: db.prepare(sql).all() }; },
    };
}

const model = (fields) => ({
    modelVersion: 1,
    tables: [{ id: 'tbl_tasks1', key: 'tasks', name: 'Tasks', fields, access: { default: 'app', roles: {}, rowFilters: {} } }],
    roles: [], roleMapping: { default: 'app', byGroup: {} },
});
const STATUS = { id: 'fld_aaa222', key: 'status', type: 'text', required: false, unique: false };
const DUE = { id: 'fld_aaa333', key: 'score2', type: 'computed', computed: { expr: 'score * 2', type: 'number', stored: true }, required: false, unique: false };
const SCORE = { id: 'fld_aaa444', key: 'score', type: 'number', required: false, unique: false };

function setup(t, before, rows) {
    const db = new Database(':memory:');
    t.after(() => db.close());
    dataModel.applyPlanTolerantly(db, dataModel.migrationPlan({ tables: [] }, before), { log: { warn() {} } });
    for (const [i, r] of rows.entries()) {
        db.prepare('INSERT INTO tasks (id, status, score) VALUES (?, ?, ?)').run(`rec_${i}`, r.status, r.score);
    }
    const engine = engineOver(db);
    bindCycleDeps({ dataModel, studioAppDbStore: engine, studioAppStore: null });
    return { db, engine };
}

test('spec: text → select with two unknown values is reported in the dry run, with samples; nothing is written', async (t) => {
    if (skip(t)) return;
    const before = model([STATUS, SCORE]);
    const { db, engine } = setup(t, before, [
        { status: 'open', score: 1 }, { status: 'done', score: 2 }, { status: 'later', score: 3 },
        { status: 'x'.repeat(80), score: 4 }, { status: '', score: 5 }, { status: null, score: 6 },
    ]);
    const snapshot = JSON.stringify(db.prepare('SELECT * FROM tasks ORDER BY id').all());
    const after = model([{ ...STATUS, type: 'select', options: ['open', 'done'] }, SCORE]);
    const res = await previewAgainst('app1', 'owner1', after, { model: before, modelVersion: 4 });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.dryRun, true);
    assert.strictEqual(res.currentVersion, 4, 'the version the save would start from, unchanged');
    const [conv] = res.report.converted;
    assert.strictEqual(conv.unconvertible, 2);
    assert.strictEqual(conv.rows, 6);
    assert.deepStrictEqual([conv.from, conv.to, conv.field, conv.action], ['text', 'select', 'status', 'refuse']);
    assert.strictEqual(conv.samples.length, 2);
    assert.ok(conv.samples.includes('later'));
    assert.ok(conv.samples.every((s) => s.length <= 61), 'samples are cut to 60 characters');
    assert.strictEqual(JSON.stringify(db.prepare('SELECT * FROM tasks ORDER BY id').all()), snapshot, 'no row changed');
    assert.ok(engine.calls.every((sql) => /^SELECT /.test(sql)), 'reads only');
    assert.match(res.report.summary, /2 value\(s\) cannot convert/);
});

test('a raw table\'s dry run counts the values that cannot convert and quotes none of them', async (t) => {
    if (skip(t)) return;
    const raw = (fields) => ({ ...model(fields), modelVersion: 2, tables: [{ ...model(fields).tables[0], layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} } }] });
    const before = raw([STATUS, SCORE]);
    setup(t, before, [{ status: 'open', score: 1 }, { status: 'p@example.test', score: 2 }]);
    const res = await previewAgainst('app1', 'owner1', raw([{ ...STATUS, type: 'select', options: ['open'] }, SCORE]), { model: before, modelVersion: 1 });
    const [conv] = res.report.converted;
    assert.deepStrictEqual([conv.unconvertible, conv.samples], [1, undefined]);
    assert.ok(!JSON.stringify(res).includes('@example.test'));
});

test('recompute counts: a new expression and a new stored field on a populated table', async (t) => {
    if (skip(t)) return;
    const before = model([STATUS, SCORE, DUE]);
    setup(t, before, [{ status: 'a', score: 1 }, { status: 'b', score: 2 }, { status: 'c', score: 3 }]);
    const after = model([STATUS, SCORE, { ...DUE, computed: { ...DUE.computed, expr: 'score * 3' } },
        { id: 'fld_aaa111', key: 'plus', type: 'computed', computed: { expr: 'score + 1', type: 'number', stored: true }, required: false, unique: false }]);
    const res = await previewAgainst('app1', 'owner1', after, { model: before, modelVersion: 1 });
    assert.deepStrictEqual(res.report.recomputed.map((r) => [r.field, r.reason, r.rows]), [['plus', 'new', 3], ['score2', 'expression', 3]]);
    assert.deepStrictEqual(res.report.converted, []);
});

test('an invalid model is answered as such, before anything is counted', async () => {
    bindCycleDeps({ dataModel, studioAppDbStore: { query: async () => { throw new Error('must not query'); } }, studioAppStore: null });
    const res = await previewAgainst('app1', 'owner1', { tables: [{ id: 'x' }] }, null);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.invalid, true);
});

test('buildMigrationReport: unsupported pairs are listed; the summary keeps the plan line', () => {
    const plan = dataModel.planMigration(model([STATUS]), model([{ ...STATUS, type: 'bool' }]), { convertTypes: true, dialect: 'sqlite' });
    const report = buildMigrationReport(plan, []);
    assert.deepStrictEqual(report.unsupported.map((u) => [u.field, u.from, u.to]), [['status', 'text', 'bool']]);
    assert.match(report.summary, /^no schema change — tasks\.status text→bool/);
    assert.strictEqual(summariseMigration([]), 'no schema change');
});

test('migrationFailureReason maps codes to fixed ids, and migrationFailureFor never returns the database text', () => {
    assert.strictEqual(migrationFailureReason({ code: '22012' }), 'division_by_zero');
    assert.strictEqual(migrationFailureReason({ sqlState: '22P02', code: 'invalid_value' }), 'invalid_value');
    assert.strictEqual(migrationFailureReason({ code: 'SQLITE_ERROR', message: 'no such column: nope' }), 'unknown_column');
    assert.strictEqual(migrationFailureReason({ code: '42883' }), 'type_mismatch');
    assert.strictEqual(migrationFailureReason({ code: 'SQLITE_CONSTRAINT_UNIQUE' }), 'duplicate_values');
    assert.strictEqual(migrationFailureReason({ code: 'XX000', message: 'secret row value' }), 'other');
    const plan = dataModel.planMigration(model([STATUS, SCORE, DUE]), model([STATUS, SCORE, { ...DUE, computed: { ...DUE.computed, expr: 'nope * 2' } }]), { dialect: 'sqlite' });
    const failure = migrationFailureFor({ migrationStatementIndex: 1, code: 'SQLITE_ERROR', message: 'no such column: "customer value"' }, plan);
    assert.deepStrictEqual([failure.kind, failure.reason, failure.field], ['recompute', 'unknown_column', 'score2']);
    assert.strictEqual(failure.message, FAILURE_REASONS.unknown_column);
    const dropped = migrationFailureFor({ migrationStatementIndex: 0, code: 'XX000', message: 'secret row value' }, plan);
    assert.deepStrictEqual([dropped.kind, dropped.reason, dropped.field], ['drop', 'other', 'score2'], 'the drop names its field too');
    assert.ok(!JSON.stringify(dropped).includes('secret'));
    assert.strictEqual(migrationFailureFor(new Error('x'), plan), null);
});

test('the reasons of a dependent stored computed field, a chain, an unknown function and a time-out', () => {
    const reason = migrationFailureReason;
    assert.strictEqual(reason({ code: '2BP01', message: 'cannot drop column a of table t because other objects depend on it' }), 'dependent_computed');
    assert.strictEqual(reason({ code: 'SQLITE_ERROR', message: 'error in table tasks after drop column: no such column: score' }), 'dependent_computed');
    assert.strictEqual(reason({ code: 'SQLITE_ERROR', message: 'error in index bfkey_1 after drop column: no such column: score' }), 'indexed_column');
    assert.strictEqual(reason({ code: 'SQLITE_ERROR', message: 'error in trigger t1 after drop column: no such column: score' }), 'indexed_column');
    assert.strictEqual(reason({ code: '42P17', message: 'cannot use generated column "a" in column generation expression' }), 'generated_chain');
    assert.strictEqual(reason({ code: '42P17', message: 'generation expression is not immutable' }), 'not_deterministic');
    assert.strictEqual(reason({ code: 'SQLITE_ERROR', message: 'non-deterministic use of random() in a generated column' }), 'not_deterministic');
    assert.strictEqual(reason({ code: '42883', message: 'function strftime(unknown, text) does not exist' }), 'unknown_function');
    assert.strictEqual(reason({ code: '42883', message: 'operator does not exist: text + integer' }), 'type_mismatch');
    assert.strictEqual(reason({ code: 'SQLITE_ERROR', message: 'no such function: to_char' }), 'unknown_function');
    assert.strictEqual(reason({ code: 'SQLITE_ERROR', message: 'unknown function: to_char()' }), 'unknown_function');
    assert.strictEqual(reason({ code: '57014', message: 'canceling statement due to statement timeout' }), 'timeout');
    for (const id of ['dependent_computed', 'generated_chain', 'not_deterministic', 'indexed_column', 'unknown_function', 'timeout']) {
        assert.ok(FAILURE_REASONS[id], `${id} has a sentence`);
    }
});

test('a failure names the fields from the model: the readers of a dropped column, what a new column reads', () => {
    const PLUS = { id: 'fld_aaa555', key: 'plus', type: 'computed', computed: { expr: 'score2 + 1', type: 'number', stored: true }, required: false, unique: false };
    const dropPlan = dataModel.planMigration(model([STATUS, SCORE, DUE, PLUS]), model([STATUS]), { dialect: 'pg' });
    const drops = dropPlan.ops.filter((o) => o.kind === 'drop');
    assert.deepStrictEqual(drops.map((o) => o.fieldKey), ['plus', 'score2', 'score'], 'the readers go first');
    const scoreDrop = dropPlan.ops.indexOf(drops[2]);
    const failure = migrationFailureFor({
        migrationStatementIndex: dropPlan.ops[scoreDrop].first, code: '2BP01',
        message: 'cannot drop column score of table tasks because other objects depend on it', detail: 'column drifted depends on column score',
    }, dropPlan);
    assert.deepStrictEqual([failure.kind, failure.reason, failure.field], ['drop', 'dependent_computed', 'score']);
    assert.deepStrictEqual(failure.dependents, ['score2'], 'from the model the app has, never the database text');
    assert.ok(!JSON.stringify(failure).includes('drifted'));

    // A new stored computed field on Postgres: its check is the statement of its op.
    const addPlan = dataModel.planMigration(model([STATUS, SCORE, DUE]), model([STATUS, SCORE, DUE, PLUS]), { dialect: 'pg' });
    const added = addPlan.ops.find((o) => o.kind === 'recompute' && o.fieldKey === 'plus');
    assert.deepStrictEqual([added.reason, added.storage, added.reads], ['new', 'trigger', ['score2']]);
    const refused = migrationFailureFor({ migrationStatementIndex: added.last, code: '42883', message: 'function nosuch(numeric) does not exist' }, addPlan);
    assert.deepStrictEqual([refused.kind, refused.reason, refused.field], ['recompute', 'unknown_function', 'plus']);

    // A row that fails while the table's rows are recomputed: the line of the trigger function names the field.
    const [trigger] = addPlan.triggers;
    assert.deepStrictEqual(trigger.lines.map((l) => l.fieldKey), ['score2', 'plus'], 'in the order they are assigned');
    const at = { migrationStatementIndex: trigger.backfillAt, code: '22012', message: 'division by zero' };
    const failed = migrationFailureFor({ ...at, computedTrigger: { fn: trigger.name, line: trigger.lines[1].line } }, addPlan);
    assert.deepStrictEqual([failed.kind, failed.reason, failed.table, failed.field], ['recompute', 'division_by_zero', 'tasks', 'plus']);
    // A field the plan did not report (it only rides along in the function) is named all the same.
    const along = migrationFailureFor({ ...at, computedTrigger: { fn: trigger.name, line: trigger.lines[0].line } }, addPlan);
    assert.deepStrictEqual([along.kind, along.reason, along.field], ['recompute', 'division_by_zero', 'score2']);
    assert.strictEqual(migrationFailureFor(at, addPlan), null, 'without the line no field is guessed');
    assert.strictEqual(migrationFailureFor({ ...at, computedTrigger: { fn: '_sc_other', line: 2 } }, addPlan), null);
});

test('the report: an index build with its row count, a VIRTUAL column said to be computed on read, every statement in a dry run', async (t) => {
    if (skip(t)) return;
    const before = model([STATUS, SCORE]);
    setup(t, before, [{ status: 'a', score: 1 }, { status: 'b', score: 2 }]);
    const extra = Array.from({ length: 9 }, (_, i) => ({ id: `fld_bbb00${i}`, key: `extra_${i}`, type: 'text', required: false, unique: false }));
    const after = model([{ ...STATUS, indexed: true, fulltext: true }, SCORE, DUE, ...extra]);
    const res = await previewAgainst('app1', 'owner1', after, { model: before, modelVersion: 1 });
    assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
    const { report } = res;
    assert.deepStrictEqual(report.indexed.map((e) => [e.kind, e.table, e.fields, e.rows]), [['index', 'tasks', ['status'], 2], ['fulltext', 'tasks', ['status'], 2]]);
    assert.match(report.indexed[0].name, /^ixd_[0-9a-f]{16}$/);
    const [recomputed] = report.recomputed;
    assert.deepStrictEqual([recomputed.field, recomputed.storage, recomputed.note], ['score2', 'virtual', 'computed on read on this engine']);
    assert.ok(report.statements > 8);
    assert.ok(!report.summary.includes('more'), 'a dry run names every statement');
    assert.match(report.summary, /ADD COLUMN "extra_8"/);
    assert.match(report.summary, /tasks: index on status, built over 2 row\(s\)/);
    assert.match(report.summary, /tasks: word-search index on status, built over 2 row\(s\)/);
    assert.match(report.summary, /tasks\.score2: 2 row\(s\) recomputed \(computed on read on this engine\)/);

    const saved = buildMigrationReport(dataModel.planMigration(before, after, { dialect: 'pg' }), []);
    assert.match(saved.summary, /… \+\d+ more/, 'a save keeps the short line');
    assert.strictEqual(saved.recomputed[0].storage, 'trigger');
    assert.strictEqual(saved.recomputed[0].note, undefined);
});

test('the pre-check counts the rows a new NOT NULL, unique rule or check would break, and the values a removal keeps, never a value', async (t) => {
    if (skip(t)) return;
    const before = model([STATUS, SCORE]);
    setup(t, before, [
        { status: 'secret-a', score: 1 }, { status: 'secret-a', score: 50 }, { status: null, score: 200 }, { status: 'secret-b', score: null },
    ]);
    const after = model([{ ...STATUS, required: true, unique: true }, { ...SCORE, validation: { min: 0, max: 100 } }]);
    const res = await previewAgainst('app1', 'owner1', after, { model: before, modelVersion: 1 });
    assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
    const counts = res.report.constraints.map((c) => [c.kind, c.field, c.rows]);
    assert.deepStrictEqual(counts, [['not_null', 'status', 1], ['unique', 'status', 2], ['check', 'score', 1]]);
    assert.match(res.report.summary, /tasks\.status required: 1 row\(s\) empty/);
    assert.match(res.report.summary, /tasks\.status unique: 2 row\(s\) share a value/);
    assert.match(res.report.summary, /tasks\.score min\/max: 1 row\(s\) break the rule/);
    assert.ok(!JSON.stringify(res.report).includes('secret-'), 'no value of a row in the answer');

    // The dry run reads the rows through the fake engine either way; the words follow the server's engine.
    const engineFlag = require('../../utils/engineFlag');
    t.after(() => engineFlag._setForTests(null));
    engineFlag._setForTests('pg');
    const dropped = await previewAgainst('app1', 'owner1', model([SCORE]), { model: before, modelVersion: 1 });
    assert.deepStrictEqual(dropped.report.constraints.map((c) => [c.kind, c.field, c.rows]), [['drop', 'status', 3]]);
    assert.match(dropped.report.summary, /tasks\.status: 3 row\(s\) with a value go into a restore point/, 'the Postgres engine keeps them');
    // On the SQLite engine no restore point is made: the dry run says the values go for good.
    engineFlag._setForTests('sqlite');
    const onSqlite = await previewAgainst('app1', 'owner1', model([SCORE]), { model: before, modelVersion: 1 });
    assert.match(onSqlite.report.summary, /tasks\.status: 3 row\(s\) with a value are removed for good/);
    assert.doesNotMatch(onSqlite.report.summary, /restore point/);
});
