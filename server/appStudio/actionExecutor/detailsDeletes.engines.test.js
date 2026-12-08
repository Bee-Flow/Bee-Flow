/**
 * The set-based deletes of a table with a details table (detailsDeletes.mts), on both engines
 * (SQLite in memory and Postgres through PGlite, foreign keys on): a filter-mode delete_record,
 * a replace, and the mailbox file import's own deletes (removing rows missing from the file,
 * taking back a file that failed). Each takes the details rows of the rows it deletes with them,
 * in the same batch; a table another delete rule points at is still refused.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/actionExecutor/detailsDeletes.engines.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootLinkedEngines, onEachEngine } = require('../../testUtils/linkedEngines.testkit');
const { memoryLog } = require('../../testUtils/mailImportLog.testkit');
const { validateDataModel } = require('../dataModel');
const { writeRecord, writeRecordBatch } = require('./records');
const { replaceRecordBatch } = require('./replaceRecords.mts');
const { executeDataStep } = require('./dispatch');
const { assertSetDeletable } = require('./detailsDeletes.mts');
const { importFile } = require('../mailboxFileImportWrite.mts');
const { readerFor } = require('../mailboxFileImportRead.mts');

const app = { id: 'app-ddl', userId: 'owner-1', organizationId: 'org-1' };
const OWNER = { id: app.userId, role: 'owner' };

const PRODUCTS = {
    id: 'tbl_ddlprod1', key: 'products', name: 'Products',
    fields: [
        { id: 'fld_ddlcode1', key: 'code', name: 'Code', type: 'text' },
        { id: 'fld_ddldesc1', key: 'description', name: 'Description', type: 'text' },
    ],
    deriveDetails: [{
        id: 'ds_ddlspec1',
        destination: { kind: 'details', table: 'tbl_ddlspec1', link: 'fld_ddllink1' },
        rules: [{ id: 'dr_ddlframe', kind: 'regex', target: 'frame_cm', from: 'description', patterns: ['(\\d+)\\s?CM'] }],
    }],
};
const LINK = { id: 'fld_ddllink1', key: 'product', name: 'Product', type: 'relation', unique: true, relation: { table: PRODUCTS.id, onDelete: 'cascade' } };
const SPECS = { id: 'tbl_ddlspec1', key: 'product_specs', name: 'Product specs', fields: [LINK, { id: 'fld_ddlframe', key: 'frame_cm', name: 'Frame (cm)', type: 'number' }] };
const MODEL = { modelVersion: 1, tables: [PRODUCTS, SPECS] };

// Both engines with the model laid down, emptied before every test (the details rows first).
const state = { engines: null, closers: [] };
test.before(async () => {
    assert.deepEqual(validateDataModel(MODEL).errors, []);
    state.engines = await bootLinkedEngines(MODEL, state.closers);
});
test.after(async () => { for (const end of state.closers.reverse()) await end(); });
const onBoth = (fn) => onEachEngine(state.engines, ['product_specs', 'products'], fn);

const codes = async (engine) => (await engine.all('SELECT code FROM "products" ORDER BY code', [])).map((r) => r.code);
const specCount = async (engine) => Number((await engine.all('SELECT COUNT(*) AS n FROM "product_specs"', []))[0].n);
const orphanSpecs = async (engine) => Number((await engine.all('SELECT COUNT(*) AS n FROM "product_specs" s WHERE NOT EXISTS (SELECT 1 FROM "products" p WHERE p.id = s.product)', []))[0].n);
const stat = (value) => ({ kind: 'static', value });
const stepCtx = { viewerId: OWNER.id, role: 'owner', viewer: OWNER, vars: {}, formValues: {} };

test('a filter-mode delete takes the details rows of the rows it deletes with them', async () => {
    await onBoth(async (engine) => {
        await writeRecordBatch(app, MODEL, PRODUCTS, [
            { code: 'A-1', description: 'TORVEL BIKE 54CM' }, { code: 'A-2', description: 'VANTRO BIKE 50CM' }, { code: 'B-1', description: 'MERLOK BIKE 48CM' },
        ], { viewer: OWNER, multiRow: true });
        assert.equal(await specCount(engine), 3);
        const res = await executeDataStep(app, MODEL, { kind: 'delete_record', tableId: PRODUCTS.id, filter: [{ field: 'code', op: 'startsWith', value: stat('A-') }] }, stepCtx);
        assert.equal(res.ok, true, `${engine.dialect}: ${JSON.stringify(res)}`);
        assert.equal(res.result.deleted, 2);
        assert.deepEqual(await codes(engine), ['B-1']);
        assert.equal(await specCount(engine), 1, 'only the details row of the row that stays');
        assert.equal(await orphanSpecs(engine), 0);
    });
});

test('a replace deletes the old rows with their details rows and gives the new rows theirs', async () => {
    await onBoth(async (engine) => {
        await writeRecord(app, MODEL, PRODUCTS, { code: 'R-1', description: 'TORVEL BIKE 52CM' }, { viewer: OWNER });
        await writeRecord(app, MODEL, PRODUCTS, { code: 'K-1', description: 'VANTRO BIKE 44CM' }, { viewer: OWNER });
        const out = await replaceRecordBatch(app, MODEL, PRODUCTS, [{ code: 'R-2', description: 'MERLOK BIKE 60CM' }],
            { viewer: OWNER, filters: [{ field: 'code', op: 'eq', value: 'R-1' }], limit: 10 });
        assert.equal(out.deleted, 1, engine.dialect);
        assert.deepEqual(await codes(engine), ['K-1', 'R-2']);
        assert.equal(await specCount(engine), 2);
        assert.equal(await orphanSpecs(engine), 0);
    });
});

test('the key path of a replaceWhere deletes the old rows with their details rows', async () => {
    const { replaceBefore } = require('./writeToRows.mts');
    await onBoth(async (engine) => {
        await writeRecord(app, MODEL, PRODUCTS, { code: 'W-1', description: 'TORVEL BIKE 52CM' }, { viewer: OWNER });
        await writeRecord(app, MODEL, PRODUCTS, { code: 'K-1', description: 'VANTRO BIKE 44CM' }, { viewer: OWNER });
        const run = { ctx: { role: 'owner' }, viewer: OWNER, resolveValue: (b) => b };
        const deleted = await replaceBefore(app, PRODUCTS, [{ field: 'code', op: 'eq', value: 'W-1' }], run, { model: MODEL });
        assert.equal(deleted, 1, engine.dialect);
        assert.deepEqual(await codes(engine), ['K-1']);
        assert.equal(await specCount(engine), 1);
    });
});

const csv = (lines) => Buffer.from(['Code;Description', ...lines].join('\n'));
const fileTarget = (fi) => ({ app, model: MODEL, connectorId: 'conn_ddl001', table: PRODUCTS, fi: { tableId: PRODUCTS.id, ...fi }, file: 'list.csv', ref: { messageId: 'm-1', attachmentId: 'att-1', threadKey: null, size: 100, format: 'csv' } });
const importDeps = (log, extra = {}) => ({ writeRecordBatch, importLog: log, tableRoom: async () => ({ rows: 0, cap: 0 }), now: () => 0, ...extra });
const runImport = (buffer, fi, d) => { const t = fileTarget(fi); return importFile(readerFor(buffer, 'csv', t.fi, { maxInflated: 0 }), t, { maxRows: 0, deps: d }); };

test('the mailbox import removes rows missing from the file with their details rows', async () => {
    await onBoth(async (engine) => {
        const log = memoryLog();
        const fi = { matchOn: ['code'], removeMissing: true };
        await runImport(csv(['A;TORVEL BIKE 54CM', 'B;VANTRO BIKE 50CM', 'C;MERLOK BIKE 48CM']), fi, importDeps(log));
        assert.equal(await specCount(engine), 3, `${engine.dialect}: the import wrote the details rows`);
        const done = await runImport(csv(['A;TORVEL BIKE 54CM']), fi, importDeps(log));
        assert.equal(done.counts.removed, 2);
        assert.deepEqual(await codes(engine), ['A']);
        assert.equal(await specCount(engine), 1);
        assert.equal(await orphanSpecs(engine), 0);
    });
});

test('a mailbox import that fails takes back its rows with their details rows', async () => {
    await onBoth(async (engine) => {
        let batches = 0;
        const failing = (a, m, table, rows, o) => {
            if (table.id === PRODUCTS.id) { batches += 1; if (batches === 2) throw Object.assign(new Error('Table row limit reached'), { status: 409, code: 'quota_exceeded' }); }
            return writeRecordBatch(a, m, table, rows, o);
        };
        const lines = Array.from({ length: 1500 }, (_, i) => `${String(i).padStart(5, '0')};BIKE ${(i % 30) + 40}CM`);
        await assert.rejects(runImport(csv(lines), {}, importDeps(memoryLog(), { writeRecordBatch: failing })),
            (e) => e.code === 'quota_exceeded' && e.partial.rolledBack === true);
        assert.deepEqual(await codes(engine), [], `${engine.dialect}: nothing of the file stays`);
        assert.equal(await specCount(engine), 0, 'and none of its details rows');
    });
});

test('a table another delete rule points at is still refused by the set-based deletes', () => {
    assert.doesNotThrow(() => assertSetDeletable(MODEL, PRODUCTS), 'a details link alone is followed');
    const NOTES = { id: 'tbl_ddlnote1', key: 'notes', name: 'Notes', fields: [{ id: 'fld_ddlnref1', key: 'product', name: 'Product', type: 'relation', relation: { table: PRODUCTS.id, onDelete: 'setNull' } }] };
    assert.throws(() => assertSetDeletable({ ...MODEL, tables: [...MODEL.tables, NOTES] }, PRODUCTS), (e) => e.code === 'delete_rules');
    const many = { ...SPECS, fields: [{ ...SPECS.fields[0], unique: false }, SPECS.fields[1]] };
    assert.throws(() => assertSetDeletable({ ...MODEL, tables: [PRODUCTS, many] }, PRODUCTS), (e) => e.code === 'delete_rules', 'a cascade that is not one row per row still walks');
    const PARTS = { id: 'tbl_ddlpart1', key: 'parts', name: 'Parts', fields: [{ id: 'fld_ddlpref1', key: 'spec', name: 'Spec', type: 'relation', relation: { table: SPECS.id, onDelete: 'cascade' } }] };
    assert.throws(() => assertSetDeletable({ ...MODEL, tables: [...MODEL.tables, PARTS] }, PRODUCTS), (e) => e.code === 'delete_rules', 'a details table rules point at in turn');
});
