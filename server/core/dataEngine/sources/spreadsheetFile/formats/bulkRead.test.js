'use strict';

/**
 * Reading a whole sheet in batches (bulkRead.mts): workbooks and CSV files far past the live
 * mirror's 10,000-row read cap come through whole, in batches, while the mirror's own reader
 * (./index.js readSheet) still stops at its cap.
 *
 * Run: cd server && node --test core/dataEngine/sources/spreadsheetFile/formats/bulkRead.test.js
 *
 * The measurement behind the reader's numbers is opt-in (a 300,000-row workbook takes a few
 * seconds to write and to read):
 *   BULK_READ_MEASURE=300000 node --test core/dataEngine/sources/spreadsheetFile/formats/bulkRead.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const ExcelJS = require('exceljs');
const XLSX = require('@e965/xlsx');

const { readRowsInBatches, excelCell } = require('./bulkRead.mts');
const formats = require('./index');

const ROWS = 12_500;
const HEADER = ['Order number', 'Supplier', 'Price', 'Unit'];
const row = (i) => [String(i).padStart(8, '0'), `Supplier ${i % 7}`, (i % 1000) / 10, 'Pieces'];

/** A workbook as Excel lays out its package (workbook part first), written by the streaming writer. */
async function workbook(rows, { sheets = ['Prices'], headerAt = 1 } = {}) {
    const out = new PassThrough();
    const chunks = [];
    out.on('data', (c) => chunks.push(c));
    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useSharedStrings: true });
    for (const name of sheets) {
        const ws = wb.addWorksheet(name);
        for (let i = 1; i < headerAt; i += 1) ws.addRow([`Title line ${i}`]).commit();
        ws.addRow(HEADER).commit();
        for (let i = 0; i < rows; i += 1) {
            if (i === 3) ws.addRow([]).commit();      // a blank line is dropped
            ws.addRow(row(i)).commit();
        }
        ws.commit();
    }
    await wb.commit();
    return Buffer.concat(chunks);
}

const csv = (rows) => Buffer.from([HEADER.join(';'), ...Array.from({ length: rows }, (_, i) => row(i).join(';'))].join('\n'));

async function collect(buffer, opts) {
    const batches = [];
    const result = await readRowsInBatches(buffer, { batchSize: 1000, ...opts }, async (rows) => { batches.push(rows); });
    return { result, batches, rows: batches.flat() };
}

test('a workbook far past the mirror\'s cap is read whole, in batches, with the header and cell types intact', async () => {
    const { result, batches, rows } = await collect(await workbook(ROWS), { format: 'xlsx' });
    assert.deepEqual([result.rows, result.truncated, result.sheet], [ROWS, false, 'Prices']);
    assert.deepEqual(result.header, HEADER);
    assert.equal(batches.length, Math.ceil(ROWS / 1000));
    assert.ok(batches.every((b) => b.length <= 1000));
    assert.deepEqual(rows[0], ['00000000', 'Supplier 0', 0, 'Pieces']);
    assert.deepEqual(rows[ROWS - 1], row(ROWS - 1), 'the last row is there, leading zeros and numbers as they were');
});

test('a CSV far past the mirror\'s cap is read whole, in batches', async () => {
    const { result, rows } = await collect(csv(ROWS), { format: 'csv' });
    assert.deepEqual([result.rows, result.truncated, rows.length], [ROWS, false, ROWS]);
    assert.deepEqual(rows[ROWS - 1], row(ROWS - 1).map(String));
});

test('the mirror\'s own reader still stops at 10,000 rows', async () => {
    const read = await formats.readSheet(csv(ROWS), { format: 'csv', maxRows: 50_000 });
    assert.deepEqual([read.rows.length, read.truncated], [formats.MAX_ROWS, true]);
    assert.equal(formats.MAX_ROWS, 10_000);
});

test('with no batch handler the rows are only counted; maxRows stops and says there were more', async () => {
    const buffer = csv(ROWS);
    assert.deepEqual(await readRowsInBatches(buffer, { format: 'csv' }, null), { sheet: null, header: HEADER, rows: ROWS, truncated: false });
    const cut = await collect(buffer, { format: 'csv', maxRows: 10 });
    assert.deepEqual([cut.result.rows, cut.result.truncated, cut.rows.length], [10, true, 10]);
});

test('a sheet by name or position, and a header row further down', async () => {
    const buffer = await workbook(5, { sheets: ['Cover', 'Lines'], headerAt: 3 });
    for (const sheet of ['Lines', 1]) {
        const { result, rows } = await collect(buffer, { format: 'xlsx', sheet, headerRow: 3 });
        assert.deepEqual([result.sheet, result.header, rows.length], ['Lines', HEADER, 5]);
    }
    await assert.rejects(readRowsInBatches(buffer, { format: 'xlsx', sheet: 'Nope' }, null), (e) => e.code === 'sheet_missing');
    await assert.rejects(readRowsInBatches(buffer, { format: 'xlsx', headerRow: 40 }, null), (e) => e.code === 'header_missing');
});

test('a package that stores its sheets before the workbook part is read too', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([HEADER, ...Array.from({ length: 30 }, (_, i) => row(i))]), 'Prices');
    const { result, rows } = await collect(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), { format: 'xlsx' });
    assert.deepEqual([result.sheet, result.rows, rows[29]], ['Prices', 30, row(29)]);
});

test('bytes that are no workbook are refused, a CSV\'s formula guard is taken off', async () => {
    await assert.rejects(readRowsInBatches(Buffer.from('hello'), { format: 'xlsx' }, null), (e) => e.code === 'format_unsupported');
    const { rows } = await collect(Buffer.from("Name;Price\n'=SUM(A1);3\n"), { format: 'csv' });
    assert.deepEqual(rows, [['=SUM(A1)', '3']]);
});

test('exceljs cell values become reader cells', () => {
    assert.equal(excelCell({ richText: [{ text: 'a' }, { text: 'b' }] }), 'ab');
    assert.equal(excelCell({ formula: 'A1*2', result: 4 }), 4);
    assert.equal(excelCell({ error: '#N/A' }), null);
    assert.equal(excelCell({ text: 'site', hyperlink: 'https://example.test' }), 'site');
    assert.equal(excelCell(Number.NaN), null);
});

const MEASURE = Number(process.env.BULK_READ_MEASURE) || 0;
test('measurement: a large workbook read in batches (opt-in)', { skip: MEASURE ? false : 'set BULK_READ_MEASURE=<rows> to run' }, async () => {
    const buffer = await workbook(MEASURE);
    let peak = 0;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
    const t0 = Date.now();
    const result = await readRowsInBatches(buffer, { format: 'xlsx', maxUncompressedBytes: 8 * 1024 ** 3 }, async () => {});
    clearInterval(timer);
    console.log(`bulkRead: ${result.rows} rows, ${(buffer.length / 1e6).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s, peak RSS ${Math.round(peak / 1e6)} MB`);
    assert.equal(result.rows, MEASURE);
});
