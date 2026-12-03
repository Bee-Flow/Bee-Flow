/**
 * routes/filePreviews.mts, part=grid: a window of rows of a workbook's sheet for the panel's own grid,
 * read from the 'xlsx.grid' job's result into the wire shape (each look kept once, formulas left out).
 * Only a key under the caller's own prefix (a member of another organisation gets the same 404 as for a
 * missing file); the window is kept to OFFICE_GRID_MAX_ROWS; a sheet that is not there is a 422; a
 * file that is not a workbook a 415. The real 'xlsx.grid' job, run in process on a real workbook,
 * gives the same wire shape.
 *
 * Run: cd server && node --test routes/filePreviews.grid.test.js
 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { serve } = require('../testUtils/routeHarness');
const { makeFilePreviewsRouter, gridRows, personLocale } = require('./filePreviews.mts');
const { runOoxmlJobInProcess } = require('../core/documents/ooxml/worker.mts');
const X = require('../testUtils/ooxmlXlsxFixtures');

const ANN = { id: 'ann', organizationId: 'org-a', role: 'user' };
const BOB = { id: 'bob', organizationId: 'org-b', role: 'user' };

const FILES = new Map([
    ['users/ann/uploads/Book.xlsx', Buffer.from('PK workbook')],
    ['users/ann/uploads/offer.pdf', Buffer.from('%PDF-1.7')],
]);
const storage = {
    isAvailable: () => true,
    streamFile: async (key) => {
        if (!FILES.has(key)) throw new Error('missing');
        const bytes = FILES.get(key);
        return { stream: Readable.from([bytes]), contentLength: bytes.length };
    },
};

/** A result of the 'xlsx.grid' job as its API note documents it (OFFICE-FILES-XLSX-API "Worker job xlsx.grid"). */
function gridFixture(args) {
    if (args.sheet && args.sheet !== 'Data') return { error: 'There is no sheet called "Nope".' };
    return {
        packageHash: 'abc',
        sheets: [
            { name: 'Data', index: 0, state: 'visible', kind: 'worksheet' },
            { name: 'Notes', index: 1, state: 'hidden', kind: 'worksheet' },
            { name: 'Chart1', index: 2, state: 'visible', kind: 'chartsheet' },
        ],
        sheet: {
            name: 'Data', index: 0, rows: 3, cols: 3, defaultColWidth: 64, defaultRowHeight: 20,
            colWidths: [120, 64, 0], rowHeights: {}, frozen: { rows: 1, cols: 0 },
            merges: [{ ref: 'A1:C1', r: 1, c: 1, rows: 1, cols: 3 }], tables: [],
            window: { rowsFrom: args.rowsFrom, rowsTo: args.rowsTo },
            cells: [
                { r: 1, c: 1, text: 'Prices', bold: true, fill: '#FFEEAA', align: 'center' },
                { r: 2, c: 1, text: 'Pens' },
                { r: 2, c: 3, text: '€ 1,50', formula: '=B2*2', align: 'right' },
                { r: 3, c: 3, text: '€ 2,00', align: 'right' },
            ],
        },
    };
}

const jobs = [];
const router = (runJob) => makeFilePreviewsRouter({
    requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
    storage,
    renderer: { renderOfficeToPdf: async () => ({ status: 'unavailable' }) },
    runJob,
    limits: { maxFileBytes: 0, maxVersions: 20 },
    conversations: () => ({ readMessages: async () => null, appendRow: async () => {} }),
    localeOf: async () => 'nl-NL',
});

const withGrid = serve('/api/file-previews', router(async (request) => { jobs.push({ handler: request.handler, args: request.args }); return { result: gridFixture(request.args) }; }), { user: ANN });
const realJob = serve('/api/file-previews', router(async (request) => runOoxmlJobInProcess({ ...request, buffer: await X.exceljsWorkbookXlsx() })), { user: ANN });
after(() => { withGrid.close(); realJob.close(); });

const grid = (api, key, query = '', user = ANN) => api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=grid${query}`, { user });

test('a window of my workbook: the job is asked for that sheet and those rows, the answer is the grid', async () => {
    jobs.length = 0;
    const res = await grid(withGrid, 'users/ann/uploads/Book.xlsx', '&sheet=Data&rowsFrom=1&rowsTo=50');
    assert.equal(res.status, 200);
    assert.deepEqual(jobs, [{ handler: 'xlsx.grid', args: { sheet: 'Data', rowsFrom: 1, rowsTo: 50, locale: 'nl-NL' } }]);
    assert.equal(res.body.sheet, 'Data');
    assert.deepEqual(res.body.sheets, [{ name: 'Data' }, { name: 'Notes', hidden: true }]);
    assert.deepEqual(res.body.size, { rows: 3, columns: 3 });
    assert.deepEqual(res.body.frozen, { rows: 1, columns: 0 });
    assert.equal(res.body.defaultWidth, 64);
    assert.deepEqual(res.body.columns, [{ column: 1, width: 120 }, { column: 2, width: 64 }, { column: 3, width: 0 }]);
    assert.deepEqual(res.body.merges, ['A1:C1']);
    assert.deepEqual([res.body.from, res.body.to], [1, 50]);
    assert.deepEqual(res.body.styles, [{ bold: true, fill: '#FFEEAA', horizontal: 'center' }, { horizontal: 'right' }]);
    assert.deepEqual(res.body.rows, [
        { row: 1, cells: [{ column: 1, text: 'Prices', style: 0 }] },
        { row: 2, cells: [{ column: 1, text: 'Pens' }, { column: 3, text: '€ 1,50', style: 1 }] },
        { row: 3, cells: [{ column: 3, text: '€ 2,00', style: 1 }] },
    ]);
});

test('a member of another organisation gets 404 for my workbook, the same as for a missing one', async () => {
    jobs.length = 0;
    const res = await grid(withGrid, 'users/ann/uploads/Book.xlsx', '', BOB);
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'file_not_found');
    assert.equal((await grid(withGrid, 'users/ann/uploads/gone.xlsx')).status, 404);
    assert.deepEqual(jobs, []);
});

test('the real xlsx.grid job: its result reads into the same wire shape', async () => {
    const res = await grid(realJob, 'users/ann/uploads/Book.xlsx', '&sheet=Sales&rowsFrom=1&rowsTo=3');
    assert.equal(res.status, 200);
    assert.equal(res.body.sheet, 'Sales');
    assert.ok(res.body.sheets.some((s) => s.name === 'Sales'));
    assert.deepEqual([res.body.from, res.body.to].map(Number.isInteger), [true, true]);
    const texts = res.body.rows.flatMap((r) => r.cells.map((c) => c.text));
    assert.ok(texts.includes('Pens'), JSON.stringify(res.body.rows));
    assert.ok(res.body.columns.every((c) => Number.isInteger(c.column) && c.width >= 0));
});

test('a sheet that is not there is a 422 with the job\'s sentence; a PDF is a 415; a bad row number a 400', async () => {
    const missing = await grid(withGrid, 'users/ann/uploads/Book.xlsx', '&sheet=Nope');
    assert.equal(missing.status, 422);
    assert.equal(missing.body.code, 'grid_unreadable');
    assert.equal((await grid(withGrid, 'users/ann/uploads/offer.pdf')).status, 415);
    assert.equal((await grid(withGrid, 'users/ann/uploads/Book.xlsx', '&rowsFrom=0')).status, 400);
});

test('the window is kept to the row limit (OFFICE_GRID_MAX_ROWS, 200 by default); 0 is no limit', () => {
    assert.deepEqual(gridRows({ rowsFrom: 1, rowsTo: 5000 }), { rowsFrom: 1, rowsTo: 200 });
    assert.deepEqual(gridRows({ rowsFrom: 1, rowsTo: 5000 }, 500), { rowsFrom: 1, rowsTo: 500 });
    assert.deepEqual(gridRows({ rowsFrom: 1001, rowsTo: 900 }, 500), { rowsFrom: 1001, rowsTo: 1001 });
    assert.deepEqual(gridRows({}, 500), { rowsFrom: 1, rowsTo: 100 });
    assert.deepEqual(gridRows({ rowsFrom: 1, rowsTo: 5000 }, 0), { rowsFrom: 1, rowsTo: 5000 });
});

test('the grid is in the person\'s language: their preferred locale, else the request\'s, else English; the real job writes Dutch', async () => {
    const req = (header) => ({ acceptsLanguages: () => (header ? [header] : ['*']) });
    assert.equal(await personLocale(req('en-GB'), 'ann', async () => ({ preferredLocale: 'nl' })), 'nl');
    assert.equal(await personLocale(req('de-DE'), 'ann', async () => ({ preferredLocale: null })), 'de-DE');
    assert.equal(await personLocale(req(null), 'ann', async () => { throw new Error('no database'); }), 'en');
    const res = await grid(realJob, 'users/ann/uploads/Book.xlsx', '&sheet=Calc&rowsFrom=1&rowsTo=5');
    assert.equal(res.status, 200);
    const texts = res.body.rows.flatMap((r) => r.cells.map((c) => c.text));
    assert.ok(texts.includes('WAAR') && texts.includes('#N/B'), JSON.stringify(texts));
});
