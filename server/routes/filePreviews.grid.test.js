/**
 * routes/filePreviews.mts, part=grid: a window of rows of a workbook's sheet for the panel's own grid.
 * Only a key under the caller's own prefix (a member of another organisation gets the same 404 as for a
 * missing file); the window is kept to FILE_PREVIEW_GRID_MAX_ROWS; a build without the 'xlsx.grid'
 * job answers 503 grid_unavailable (the GRID SEAM); a sheet that is not there is a 422; a file that is
 * not a workbook a 415.
 *
 * Run: cd server && node --test routes/filePreviews.grid.test.js
 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { serve } = require('../testUtils/routeHarness');
const { makeFilePreviewsRouter, gridRows } = require('./filePreviews.mts');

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

/** The documented wire shape (core/documents/preview/gridSource.mts), as the 'xlsx.grid' job gives it. */
function gridFixture(args) {
    if (args.sheet && args.sheet !== 'Data') return { error: 'There is no sheet "Nope"; the sheets are Data, Notes.' };
    return {
        sheets: [{ name: 'Data' }, { name: 'Notes', hidden: true }],
        sheet: 'Data', size: { rows: 3, columns: 3 }, frozen: { rows: 1, columns: 0 },
        columns: [{ column: 1, width: 120 }], merges: ['A1:C1'],
        styles: [{}, { bold: true, fill: '#FFEEAA', horizontal: 'center' }],
        from: args.rowsFrom, to: args.rowsTo,
        rows: [{ row: 1, cells: [{ column: 1, text: 'Prices', style: 1 }] }, { row: 2, cells: [{ column: 1, text: 'Pens' }, { column: 3, text: '€ 1,50' }] }],
    };
}

const jobs = [];
const router = (hasGrid) => makeFilePreviewsRouter({
    requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
    storage,
    renderer: { renderOfficeToPdf: async () => ({ status: 'unavailable' }) },
    hasJob: (name) => hasGrid && name === 'xlsx.grid',
    runJob: async (request) => { jobs.push({ handler: request.handler, args: request.args }); return { result: gridFixture(request.args) }; },
    limits: { maxFileBytes: 0, maxVersions: 20 },
    conversations: () => ({ readMessages: async () => null, appendRow: async () => {} }),
});

const withGrid = serve('/api/file-previews', router(true), { user: ANN });
const without = serve('/api/file-previews', router(false), { user: ANN });
after(() => { withGrid.close(); without.close(); });

const grid = (api, key, query = '', user = ANN) => api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=grid${query}`, { user });

test('a window of my workbook: the job is asked for that sheet and those rows, the answer is the grid', async () => {
    jobs.length = 0;
    const res = await grid(withGrid, 'users/ann/uploads/Book.xlsx', '&sheet=Data&rowsFrom=1&rowsTo=50');
    assert.equal(res.status, 200);
    assert.deepEqual(jobs, [{ handler: 'xlsx.grid', args: { sheet: 'Data', rowsFrom: 1, rowsTo: 50 } }]);
    assert.equal(res.body.sheet, 'Data');
    assert.deepEqual(res.body.sheets, [{ name: 'Data' }, { name: 'Notes', hidden: true }]);
    assert.deepEqual(res.body.rows[1], { row: 2, cells: [{ column: 1, text: 'Pens' }, { column: 3, text: '€ 1,50' }] });
    assert.deepEqual(res.body.styles[1], { bold: true, fill: '#FFEEAA', horizontal: 'center' });
});

test('a member of another organisation gets 404 for my workbook, the same as for a missing one', async () => {
    jobs.length = 0;
    const res = await grid(withGrid, 'users/ann/uploads/Book.xlsx', '', BOB);
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'file_not_found');
    assert.equal((await grid(withGrid, 'users/ann/uploads/gone.xlsx')).status, 404);
    assert.deepEqual(jobs, []);
});

test('without the xlsx.grid job in this build: 503 grid_unavailable, nothing run', async () => {
    jobs.length = 0;
    const res = await grid(without, 'users/ann/uploads/Book.xlsx');
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'grid_unavailable');
    assert.deepEqual(jobs, []);
});

test('a sheet that is not there is a 422 with the job\'s sentence; a PDF is a 415; a bad row number a 400', async () => {
    const missing = await grid(withGrid, 'users/ann/uploads/Book.xlsx', '&sheet=Nope');
    assert.equal(missing.status, 422);
    assert.equal(missing.body.code, 'grid_unreadable');
    assert.equal((await grid(withGrid, 'users/ann/uploads/offer.pdf')).status, 415);
    assert.equal((await grid(withGrid, 'users/ann/uploads/Book.xlsx', '&rowsFrom=0')).status, 400);
});

test('the window is kept to the row limit; 0 is no limit', () => {
    assert.deepEqual(gridRows({ rowsFrom: 1, rowsTo: 5000 }, 500), { rowsFrom: 1, rowsTo: 500 });
    assert.deepEqual(gridRows({ rowsFrom: 1001, rowsTo: 900 }, 500), { rowsFrom: 1001, rowsTo: 1001 });
    assert.deepEqual(gridRows({}, 500), { rowsFrom: 1, rowsTo: 100 });
    assert.deepEqual(gridRows({ rowsFrom: 1, rowsTo: 5000 }, 0), { rowsFrom: 1, rowsTo: 5000 });
});
