'use strict';

/**
 * A file source (fileSource.mts): the header row and the rows to skip, column names as keys, the
 * row number of every row, pages over one read of the file (a resumed load reads on from its
 * page), deletes by a tombstone field, and the validator that accepts a file source and the
 * tombstone. The last test loads a file into a raw table on the real Postgres app engine (PGlite).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/fileSource.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { fileReader, bulkCells, columnKeys, tombstoneTest, FILE_ROW_NUMBER } = require('./fileSource.mts');
const { useWarehouseApp } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { inspectRead } = require('./inspectSource.mts');
const { validateDataModel } = require('../dataModel/modelValidate');

const csv = (lines) => Buffer.from(lines.join('\n') + '\n', 'utf8');
const reader = (buffer, cfg, pageRows) => fileReader(bulkCells(buffer, { attachmentId: 'att', format: 'csv', headerRow: 1, skipRows: 0, ...cfg }), { headerRow: cfg.headerRow ?? 1 }, { pageRows });

/** Every page of a reader from `token`, as one list of rows. */
async function readAll(read, token = null) {
    const rows = [];
    let pages = 0;
    for (;;) {
        const page = await read(token, null);
        rows.push(...page.rows);
        pages += 1;
        if (page.next === null) return { rows, pages };
        token = page.next;
    }
}

const FILE = csv(['Export of 2026-12-01', 'by the bookkeeping', 'Ext ID,Amount,Ext ID,Deleted', ...Array.from({ length: 11 }, (_, i) => `k${i + 1},${i + 1},dup${i + 1},${i === 3 ? 'yes' : ''}`)]);

test('rows to skip, the header row as keys, and the row number of every row', async () => {
    const { rows, pages } = await readAll(reader(FILE, { skipRows: 2 }, 4));
    assert.equal(pages, 3);
    assert.equal(rows.length, 11);
    assert.deepEqual(Object.keys(rows[0]).sort(), [FILE_ROW_NUMBER, 'amount', 'deleted', 'ext_id', 'ext_id_2'].sort());
    assert.deepEqual(rows.map((r) => r[FILE_ROW_NUMBER]), Array.from({ length: 11 }, (_, i) => i + 1));
    assert.equal(rows[10].ext_id, 'k11');
    assert.equal(String(rows[10].amount), '11');
});

test('a resumed load reads on from its page; a page beyond the file is the end', async () => {
    const all = await readAll(reader(FILE, { skipRows: 2 }, 4));
    const resumed = await readAll(reader(FILE, { skipRows: 2 }, 4), '8');
    assert.deepEqual(resumed.rows.map((r) => r.ext_id), all.rows.slice(8).map((r) => r.ext_id));
    assert.deepEqual(resumed.rows.map((r) => r[FILE_ROW_NUMBER]), [9, 10, 11]);
});

test('without a header row the first row is data and the columns are col_1, col_2, …', async () => {
    const { rows } = await readAll(reader(csv(['a1,b1', 'a2,b2', 'a3,b3']), { headerRow: 0 }, 2));
    assert.deepEqual(rows.map((r) => [r.col_1, r.col_2, r[FILE_ROW_NUMBER]]), [['a1', 'b1', 1], ['a2', 'b2', 2], ['a3', 'b3', 3]]);
    assert.deepEqual(columnKeys(['Unit price (€)', '2024', '', 'Café'], true), ['unit_price', 'col_2024', 'col_3', 'cafe']);
});

test('an inspection of a file proposes its own columns: the row number is never a column, a key or a cursor', async () => {
    const insp = await inspectRead(reader(FILE, { skipRows: 2 }, 50), null);
    assert.deepEqual(insp.columns.map((c) => c.key), ['ext_id', 'amount', 'ext_id_2', 'deleted']);
    assert.deepEqual(insp.keyCandidates[0], ['ext_id']);
    assert.ok(!insp.cursorCandidates.includes(FILE_ROW_NUMBER));
});

test('a file that cannot be read fails with a code, not the parser\'s text', async () => {
    const read = reader(csv(['', '']), { skipRows: 0 }, 10);
    await assert.rejects(read(null, null), (e) => e.status === 422 && e.code === 'header_missing');
});

test('a tombstone field marks a row deleted: its values, or a yes', () => {
    const yes = tombstoneTest({ deletes: 'tombstoneField', tombstone: { field: 'deleted' } });
    assert.deepEqual(['yes', 'X', true, 1, '', null, 'no', false].map((v) => yes({ deleted: v })), [true, true, true, true, false, false, false, false]);
    const status = tombstoneTest({ deletes: 'tombstoneField', tombstone: { field: 'status', values: ['Removed', 'gone'] } });
    assert.deepEqual(['removed', 'GONE', 'active'].map((v) => status({ status: v })), [true, true, false]);
    assert.equal(tombstoneTest({ deletes: 'reconcile', tombstone: { field: 'deleted' } })({ deleted: 'yes' }), false);
});

test('the validator takes a file source and a tombstone field, and refuses what is not one', () => {
    const raw = { id: 'tbl_raw001', key: 'orders_raw', name: 'Orders', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} }, fields: [{ id: 'fld_ext001', key: 'ext_id', name: 'Ext', type: 'text' }] };
    const model = (file, load) => ({ modelVersion: 2, tables: [raw], connectors: [{ id: 'conn_file01', name: 'Orders', kind: 'file', file, load: { target: raw.id, strategy: 'full', key: ['ext_id'], ...load } }] });
    const ok = validateDataModel(model({ attachmentId: 'att_1', format: 'csv', headerRow: 1, skipRows: 2 }, { deletes: 'tombstoneField', tombstone: { field: 'deleted', values: ['yes'] } }));
    assert.deepEqual(ok.errors, []);
    const bad = validateDataModel(model({ attachmentId: 'att_1', format: 'pdf', headerRow: 3, password: 'x' }, { tombstone: { field: 'deleted' } }));
    const text = bad.errors.join('\n');
    for (const rx of [/file has unknown keys: password/, /file.format must be one of/, /file.headerRow is 1/, /tombstone is only for deletes "tombstoneField"/]) assert.match(text, rx);
    const noLoad = validateDataModel({ modelVersion: 2, tables: [raw], connectors: [{ id: 'conn_file02', name: 'x', kind: 'file', file: { attachmentId: 'att_1' } }] });
    assert.match(noLoad.errors.join('\n'), /a file only loads a raw table/);
    // The checks every connector gets: no credential, no inline secret, no key of another kind, a short name.
    const good = model({ attachmentId: 'att_1' }, {}).connectors[0];
    const shared = validateDataModel({ ...model({ attachmentId: 'att_1' }, {}), connectors: [{ ...good, name: 'n'.repeat(500), auth: { type: 'bearer', credentialProvider: 'example_crm' }, apiKey: 'x', url: 'https://api.example.test' }] });
    for (const rx of [/\.name exceeds/, /\.auth is not allowed/, /apiKey looks like an inline secret/, /does not take: .*url/]) assert.match(shared.errors.join('\n'), rx);
});

const wh = useWarehouseApp(test);

test('a file loads into a raw table: row numbers kept, tombstoned keys marked deleted on the next load', async (t) => {
    const BASE = wh.model;
    t.after(() => { wh.model = BASE; });
    wh.model = { ...BASE, connectors: BASE.connectors.map((c) => ({ ...c, kind: 'file', load: { ...c.load, deletes: 'tombstoneField', tombstone: { field: 'deleted' } } })) };
    await wh.open();
    const file = (deleted) => csv(['ext_id,email,amount,deleted', ...Array.from({ length: 7 }, (_, i) => `k${i + 1},p${i + 1}@example.test,${i + 1},${deleted.includes(i + 1) ? 'yes' : ''}`)]);
    const run = (jobId, buffer) => runLoadJob(wh.job(jobId), wh.ctx(), wh.loadDeps(reader(buffer, {}, 3)));
    const first = await run('31', file([]));
    assert.equal(first.status, 'done', JSON.stringify(first));
    assert.equal(first.inserted, 7);
    const numbers = await wh.query('SELECT "_bf_key", "_bf_row" FROM "contacts_raw" ORDER BY "_bf_row"');
    assert.deepEqual(numbers.map((r) => Number(r._bf_row)), [1, 2, 3, 4, 5, 6, 7]);
    const second = await run('32', file([2, 5]));
    assert.equal(second.deleted, 2);
    const gone = await wh.query('SELECT "_bf_key" FROM "contacts_raw" WHERE "_bf_deleted_at" IS NOT NULL ORDER BY "_bf_key"');
    assert.equal(gone.length, 2);
    const third = await run('33', file([]));
    assert.equal(third.deleted, 0);
    assert.equal((await wh.query('SELECT "_bf_key" FROM "contacts_raw" WHERE "_bf_deleted_at" IS NOT NULL')).length, 0, 'a key the file has again is live again');
});

test('a file whose header names a column "id" reads it as "source_id" and says it renamed it', async () => {
    const page = await reader(Buffer.from('id;Name\n1;A\n2;B\n'), {})(null, null);
    assert.deepEqual(Object.keys(page.rows[0]).filter((k) => k !== FILE_ROW_NUMBER), ['source_id', 'name']);
    assert.deepEqual(page.renamed, [{ from: 'id', to: 'source_id' }]);
});
