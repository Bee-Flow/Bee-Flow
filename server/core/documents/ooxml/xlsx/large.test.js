'use strict';
/**
 * core/documents/ooxml/xlsx on a sheet of 100,000 rows, through the real worker pool with
 * a memory ceiling well below the production one: inspect and edits read the sheet with
 * the streaming walker and keep only the rows they need. A whole-tree parse of this sheet
 * needs several times the ceiling, so it would end the worker and fail the test.
 *
 * Time: every job first runs on a sheet of a tenth of the rows, on this machine, in this
 * process. The 100,000-row run then gets a worker deadline (OFFICE_EDIT_TIMEOUT_MS, read
 * per job) of LINEAR times that: work that grows with the rows takes about ten times as
 * long (less, with the fixed cost of a job), a pass per row about a hundred times. The worker ends a job past its deadline, so a slow runner moves the bound with it
 * and only work that is not linear fails.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/large.test.js
 */
process.env.DOCUMENT_PARSE_MEMORY_MB = '384';
/** The deadline of the calibration runs: only a backstop, the bound is set per job below. */
const CALIBRATION_DEADLINE_MS = '120000';
process.env.OFFICE_EDIT_TIMEOUT_MS = CALIBRATION_DEADLINE_MS;

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixtures: fx } = require('./xlsx.testkit');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const pool = require('../../documentParsePool');
const { runOoxmlJob } = require('../worker.mts');

const ROWS = 100_000;
const SMALL_ROWS = ROWS / 10;
/** Ten times the rows may take at most this many times as long. */
const LINEAR = 25;
/** A floor for jobs whose small run is too short to scale from reliably. */
const MIN_BOUND_MS = 2_000;

test.after(() => pool.closeDocumentParsePool());

/** The two sheets every test runs on. */
async function sheets() {
    return { small: await fx.largeXlsx(SMALL_ROWS), large: await fx.largeXlsx(ROWS) };
}

/** Row `share` of the way down a sheet of `rows` rows, so both runs walk the same part of their sheet. */
const at = (rows, share) => Math.round(rows * share);

/**
 * The job on the small sheet, then on the large one with a worker deadline scaled from the
 * small run; the large run's result.
 * @param {import('node:test').TestContext} t
 * @param {string} label
 * @param {{ small: Buffer, large: Buffer }} buffers
 * @param {(buffer: Buffer, rows: number) => Parameters<typeof runOoxmlJob>[0]} job
 */
async function linear(t, label, buffers, job) {
    let started = Date.now();
    await runOoxmlJob(job(buffers.small, SMALL_ROWS));
    const smallMs = Date.now() - started;
    const boundMs = Math.max(MIN_BOUND_MS, smallMs * LINEAR);
    process.env.OFFICE_EDIT_TIMEOUT_MS = String(boundMs);
    try {
        started = Date.now();
        const out = await runOoxmlJob(job(buffers.large, ROWS)).catch((err) => {
            if (err?.code === 'timeout') assert.fail(`${label}: ${ROWS} rows were still running after ${boundMs} ms, ${LINEAR}× the ${smallMs} ms of ${SMALL_ROWS} rows`);
            throw err;
        });
        const ms = Date.now() - started;
        t.diagnostic(`${label}: ${SMALL_ROWS} rows ${smallMs} ms, ${ROWS} rows ${ms} ms (${(ms / Math.max(1, smallMs)).toFixed(1)}×, bound ${boundMs} ms)`);
        assert.ok(ms < boundMs, `${label}: ${ms} ms for ${ROWS} rows against ${smallMs} ms for ${SMALL_ROWS}`);
        return out;
    } finally {
        process.env.OFFICE_EDIT_TIMEOUT_MS = CALIBRATION_DEADLINE_MS;
    }
}

test('100,000 rows: inspect and every edit that walks the rows run within the worker memory ceiling', async (t) => {
    const buffers = await sheets();
    const overview = await linear(t, 'inspect overview', buffers, (buffer) => ({ handler: 'xlsx.inspect', buffer, args: { view: 'overview' } }));
    assert.equal(overview.result.sheets[0].usedRange, `A1:D${ROWS}`);
    const cells = await linear(t, 'inspect cells', buffers, (buffer, rows) => ({ handler: 'xlsx.inspect', buffer, args: { view: 'cells', sheet: 'Big', range: `A${at(rows, 0.5)}:D${at(rows, 0.5) + 10}` } }));
    assert.ok(cells.result.text.includes('A50000:D50000 | "Person 0" | 50000 | '), cells.result.text.slice(0, 200));
    assert.ok(cells.result.text.includes('=B50000*C50000 → '), cells.result.text.slice(0, 200));

    const set = await linear(t, 'set_cells', buffers, (buffer, rows) => ({ handler: 'xlsx.edit', buffer, args: { operations: [{ op: 'set_cells', sheet: 'Big', cells: { [`B${at(rows, 0.5)}`]: 1, [`E${at(rows, 0.5)}`]: 'note' } }] } }));
    assert.equal(set.result.ok, true);
    assert.ok(partText(set.output, 'xl/worksheets/sheet1.xml').includes('<c r="B50000"><v>1</v></c>'));

    const rows = Array.from({ length: 100 }, (_, i) => ['Person 3', i, 1.5]);
    const append = await linear(t, 'append_rows', buffers, (buffer) => ({ handler: 'xlsx.edit', buffer, args: { operations: [{ op: 'append_rows', sheet: 'Big', rows, fillDown: true }] } }));
    assert.equal(append.result.ok, true);
    const last = ROWS + 100;
    assert.ok(partText(append.output, 'xl/worksheets/sheet1.xml').includes(`<c r="D${last}" s="1"><f>B${last}*C${last}</f></c></row></sheetData>`));

    const format = await linear(t, 'format_range', buffers, (buffer) => ({ handler: 'xlsx.edit', buffer, args: { operations: [{ op: 'format_range', sheet: 'Big', range: 'B:C', bold: true }] } }));
    assert.equal(format.result.ok, true);
    assert.ok(format.result.applied[0].summary.includes(`B1:C${ROWS}`));

    const column = await linear(t, 'append_column', buffers, (buffer) => ({ handler: 'xlsx.edit', buffer, args: { operations: [{ op: 'append_column', sheet: 'Big', header: 'Margin', formula: '=D2*0.2' }] } }));
    assert.equal(column.result.ok, true);
});

test('100,000 rows: the summary, a grid page, a selection and the formatting operations grow with the rows, not faster', async (t) => {
    const buffers = await sheets();
    const summary = await linear(t, 'inspect cells summary', buffers, (buffer) => ({ handler: 'xlsx.inspect', buffer, args: { view: 'cells' } }));
    assert.ok(summary.result.text.includes(`sheet Big!A1:D${ROWS}`), summary.result.text.slice(0, 300));
    const grid = await linear(t, 'grid page', buffers, (buffer, rows) => ({ handler: 'xlsx.grid', buffer, args: { rowsFrom: at(rows, 0.6) + 1 } }));
    assert.deepEqual(grid.result.sheet.window, { rowsFrom: 60_001, rowsTo: 60_200, nextRowsFrom: 60_201 });
    const selection = await linear(t, 'selection', buffers, (buffer) => ({ handler: 'xlsx.selection', buffer, args: { refs: ['Big!D:D'] } }));
    assert.ok(selection.result.text.includes(`Big!D1:D${ROWS} (${ROWS} rows × 1 column)`), selection.result.text);
    const operations = [
        { op: 'autofit_columns', sheet: 'Big' },
        { op: 'freeze_panes', sheet: 'Big', rows: 1 },
        { op: 'add_conditional_format', sheet: 'Big', range: 'D:D', kind: 'dataBar' },
        { op: 'format_range', sheet: 'Big', range: 'A1:D1', fontName: 'Arial', fontSize: 12 },
    ];
    const edit = await linear(t, 'formatting operations', buffers, (buffer) => ({ handler: 'xlsx.edit', buffer, args: { operations } }));
    assert.equal(edit.result.ok, true, JSON.stringify(edit.result));
    assert.ok(partText(edit.output, 'xl/worksheets/sheet1.xml').includes(`<conditionalFormatting sqref="D1:D${ROWS}">`));
});
