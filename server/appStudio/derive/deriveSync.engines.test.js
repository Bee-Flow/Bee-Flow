/**
 * Derived values on every write (deriveSync.mts) through the real write paths, on both engines
 * (SQLite in memory and Postgres through PGlite): writeRecord (create and update),
 * writeRecordBatch, the keyed upsert, replaceWhere, a transaction step, a filter-mode update, and
 * the details table of a row (deriveDetails.mts).
 *
 * What it pins: a write that touches a field the rules read gets its derived fields in the same
 * write; an update reads the stored row for the fields it does not bring; a write that touches no
 * source leaves the derived fields alone (also one set by hand); `derive: false` derives nothing
 * (the mailbox import derives its rows itself); a details row is made once per row, kept current,
 * and goes with its row.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveSync.engines.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootLinkedEngines, useEngineAsAppStore } = require('../../testUtils/linkedEngines.testkit');
const { validateDataModel } = require('../dataModel');
const { writeRecord, writeRecordBatch, eraseRecord } = require('../actionExecutor/records');
const { upsertRowsByKey } = require('../actionExecutor/upsertByKey.mts');
const { replaceRecordBatch } = require('../actionExecutor/replaceRecords.mts');
const { transactionStep } = require('../actionExecutor/transactionStep.mts');
const { executeDataStep } = require('../actionExecutor/dispatch');

const app = { id: 'app-dsy', userId: 'owner-1', organizationId: 'org-1' };
const OWNER = { id: app.userId, role: 'owner' };

const PRODUCTS = {
    id: 'tbl_dsyprod1', key: 'products', name: 'Products',
    fields: [
        { id: 'fld_dsycode1', key: 'code', name: 'Code', type: 'text' },
        { id: 'fld_dsydesc1', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_dsybrand', key: 'brand', name: 'Brand', type: 'text' },
        { id: 'fld_dsyspd01', key: 'speeds', name: 'Speeds', type: 'number', subtype: 'integer' },
        { id: 'fld_dsycat01', key: 'category', name: 'Category', type: 'select', options: ['bike', 'part', 'other'] },
        { id: 'fld_dsylabel', key: 'label', name: 'Label', type: 'text' },
        { id: 'fld_dsytags1', key: 'tags', name: 'Tags', type: 'multiselect', options: ['disc', 'carbon', 'electric'] },
    ],
    derive: [
        { id: 'dr_dsyspeed', kind: 'regex', target: 'speeds', from: 'description', patterns: ['(\\d+)\\s?SPD'] },
        { id: 'dr_dsycateg', kind: 'keywords', target: 'category', from: 'description', otherwise: 'other', cases: [{ value: 'bike', patterns: ['\\bBIKE\\b'] }, { value: 'part', patterns: ['\\bCHAIN\\b'] }] },
        { id: 'dr_dsylabel', kind: 'expr', target: 'label', expr: "brand + ' ' + category" },
        { id: 'dr_dsytags1', kind: 'keywords', target: 'tags', from: 'description', cases: [{ value: 'disc', patterns: ['DISC'] }, { value: 'carbon', patterns: ['CARBON'] }, { value: 'electric', patterns: ['\\bE-'] }] },
    ],
    deriveDetails: [{
        id: 'ds_dsyspec1',
        destination: { kind: 'details', table: 'tbl_dsyspec1', link: 'fld_dsylink1' },
        rules: [
            { id: 'dr_dsyframe', kind: 'regex', target: 'frame_cm', from: 'description', patterns: ['(\\d+)\\s?CM'] },
            { id: 'dr_dsymater', kind: 'keywords', target: 'material', from: 'description', cases: [{ value: 'carbon', patterns: ['CARBON'] }, { value: 'alloy', patterns: ['ALLOY'] }] },
        ],
    }],
};
const SPECS = {
    id: 'tbl_dsyspec1', key: 'product_specs', name: 'Product specs',
    fields: [
        { id: 'fld_dsylink1', key: 'product', name: 'Product', type: 'relation', unique: true, relation: { table: PRODUCTS.id, onDelete: 'cascade' } },
        { id: 'fld_dsyframe', key: 'frame_cm', name: 'Frame (cm)', type: 'number' },
        { id: 'fld_dsymater', key: 'material', name: 'Material', type: 'text' },
    ],
};
const MODEL = { modelVersion: 1, tables: [PRODUCTS, SPECS] };

const closers = [];
let engines;
test.after(async () => { for (const end of closers.reverse()) await end(); });

test('(setup) the model is valid and laid down on both engines', async () => {
    assert.deepEqual(validateDataModel(MODEL).errors, []);
    engines = await bootLinkedEngines(MODEL, closers);
});

async function onBoth(fn) {
    for (const engine of Object.values(engines)) {
        await engine.run('DELETE FROM "product_specs"', []);
        await engine.run('DELETE FROM "products"', []);
        const restore = useEngineAsAppStore(engine);
        try { await fn(engine); } finally { restore(); }
    }
}

const product = async (engine, id) => (await engine.all('SELECT * FROM "products" WHERE id = ?', [id]))[0];
const specsOf = async (engine, id) => engine.all('SELECT product, frame_cm, material FROM "product_specs" WHERE product = ?', [id]);
const num = (v) => (v === null || v === undefined ? null : Number(v));
const list = (v) => (v === null || v === undefined ? null : JSON.parse(v));

test('a create gets its derived fields in the same write, and its details row', async () => {
    await onBoth(async (engine) => {
        const { id } = await writeRecord(app, MODEL, PRODUCTS, { code: 'B-1', brand: 'TORVEL', description: 'TORVEL BIKE 11SPD DISC CARBON 54CM' }, { viewer: OWNER });
        const row = await product(engine, id);
        assert.deepEqual([num(row.speeds), row.category, row.label, list(row.tags)], [11, 'bike', 'TORVEL bike', ['disc', 'carbon']], engine.dialect);
        const specs = await specsOf(engine, id);
        assert.equal(specs.length, 1, 'one details row');
        assert.deepEqual([num(specs[0].frame_cm), specs[0].material], [54, 'carbon']);
    });
});

test('an update that touches a source re-derives from the stored row and the new values', async () => {
    await onBoth(async (engine) => {
        const { id } = await writeRecord(app, MODEL, PRODUCTS, { code: 'B-2', brand: 'VANTRO', description: 'VANTRO BIKE 9SPD ALLOY 50CM' }, { viewer: OWNER });
        // Only the brand changes: the label rule reads the brand and the stored category.
        await writeRecord(app, MODEL, PRODUCTS, { brand: 'MERLOK' }, { viewer: OWNER, recordId: id });
        assert.equal((await product(engine, id)).label, 'MERLOK bike', engine.dialect);
        await writeRecord(app, MODEL, PRODUCTS, { description: 'MERLOK CHAIN 12SPD CARBON 1CM' }, { viewer: OWNER, recordId: id });
        const row = await product(engine, id);
        assert.deepEqual([num(row.speeds), row.category, row.label, list(row.tags)], [12, 'part', 'MERLOK part', ['carbon']]);
        const specs = await specsOf(engine, id);
        assert.equal(specs.length, 1, 'the details row is updated, not doubled');
        assert.deepEqual([num(specs[0].frame_cm), specs[0].material], [1, 'carbon']);
    });
});

test('a write that touches no source leaves the derived fields alone, also one set by hand', async () => {
    await onBoth(async (engine) => {
        const { id } = await writeRecord(app, MODEL, PRODUCTS, { code: 'B-3', brand: 'TORVEL', description: 'TORVEL BIKE 7SPD' }, { viewer: OWNER });
        await writeRecord(app, MODEL, PRODUCTS, { speeds: 8, code: 'B-3b' }, { viewer: OWNER, recordId: id });
        const row = await product(engine, id);
        assert.deepEqual([num(row.speeds), row.code, row.category], [8, 'B-3b', 'bike'], engine.dialect);
        const { id: other } = await writeRecord(app, MODEL, PRODUCTS, { code: 'B-4', speeds: 3 }, { viewer: OWNER });
        assert.equal(num((await product(engine, other)).speeds), 3, 'a create that names no source keeps a value given by hand');
    });
});

test('a batch derives every row; derive:false writes the rows as given', async () => {
    await onBoth(async (engine) => {
        const ids = await writeRecordBatch(app, MODEL, PRODUCTS, [
            { code: 'C-1', brand: 'TORVEL', description: 'TORVEL BIKE 10SPD 56CM' },
            { code: 'C-2', brand: 'VANTRO', description: 'VANTRO CHAIN 10SPD' },
        ], { viewer: OWNER, multiRow: true });
        const rows = await Promise.all(ids.map((id) => product(engine, id)));
        assert.deepEqual(rows.map((r) => [num(r.speeds), r.category]), [[10, 'bike'], [10, 'part']], engine.dialect);
        assert.equal((await specsOf(engine, ids[0])).length, 1);
        assert.equal(num((await specsOf(engine, ids[0]))[0].frame_cm), 56);

        const [plain] = await writeRecordBatch(app, MODEL, PRODUCTS, [{ code: 'C-3', description: 'TORVEL BIKE 3SPD', speeds: 99 }], { viewer: OWNER, derive: false });
        const row = await product(engine, plain);
        assert.deepEqual([num(row.speeds), row.category], [99, null], 'nothing derived');
        assert.equal((await specsOf(engine, plain)).length, 0, 'no details row');
    });
});

test('the keyed upsert derives new and changed rows; with derive:false it does not', async () => {
    await onBoth(async (engine) => {
        const opts = { keyFields: ['code'], viewer: OWNER };
        const first = await upsertRowsByKey(app, MODEL, PRODUCTS, [{ code: 'U-1', brand: 'TORVEL', description: 'TORVEL BIKE 11SPD 52CM' }], opts);
        assert.equal(first.inserted.length, 1);
        const id = first.inserted[0];
        assert.deepEqual([num((await product(engine, id)).speeds), (await product(engine, id)).category], [11, 'bike'], engine.dialect);
        assert.equal(num((await specsOf(engine, id))[0].frame_cm), 52);

        const second = await upsertRowsByKey(app, MODEL, PRODUCTS, [{ code: 'U-1', description: 'TORVEL CHAIN 12SPD 48CM' }], opts);
        assert.deepEqual([second.updated, second.unchanged], [1, 0]);
        const row = await product(engine, id);
        assert.deepEqual([num(row.speeds), row.category, row.label], [12, 'part', 'TORVEL part'], 'the brand came from the stored row');
        assert.equal(num((await specsOf(engine, id))[0].frame_cm), 48);

        const same = await upsertRowsByKey(app, MODEL, PRODUCTS, [{ code: 'U-1', description: 'TORVEL CHAIN 12SPD 48CM' }], opts);
        assert.deepEqual([same.updated, same.unchanged], [0, 1], 'derived values that come out the same change nothing');

        await upsertRowsByKey(app, MODEL, PRODUCTS, [{ code: 'U-1', description: 'TORVEL BIKE 1SPD' }], { ...opts, derive: false });
        assert.equal(num((await product(engine, id)).speeds), 12, 'derive:false leaves the derived fields as they were');
    });
});

test('deleting a row deletes its details row', async () => {
    await onBoth(async (engine) => {
        const { id } = await writeRecord(app, MODEL, PRODUCTS, { code: 'D-1', description: 'MERLOK BIKE 60CM' }, { viewer: OWNER });
        assert.equal((await specsOf(engine, id)).length, 1);
        await eraseRecord(app, MODEL, PRODUCTS, id, { viewer: OWNER });
        assert.equal((await specsOf(engine, id)).length, 0, engine.dialect);
    });
});

const stat = (value) => ({ kind: 'static', value });
const stepCtx = { viewerId: OWNER.id, role: 'owner', viewer: OWNER, vars: {}, formValues: {} };

test('replaceWhere derives the rows it inserts', async () => {
    // A table with a details table follows a delete rule, which a set-based replace refuses: the fields set alone here.
    const { deriveDetails: _details, ...plain } = PRODUCTS;
    const model = { modelVersion: 1, tables: [plain] };
    await onBoth(async (engine) => {
        await writeRecord(app, model, plain, { code: 'R-1', description: 'TORVEL BIKE 5SPD' }, { viewer: OWNER });
        const { ids, deleted } = await replaceRecordBatch(app, model, plain, [{ code: 'R-2', brand: 'VANTRO', description: 'VANTRO BIKE 6SPD 44CM' }],
            { viewer: OWNER, filters: [{ field: 'code', op: 'eq', value: 'R-1' }], limit: 10 });
        assert.equal(deleted, 1);
        const row = await product(engine, ids[0]);
        assert.deepEqual([num(row.speeds), row.label], [6, 'VANTRO bike'], engine.dialect);
    });
});

test('a transaction derives the rows its children created and updated, after the commit', async () => {
    await onBoth(async (engine) => {
        const { id } = await writeRecord(app, MODEL, PRODUCTS, { code: 'T-1', brand: 'MERLOK', description: 'MERLOK BIKE 8SPD' }, { viewer: OWNER });
        const res = await transactionStep(app, MODEL, { kind: 'transaction', steps: [
            { kind: 'create_record', tableId: PRODUCTS.id, values: { code: stat('T-2'), brand: stat('TORVEL'), description: stat('TORVEL CHAIN 11SPD 30CM') }, resultVar: 'made' },
            { kind: 'update_record', tableId: PRODUCTS.id, recordId: stat(id), values: { description: stat('MERLOK BIKE 9SPD 58CM') } },
            { kind: 'update_record', tableId: PRODUCTS.id, recordId: stat(id), values: { code: stat('T-1b') } },
        ] }, stepCtx);
        assert.equal(res.ok, true, JSON.stringify(res));
        const made = await product(engine, res.result.results[0].id);
        assert.deepEqual([num(made.speeds), made.category, made.label], [11, 'part', 'TORVEL part'], engine.dialect);
        assert.equal(num((await specsOf(engine, made.id))[0].frame_cm), 30);
        const updated = await product(engine, id);
        assert.deepEqual([num(updated.speeds), updated.code], [9, 'T-1b']);
        assert.equal(num((await specsOf(engine, id))[0].frame_cm), 58);
    });
});

test('a filter-mode update derives the rows it changed', async () => {
    await onBoth(async (engine) => {
        const { id } = await writeRecord(app, MODEL, PRODUCTS, { code: 'F-1', brand: 'VANTRO', description: 'VANTRO BIKE 4SPD' }, { viewer: OWNER });
        const res = await executeDataStep(app, MODEL, {
            kind: 'update_record', tableId: PRODUCTS.id, filter: [{ field: 'code', op: 'eq', value: 'F-1' }],
            values: { description: stat('VANTRO CHAIN 12SPD DISC 40CM') },
        }, stepCtx);
        assert.equal(res.ok, true, JSON.stringify(res));
        const row = await product(engine, id);
        assert.deepEqual([num(row.speeds), row.category, list(row.tags)], [12, 'part', ['disc']], engine.dialect);
        assert.equal(num((await specsOf(engine, id))[0].frame_cm), 40);
    });
});

test('a backfill fills the fields and the details rows of rows written without the rules; pending says when one is due', async () => {
    const { usePglitePool } = require('../../testUtils/pglitePool');
    const { makeTableJobStore, TABLE_JOBS_DDL } = require('../../stores/studioAppData/tableJobs.mts');
    const { startBackfill, dryRunBackfill, backfillPending } = require('./deriveBackfill.mts');
    const { pg, close } = usePglitePool();
    closers.push(close);
    await pg.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY); INSERT INTO studio_apps (id) VALUES ('${app.id}')`);
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
    const jobs = makeTableJobStore({ query: (sql, params) => pg.query(sql, params) });
    const ctx = { app, model: MODEL, table: PRODUCTS };
    await onBoth(async (engine) => {
        await pg.exec('DELETE FROM studio_app_table_jobs; DELETE FROM studio_app_derive_stale');
        const ids = await writeRecordBatch(app, MODEL, PRODUCTS, [
            { code: 'K-1', brand: 'TORVEL', description: 'TORVEL BIKE 11SPD CARBON 54CM' },
            { code: 'K-2', brand: 'MERLOK', description: 'MERLOK BELL' },
        ], { viewer: OWNER, multiRow: true, derive: false });
        assert.deepEqual(await backfillPending(ctx, { jobs }), { rulesChanged: true, stale: false }, 'no run used these rules yet');
        await jobs.markStale(app.id, PRODUCTS.id, 'sync');

        const dry = await dryRunBackfill(ctx, {}, { jobs });
        assert.deepEqual([dry.wouldChange, dry.detailsWouldChange], [2, 2], engine.dialect);
        assert.equal((await specsOf(engine, ids[0])).length, 0, 'a dry run writes no details row');

        const started = await startBackfill(ctx, { jobs });
        await started.finished;
        const row = await product(engine, ids[0]);
        assert.deepEqual([num(row.speeds), row.category, list(row.tags)], [11, 'bike', ['carbon']]);
        const specs = await specsOf(engine, ids[0]);
        assert.deepEqual(specs.map((s) => [num(s.frame_cm), s.material]), [[54, 'carbon']]);
        assert.equal((await specsOf(engine, ids[1])).length, 1, 'a row the details rules find nothing in still gets its details row');
        assert.deepEqual(await backfillPending(ctx, { jobs }), { rulesChanged: false, stale: false }, 'the finished run used these rules and cleared the mark');

        const changed = { ...PRODUCTS, derive: PRODUCTS.derive.slice(0, 2) };
        assert.equal((await backfillPending({ app, table: changed }, { jobs })).rulesChanged, true, 'rules saved after the run');
    });
});
