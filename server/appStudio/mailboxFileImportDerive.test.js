/**
 * The table's derive rules inside a mailbox file import (mailboxFileImportWrite.mts `tableRows`),
 * on both engines (SQLite in memory and Postgres through PGlite), through the real create path,
 * the real upsert, the real reader and the real rules. The import log and row ledger are an in-memory stand-in.
 *
 * What it pins: every row of a file gets its derived fields before it is compared with what the
 * table holds, so the same file twice changes nothing and a changed rule updates the rows; a file
 * without a column a rule reads leaves that rule's field alone; a failing rule is counted, never
 * thrown; a link rule finds or makes the linked row once per value; a failed file takes back the
 * linked rows it made, after its own; removing rows missing from a file never touches the linked
 * table; and the dry run and the preview derive too, without writing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/mailboxFileImportDerive.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

// The import and the rules under test, then what stands around them.
const { importFile, dryRunCounts } = require('./mailboxFileImportWrite.mts');
const { rowDeriver, tableRows } = require('./mailboxFileImportRows.mts');
const { planColumns } = require('./mailboxFileImport.mts');
const { readerFor } = require('./mailboxFileImportRead.mts');
const { validateDataModel } = require('./dataModel');
const { writeRecordBatch } = require('./actionExecutor/records');
const { bootLinkedEngines, useEngineAsAppStore } = require('../testUtils/linkedEngines.testkit');
const { standInOutbox } = require('../testUtils/recordOutboxStandIn.testkit');
const { memoryLog } = require('../testUtils/mailImportLog.testkit');

const app = { id: 'app-drv', userId: 'owner-1', organizationId: 'org-1' };
const SUPPLIERS = {
    id: 'tbl_sup00001', key: 'suppliers', name: 'Suppliers',
    fields: [{ id: 'fld_supname1', key: 'name', name: 'Name', type: 'text' }],
};
const RULES = [
    { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['\\b(\\w+)\\s?SPD\\b'] },
    { id: 'dr_categ001', kind: 'keywords', target: 'category', from: 'description', otherwise: 'other', cases: [{ value: 'bike', patterns: ['\\bBIKE\\b'] }, { value: 'tyre', patterns: ['\\bTYRE\\b'] }] },
    { id: 'dr_suppl001', kind: 'link', target: 'supplier_ref', from: 'supplier', table: SUPPLIERS.id, matchField: 'name' },
];
const fields = [
    { id: 'fld_drvcode1', key: 'code', name: 'Code', type: 'text' },
    { id: 'fld_drvdesc1', key: 'description', name: 'Description', type: 'text' },
    { id: 'fld_drvsupp1', key: 'supplier', name: 'Supplier', type: 'text' },
    { id: 'fld_drvspd01', key: 'speeds', name: 'Speeds', type: 'number', subtype: 'integer' },
    { id: 'fld_drvcat01', key: 'category', name: 'Category', type: 'text' },
    { id: 'fld_drvnote1', key: 'note', name: 'Note', type: 'text' },
    { id: 'fld_drvsref1', key: 'supplier_ref', name: 'Supplier link', type: 'relation', relation: { table: SUPPLIERS.id } },
];
const PRICES = { id: 'tbl_drv00001', key: 'price_rows', name: 'Price rows', fields, derive: RULES };
const MODEL = { modelVersion: 1, tables: [SUPPLIERS, PRICES] };
const outbox = standInOutbox(() => [{ appId: app.id, triggerId: 'on_rows', config: { tableId: PRICES.id, on: ['create', 'update', 'delete'] } }]);
const CAPS = { maxInflated: 0 };
const OWNER = { viewer: { id: app.userId, role: 'owner' } };

const closers = [];
let engines;
test.after(async () => { outbox.restore(); for (const close of closers) await close(); });

test('(setup) the model with its rules on both engines', async () => {
    assert.deepEqual(validateDataModel(MODEL).errors, []);
    engines = await bootLinkedEngines(MODEL, closers);
});

const csv = (lines, header = 'Code;Description;Supplier') => Buffer.from([header, ...lines].join('\n'));
const lines = (n, supplier = (i) => (i % 2 ? 'North' : 'South')) => Array.from({ length: n }, (_, i) => `${String(i).padStart(6, '0')};BIKE ${(i % 12) + 1}SPD;${supplier(i)}`);

function target(fi = {}, table = PRICES, model = MODEL) {
    return { app, model, connectorId: 'conn_drv001', table, fi: { tableId: table.id, ...fi }, file: 'list.csv', ref: { messageId: 'm-1', attachmentId: 'att-1', threadKey: null, size: 100, format: 'csv' } };
}
const deps = (log, extra = {}) => ({ writeRecordBatch, importLog: log, tableRoom: async () => ({ rows: 0, cap: 0 }), now: () => 0, ...extra });

async function onBoth(fn) {
    for (const engine of Object.values(engines)) {
        await engine.run('DELETE FROM "price_rows"', []);
        await engine.run('DELETE FROM "suppliers"', []);
        outbox.install();
        const restore = useEngineAsAppStore(engine);
        try { await fn(engine); } finally { restore(); }
    }
}

const run = (buffer, fi, d, t = target(fi)) => importFile(readerFor(buffer, 'csv', t.fi, CAPS), t, { maxRows: 0, deps: d });
const dry = (buffer, fi, d, t = target(fi)) => dryRunCounts(readerFor(buffer, 'csv', t.fi, CAPS), t, d);
const rowsOf = (engine) => engine.all('SELECT code, description, speeds, category, note, supplier_ref FROM "price_rows" ORDER BY code', []);
const suppliers = (engine) => engine.all('SELECT id, name FROM "suppliers" ORDER BY name', []);

test('every row of a file gets its derived fields, and a rule that fails on a row is counted, not thrown', async () => {
    await onBoth(async (engine) => {
        const done = await run(csv(['A;BIKE 11SPD 2L;North', 'B;TYRE T35;North', 'C;BIKE XLSPD;South', 'D;;South', 'E;BELL 55MM;South']), {}, deps(memoryLog()));
        const rows = await rowsOf(engine);
        assert.deepEqual(rows.map((r) => [r.code, r.speeds === null ? null : Number(r.speeds), r.category]),
            [['A', 11, 'bike'], ['B', null, 'tyre'], ['C', null, 'bike'], ['D', null, null], ['E', null, 'other']], engine.dialect);
        assert.equal(done.counts.inserted, 5);
        assert.equal(done.counts.deriveErrors, 1, '"XL" is not a number: that row has no speeds and the file goes on');
        const [failure] = done.counts.deriveFailures;
        assert.deepEqual([failure.row, failure.rule, failure.field], [3, 'dr_speeds01', 'speeds'], 'the third row of the file, its rule and field');
        assert.equal(typeof failure.reason, 'string');
        assert.doesNotMatch(failure.reason, /XL/, 'the reason names no value of the row');
        assert.equal(outbox.recorded.length, 0, 'no record trigger fires');
    });
});

test('a link rule finds or makes the linked row once per value, and the relation holds its id', async () => {
    await onBoth(async (engine) => {
        const [had] = await writeRecordBatch(app, MODEL, SUPPLIERS, [{ name: 'North' }], OWNER);
        let made = 0;
        const counting = (a, m, table, rows, o) => { if (table.id === SUPPLIERS.id) made += rows.length; return writeRecordBatch(a, m, table, rows, o); };
        const done = await run(csv(lines(2500)), {}, deps(memoryLog(), { writeRecordBatch: counting }));
        assert.equal(done.counts.deriveErrors, 0, engine.dialect);
        const all = await suppliers(engine);
        assert.deepEqual(all.map((s) => s.name), ['North', 'South'], 'one row per supplier, the one that was there kept');
        assert.equal(made, 1, 'only the missing supplier was made, once for the whole file');
        const byName = new Map(all.map((s) => [s.name, String(s.id)]));
        assert.equal(byName.get('North'), String(had));
        const rows = await rowsOf(engine);
        assert.equal(rows.length, 2500);
        assert.ok(rows.every((r, i) => String(r.supplier_ref) === byName.get(i % 2 ? 'North' : 'South')), 'every row points at its supplier');
    });
});

test('with a key the same file twice changes nothing, and a changed rule updates the rows it changes', async () => {
    await onBoth(async (engine) => {
        const file = csv(lines(1200));
        const fi = { matchOn: ['code'] };
        const first = await run(file, fi, deps(memoryLog()));
        const before = await engine.all('SELECT id, updated_at FROM "price_rows" ORDER BY code', []);
        const second = await run(file, fi, deps(memoryLog()));
        assert.deepEqual([first.counts.inserted, second.counts.inserted, second.counts.updated, second.counts.unchanged], [1200, 0, 0, 1200], engine.dialect);
        assert.deepEqual(await engine.all('SELECT id, updated_at FROM "price_rows" ORDER BY code', []), before, 'no row rewritten');
        assert.equal((await suppliers(engine)).length, 2, 'no supplier made twice');

        // The rule now calls a bike of twelve speeds "large": those rows change, the others stay.
        const changed = { ...PRICES, derive: [RULES[0], { ...RULES[1], cases: [{ value: 'large', patterns: ['\\b12SPD\\b'] }, ...RULES[1].cases] }, RULES[2]] };
        const model = { ...MODEL, tables: [SUPPLIERS, changed] };
        const third = await run(file, fi, deps(memoryLog()), target(fi, changed, model));
        assert.deepEqual([third.counts.updated, third.counts.unchanged], [100, 1100]);
        assert.equal(Number((await engine.all('SELECT COUNT(*) AS n FROM "price_rows" WHERE category = ?', ['large']))[0].n), 100);
    });
});

test('a file without a column a rule reads leaves that rule\'s field as it is', async () => {
    await onBoth(async (engine) => {
        const fi = { matchOn: ['code'] };
        await run(csv(['A;BIKE 11SPD;North']), fi, deps(memoryLog()));
        const done = await run(csv(['A;North', 'B;South'], 'Code;Supplier'), fi, deps(memoryLog()));
        const rows = await rowsOf(engine);
        assert.deepEqual(rows.map((r) => [r.code, r.speeds === null ? null : Number(r.speeds), r.category]), [['A', 11, 'bike'], ['B', null, null]], engine.dialect);
        assert.deepEqual([done.counts.inserted, done.counts.unchanged, done.counts.deriveErrors], [1, 1, 0]);
        assert.ok(rows.every((r) => r.supplier_ref), 'the link rule had its column and ran');
    });
});

test('a file that fails takes back the linked rows it made, after its own rows; linked rows from before stay', async () => {
    await onBoth(async (engine) => {
        await writeRecordBatch(app, MODEL, SUPPLIERS, [{ name: 'North' }], OWNER);
        let batches = 0;
        const failing = (a, m, table, rows, o) => {
            if (table.id === PRICES.id) { batches += 1; if (batches === 3) throw Object.assign(new Error('Table row limit reached'), { status: 409, code: 'quota_exceeded' }); }
            return writeRecordBatch(a, m, table, rows, o);
        };
        const file = csv(lines(2500, (i) => (i < 1000 ? 'North' : `New ${i % 3}`)));
        await assert.rejects(run(file, {}, deps(memoryLog(), { writeRecordBatch: failing })), (e) => e.code === 'quota_exceeded' && e.partial.rolledBack === true);
        assert.equal((await rowsOf(engine)).length, 0, `${engine.dialect}: nothing of the file stays`);
        assert.deepEqual((await suppliers(engine)).map((s) => s.name), ['North'], 'the suppliers the file made are gone, the one from before is not');
    });
});

test('removing rows missing from the file never touches the linked table', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        const fi = { matchOn: ['code'], removeMissing: true };
        await run(csv(['A;BIKE 1SPD;North', 'B;BIKE 2SPD;South', 'C;BIKE 3SPD;East']), fi, deps(log));
        assert.ok(![...log.ledger.values()].includes(SUPPLIERS.id), 'the ledger holds the file\'s own rows only');
        const done = await run(csv(['A;BIKE 1SPD;North']), fi, deps(log));
        assert.equal(done.counts.removed, 2, engine.dialect);
        assert.deepEqual((await rowsOf(engine)).map((r) => r.code), ['A']);
        assert.deepEqual((await suppliers(engine)).map((s) => s.name), ['East', 'North', 'South'], 'no supplier removed');
    });
});

test('the dry run derives too: it counts what would change and makes no linked row', async () => {
    await onBoth(async (engine) => {
        const fi = { matchOn: ['code'] };
        await run(csv(['A;BIKE 1SPD;North', 'B;BIKE 2SPD;North']), fi, deps(memoryLog()));
        const same = await dry(csv(['A;BIKE 1SPD;North', 'B;BIKE 2SPD;North']), fi, deps(memoryLog()));
        assert.deepEqual([same.inserted, same.updated, same.unchanged, same.deriveErrors], [0, 0, 2, 0], engine.dialect);
        const moved = await dry(csv(['A;BIKE 1SPD;West', 'B;TYRE XLSPD;North', 'C;BIKE 3SPD;West']), fi, deps(memoryLog()));
        assert.deepEqual([moved.inserted, moved.updated, moved.unchanged, moved.deriveErrors], [1, 2, 0, 1]);
        assert.deepEqual((await suppliers(engine)).map((s) => s.name), ['North'], 'the dry run made no supplier');
    });
});

test('the preview\'s rows are derived, and a linked row that does not exist yet shows as empty', async () => {
    await onBoth(async (engine) => {
        const [north] = await writeRecordBatch(app, MODEL, SUPPLIERS, [{ name: 'North' }], OWNER);
        const derive = rowDeriver(target(), deps(null), { dryRun: true, show: true });
        const plan = planColumns(['Code', 'Description', 'Supplier'], PRICES, undefined);
        const shown = await tableRows([['A', 'BIKE 4SPD', 'North'], ['B', 'TYRE', 'West']], PRICES, { plan }, derive);
        derive.close();
        assert.deepEqual(shown.values.map((r) => [r.code, r.speeds, r.category, r.supplier_ref]), [['A', 4, 'bike', String(north)], ['B', null, 'tyre', null]], engine.dialect);
        assert.equal(derive.errors(), 0);
        assert.equal((await suppliers(engine)).length, 1);
    });
});

test('a row filter comes before the rules: a left-out row is never derived, a failure keeps its row of the file, and the preview marks it', async () => {
    const { openRowFilter } = require('./mailboxFileImportFilter.mts');
    await onBoth(async (engine) => {
        const file = csv(['A;TYRE T35;North', 'B;BIKE XLSPD;South', 'C;BELL;South', 'D;BIKE 9SPD;North']);
        const done = await run(file, { rowFilter: 'row.Description != "BELL" && row.Code != "A"' }, deps(memoryLog()));
        assert.deepEqual((await rowsOf(engine)).map((r) => r.code), ['B', 'D'], engine.dialect);
        assert.deepEqual([done.counts.filtered, done.counts.deriveErrors, done.counts.deriveFailures[0].row], [2, 1, 2], 'the failure is on the second row of the file');
        const derive = rowDeriver(target(), deps(null), { dryRun: true, show: true });
        const header = ['Code', 'Description', 'Supplier'];
        const shape = { plan: planColumns(header, PRICES, undefined), header, filter: openRowFilter({ rowFilter: 'row.Code != "A"' }), showLeftOut: true };
        const shown = await tableRows([['A', 'BIKE 4SPD', 'West'], ['B', 'BIKE 5SPD', 'West']], PRICES, shape, derive);
        derive.close();
        assert.deepEqual([shown.leftOut, shown.values.map((r) => [r.code, r.speeds ?? null])], [[0], [['A', null], ['B', 5]]], 'the left-out row shown mapped, without the rules');
    });
});

test('a table without rules goes through untouched, and nothing of the rules is loaded for it', async () => {
    const plain = { ...PRICES, derive: undefined };
    const derive = rowDeriver(target({}, plain), deps(null));
    const plan = planColumns(['Code', 'Description'], plain, undefined);
    const out = await tableRows([['A', 'BIKE 4SPD']], plain, { plan }, derive);
    assert.deepEqual(out.values, [{ code: 'A', description: 'BIKE 4SPD' }]);
    assert.equal(derive.errors(), 0);
    derive.close();
});

test('code rules run in one sandbox session per file, closed when the file is done', async () => {
    const coded = { ...PRICES, derive: [{ id: 'dr_code0001', kind: 'code', targets: ['note'], code: 'function derive(row) { return { note: String(row.description || "").toLowerCase() }; }' }] };
    const model = { ...MODEL, tables: [SUPPLIERS, coded] };
    assert.deepEqual(validateDataModel(model).errors, []);
    const { openSession } = require('../automation/codeSandboxSession.mts');
    await onBoth(async (engine) => {
        let opened = 0;
        let closed = 0;
        const openDeriveCode = async (o) => { opened += 1; const s = await openSession(o); return { ...s, close: () => { closed += 1; s.close(); } }; };
        const done = await run(csv(lines(2200)), {}, deps(memoryLog(), { openDeriveCode }), target({}, coded, model));
        assert.equal(done.counts.deriveErrors, 0, engine.dialect);
        assert.equal(opened, 1, 'one session for the three batches');
        await new Promise((resolve) => { setImmediate(resolve); });
        assert.equal(closed, 1);
        assert.equal((await rowsOf(engine))[0].note, 'bike 1spd');
    });
});
