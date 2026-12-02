'use strict';
/**
 * core/documents/ooxml/xlsx on a sheet of 100,000 rows, through the real worker pool with
 * a memory ceiling well below the production one: inspect and edits read the sheet with
 * the streaming walker and keep only the rows they need. A whole-tree parse of this sheet
 * needs several times the ceiling, so it would end the worker and fail the test. The time
 * bound is loose on purpose (it catches a pass per row, not a slow machine).
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/large.test.js
 */
process.env.DOCUMENT_PARSE_MEMORY_MB = '384';
process.env.OFFICE_EDIT_TIMEOUT_MS = '60000';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixtures: fx } = require('./xlsx.testkit');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const pool = require('../../documentParsePool');
const { runOoxmlJob } = require('../worker.mts');

const ROWS = 100_000;
const MAX_MS = 30_000;

test.after(() => pool.closeDocumentParsePool());

async function timed(t, label, job) {
    const started = Date.now();
    const out = await runOoxmlJob(job);
    const ms = Date.now() - started;
    t.diagnostic(`${label}: ${ms} ms`);
    assert.ok(ms < MAX_MS, `${label} took ${ms} ms`);
    return out;
}

test('100,000 rows: inspect and every edit that walks the rows run within the worker memory ceiling', async (t) => {
    const buffer = await fx.largeXlsx(ROWS);
    const overview = await timed(t, 'inspect overview', { handler: 'xlsx.inspect', buffer, args: { view: 'overview' } });
    assert.equal(overview.result.sheets[0].usedRange, `A1:D${ROWS}`);
    const cells = await timed(t, 'inspect cells', { handler: 'xlsx.inspect', buffer, args: { view: 'cells', sheet: 'Big', range: 'A50000:D50010' } });
    assert.equal(cells.result.rows[0].cells[3].formula, 'B50000*C50000');

    const set = await timed(t, 'set_cells', { handler: 'xlsx.edit', buffer, args: { operations: [{ op: 'set_cells', sheet: 'Big', cells: { B50000: 1, E50000: 'note' } }] } });
    assert.equal(set.result.ok, true);
    assert.ok(partText(set.output, 'xl/worksheets/sheet1.xml').includes('<c r="B50000"><v>1</v></c>'));

    const rows = Array.from({ length: 100 }, (_, i) => ['Person 3', i, 1.5]);
    const append = await timed(t, 'append_rows', { handler: 'xlsx.edit', buffer, args: { operations: [{ op: 'append_rows', sheet: 'Big', rows, fillDown: true }] } });
    assert.equal(append.result.ok, true);
    const last = ROWS + 100;
    assert.ok(partText(append.output, 'xl/worksheets/sheet1.xml').includes(`<c r="D${last}" s="1"><f>B${last}*C${last}</f></c></row></sheetData>`));

    const format = await timed(t, 'format_range', { handler: 'xlsx.edit', buffer, args: { operations: [{ op: 'format_range', sheet: 'Big', range: 'B:C', bold: true }] } });
    assert.equal(format.result.ok, true);
    assert.ok(format.result.applied[0].summary.includes(`B1:C${ROWS}`));

    const column = await timed(t, 'append_column', { handler: 'xlsx.edit', buffer, args: { operations: [{ op: 'append_column', sheet: 'Big', header: 'Margin', formula: '=D2*0.2' }] } });
    assert.equal(column.result.ok, true);
});
