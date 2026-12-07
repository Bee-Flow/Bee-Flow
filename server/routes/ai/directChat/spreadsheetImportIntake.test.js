'use strict';

/**
 * A spreadsheet attachment is imported as a document (spreadsheetImportIntake.js).
 * A workbook the file panel shows (its original kept) takes ONE route: the file
 * itself, changed with office_edit (a chart in it with add_chart); the import is
 * an analysis copy that the upload neither opens nor links (the chat opens it
 * once the AI builds in it). Any other spreadsheet opens as the document: the
 * scope and the SSE event are told, the note names the caveats. A problem or missing access
 * leaves the old text-only behaviour.
 *
 * Run: cd server && node --test routes/ai/directChat/spreadsheetImportIntake.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { importUploadedSpreadsheet, importNote, isSpreadsheetUpload, opensInFilePanel } = require('./spreadsheetImportIntake');

const result = {
    documentId: '11111111-2222-3333-4444-555555555555', name: 'Budget',
    tabs: [{ name: 'Main', rows: 3, cols: 2 }, { name: 'Totals', rows: 1, cols: 1 }],
    truncated: [{ tab: 'Main', droppedRows: 5, droppedCols: 1 }], unsupportedFunctions: ['XLOOKUP'], skippedSheets: ['Old'], emptySheets: [],
};
const NOTHING = { base: {}, note: '' };
const att = { name: 'Budget.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

test('a workbook the file panel shows: the copy opens nothing, links nothing, and the note sends changes to office_edit', async () => {
    const events = []; const marked = []; const hidden = [];
    const out = await importUploadedSpreadsheet({
        req: {}, send: (e, d) => events.push([e, d]), userId: 'u', buffer: Buffer.from('x'), att, beside: false,
        documentScope: { markCreated: (id) => marked.push(id) },
        deps: { sheetsAllowedFor: async () => true, importWorkbook: async () => result, markCopy: async (id, owner) => { hidden.push([id, owner]); } },
    });
    assert.deepStrictEqual(hidden, [[result.documentId, 'u']], 'the analysis copy is kept out of the Documents list');
    assert.deepStrictEqual(events, [], 'nothing opens beside the chat');
    assert.deepStrictEqual(out.base, { analysisCopy: { documentId: result.documentId } }, 'the chip keeps opening the file itself (no documentId); the upload remembers its copy for later turns');
    assert.deepStrictEqual(marked, [result.documentId], 'the copy stays usable for analysis');
    assert.match(out.note, /An analysis copy of "Budget\.xlsx" is kept as document 11111111-2222-3333-4444-555555555555 \(tabs: Main, Totals\); it opens beside the chat once you add a tab or charts to it/);
    assert.doesNotMatch(out.note, /not shown in the chat/);
    assert.match(out.note, /only for calculations, pivot tables or a dashboard/);
    assert.match(out.note, /Never change the person's data in this copy: when they ask to change their file .* use office_edit on "Budget\.xlsx"/);
    assert.match(out.note, /a chart in their file is office_edit add_chart/);
    assert.doesNotMatch(out.note, /opened in the side panel/);
});

test('a copy that could not be kept out of the Documents list is still told to the model', async () => {
    const out = await importUploadedSpreadsheet({
        req: {}, send: () => {}, userId: 'u', buffer: Buffer.from('x'), att, beside: false, documentScope: undefined,
        deps: { sheetsAllowedFor: async () => true, importWorkbook: async () => result, markCopy: async () => { throw new Error('store down'); } },
    });
    assert.match(out.note, /An analysis copy of "Budget\.xlsx" is kept as document/);
    assert.deepStrictEqual(out.base, { analysisCopy: { documentId: result.documentId } });
});

test('the file panel route is for a kept xlsx or xlsm original only', () => {
    assert.ok(opensInFilePanel({ storageKey: 'users/u/uploads/a.xlsx', format: 'xlsx' }));
    assert.ok(opensInFilePanel({ storageKey: 'users/u/uploads/a.xlsm', format: 'xlsm' }));
    assert.ok(!opensInFilePanel({}), 'not kept: the document is the only route');
    assert.ok(!opensInFilePanel({ storageKey: 'users/u/uploads/a.csv' }), 'csv has no file panel view');
    assert.ok(!opensInFilePanel(null));
});

test('an allowed import marks the scope, sends document_open and returns the note', async () => {
    const events = []; const marked = [];
    const out = await importUploadedSpreadsheet({
        req: {}, send: (e, d) => events.push([e, d]), userId: 'u', buffer: Buffer.from('x'), att,
        documentScope: { markCreated: (id) => marked.push(id) },
        deps: { sheetsAllowedFor: async () => true, importWorkbook: async (a) => { assert.strictEqual(a.fileName, 'Budget.xlsx'); return result; } },
    });
    assert.strictEqual(out.base.documentId, result.documentId);
    assert.deepStrictEqual(marked, [result.documentId]);
    assert.deepStrictEqual(events, [['document_open', { documentId: result.documentId, name: 'Budget', docType: 'spreadsheet', filename: 'Budget.xlsx' }]]);
    assert.match(out.note, /imported as document 11111111-2222-3333-4444-555555555555 and opened in the side panel/);
    assert.match(out.note, /this document is the file to change; document_download gives it back, built from the cells, without the original's formatting/);
    assert.match(out.note, /mode: "outline"[\s\S]*document_write\(\{ documentId, tab, cells, charts \}\)/);
    assert.match(out.note, /5 row\(s\) past row 2000 and 1 column\(s\) past column Z/);
    assert.match(out.note, /XLOOKUP/);
    assert.match(out.note, /Old/);
});

test('no access, or a failing import, changes nothing and does not throw', async () => {
    const events = [];
    const base = { req: {}, send: (e) => events.push(e), userId: 'u', buffer: Buffer.from('x'), att };
    assert.deepStrictEqual(await importUploadedSpreadsheet({ ...base, deps: { sheetsAllowedFor: async () => false, importWorkbook: async () => { throw new Error('must not run'); } } }), NOTHING);
    assert.deepStrictEqual(await importUploadedSpreadsheet({ ...base, deps: { sheetsAllowedFor: async () => true, importWorkbook: async () => { throw new Error('bad file'); } } }), NOTHING);
    assert.deepStrictEqual(events, []);
    assert.doesNotMatch(importNote({ ...result, truncated: [], unsupportedFunctions: [], skippedSheets: [] }), /cut|Not imported|kept as typed/);
});

test('a sheet without cells (a chart sheet) is named, so the model can say why there is no such tab', () => {
    assert.match(importNote({ ...result, emptySheets: ['Chart1'] }), /Not imported \(no cells: a chart sheet.*\): Chart1\./);
});

test('a chart sheet whose chart moved onto its data tab says where; one that did not says why', () => {
    const note = importNote({ ...result, convertedCharts: [{ sheet: 'Chart1', tab: 'Data' }], chartsNotConverted: [{ sheet: 'Chart2', reason: 'it is a scatter chart; only simple bar, line and pie charts are moved' }], emptySheets: ['Chart2'] });
    assert.match(note, /\[The chart of chart sheet "Chart1" is now a chart on tab "Data", beside its data\.\]/);
    assert.match(note, /\[The chart of "Chart2" stays in the original file: it is a scatter chart; only simple bar, line and pie charts are moved\.\]/);
});

test('a refusal by a storage limit reaches the model as a note, with what to do', async () => {
    const events = [];
    const refusal = Object.assign(new Error('You already have 2000 spreadsheet tabs, the most allowed is 2000. Remove tabs you no longer need from your spreadsheets, or ask your administrator to raise the limit.'), { code: 'quota_exceeded', status: 409 });
    const out = await importUploadedSpreadsheet({
        req: {}, send: (e) => events.push(e), userId: 'u', buffer: Buffer.from('x'), att,
        deps: { sheetsAllowedFor: async () => true, importWorkbook: async () => { throw refusal; } },
    });
    assert.deepStrictEqual(out.base, {});
    assert.match(out.note, /"Budget\.xlsx" could not be opened as a document, only its text is available: You already have 2000 spreadsheet tabs/);
    assert.match(out.note, /ask your administrator to raise the limit/);
    assert.deepStrictEqual(events, [], 'nothing opens in the side panel');
});

test('which attachments are spreadsheets', () => {
    for (const a of [{ name: 'a.ods' }, { name: 'A.XLSX' }, { name: 'x', type: 'text/csv' }, { name: 'x', type: 'application/vnd.oasis.opendocument.spreadsheet' }]) assert.ok(isSpreadsheetUpload(a), a.name);
    assert.ok(!isSpreadsheetUpload({ name: 'a.pdf', type: 'application/pdf' }));
});
