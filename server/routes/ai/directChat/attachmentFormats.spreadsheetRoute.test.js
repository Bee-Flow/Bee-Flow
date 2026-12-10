// @typecheck
/**
 * One route per uploaded spreadsheet (attachmentFormats.js handleSpreadsheet + spreadsheetImportIntake.js):
 *   - a kept .xlsx opens as itself: no document_open event, no document link on its chip, and the
 *     model is told the import is an analysis copy and that changes to the file go through office_edit;
 *   - a .csv (no file panel view, nothing office_edit can change) opens as the imported document.
 *
 * Storage is an in-memory stand-in on the storage module; the sheet gate and the import are stand-ins
 * on their modules (both are looked up when the upload is handled); the parsers are real.
 *
 * Run: cd server && node --test routes/ai/directChat/attachmentFormats.spreadsheetRoute.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.OFFICE_EDIT_TIMEOUT_MS = '0';
process.env.DOCUMENT_PARSE_TIMEOUT_MS = '0';

const configStore = require('../../../stores/configStore');
configStore.getConfig = async () => null;
const storageStore = require('../../../stores/storageStore');
storageStore.isAvailable = () => true;
storageStore.uploadFile = async () => undefined;
storageStore.uploadSealedFile = async (key) => ({ key });
require('../../studioDocuments/sheetGate').sheetsAllowedFor = async () => true;
const DOC_ID = '11111111-2222-3333-4444-555555555555';
require('../../../core/documents/sheetImport').importWorkbook = async () => ({
    documentId: DOC_ID, name: 'Budget', tabs: [{ name: 'Data', rows: 3, cols: 2 }], truncated: [], skippedSheets: [], unsupportedFunctions: [], emptySheets: [], convertedCharts: [], chartsNotConverted: [],
});

const F = require('../../../testUtils/ooxmlFixtures');
const { processAttachment } = require('./attachmentFormats');

function makeCtx() {
    /** @type {Array<[string, unknown]>} */
    const events = [];
    /** @type {Array<Record<string, any>>} */
    const contentParts = [];
    /** @type {Array<Record<string, any>>} */
    const persistedAttachments = [];
    return {
        events, contentParts, persistedAttachments,
        req: /** @type {any} */ ({}), send: (/** @type {string} */ e, /** @type {unknown} */ d) => { events.push([e, d]); }, documentScope: undefined,
        userId: 'u1', orgId: 'o1', convId: 'c1', modelId: 'm1', adapter: { supportsVision: () => false },
        config: { apiKey: 'k', url: 'https://x/' }, shield: null, summaries: [],
        /** @param {Record<string, unknown> & { name: string }} base @param {string} [fullText] */
        pushAttachment: async (base, fullText) => { persistedAttachments.push(fullText ? { ...base, extractedText: fullText } : base); },
        /** @param {string} text */
        scan: async (text) => text,
    };
}

const dataUrl = (/** @type {string} */ mime, /** @type {Buffer} */ bytes) => `data:${mime};base64,${bytes.toString('base64')}`;
const textOf = (/** @type {Array<Record<string, any>>} */ parts) => parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test('an uploaded workbook opens as itself: nothing opens the copy, its chip does not link it, changes go to office_edit', async () => {
    const ctx = makeCtx();
    await processAttachment({ name: 'Budget.xlsx', type: XLSX, content: dataUrl(XLSX, await F.exceljsXlsx()) }, /** @type {any} */ (ctx));
    const side = ctx.persistedAttachments[0];
    assert.equal(side.format, 'xlsx');
    assert.ok(String(side.storageKey).startsWith('users/u1/'), 'the file itself is kept, so the panel and office_edit reach it');
    assert.equal(side.documentId, undefined, 'the chip opens the file, not the copy');
    assert.deepEqual(ctx.events.filter(([e]) => e === 'document_open'), []);
    assert.match(textOf(ctx.contentParts), /An analysis copy of "Budget\.xlsx" is kept as document 11111111-2222-3333-4444-555555555555[\s\S]*use office_edit on "Budget\.xlsx"/);
});

test('an uploaded CSV opens as the imported sheet, the one route it has', async () => {
    const ctx = makeCtx();
    await processAttachment({ name: 'list.csv', type: 'text/csv', content: dataUrl('text/csv', Buffer.from('Name,Amount\nAnn,3\n')) }, /** @type {any} */ (ctx));
    const side = ctx.persistedAttachments[0];
    assert.equal(side.documentId, DOC_ID);
    assert.deepEqual(ctx.events, [['document_open', { documentId: DOC_ID, name: 'Budget', docType: 'spreadsheet', filename: 'list.csv' }]]);
    assert.match(textOf(ctx.contentParts), /opened in the side panel/);
});

// A later turn builds its document scope from the stored conversation (core/documents/aiDocumentScope.js): the
// import the upload's turn was told about must still be readable there, and nothing else may join it.
const UNRELATED = '99999999-8888-4777-8666-555555555555';
const nextTurnScope = (/** @type {Record<string, unknown>} */ side) => require('../../../core/documents/aiDocumentScope').createDocumentScope({
    history: [{ role: 'user', content: 'Maak een dashboard op basis van dit bestand', attachments: [side] }, { role: 'assistant', content: 'Ik lees het bestand.' }],
    message: 'Ja dat is ook wat ik vroeg',
});

test('a later turn may still read the analysis copy of a workbook attached earlier; an unrelated document stays out', async () => {
    const ctx = makeCtx();
    await processAttachment({ name: 'Bankafschriften.xlsx', type: XLSX, content: dataUrl(XLSX, await F.exceljsXlsx()) }, /** @type {any} */ (ctx));
    const side = ctx.persistedAttachments[0];
    assert.deepEqual(side.analysisCopy, { documentId: DOC_ID }, 'the upload keeps which document its analysis copy is');
    const scope = nextTurnScope(side);
    assert.ok(scope.has(DOC_ID), 'the id the model was told about is in scope');
    assert.ok(!scope.has(UNRELATED));
});

test('a later turn may still read the sheet a CSV was imported as, also once the panel beside the chat is closed', async () => {
    const ctx = makeCtx();
    await processAttachment({ name: 'list.csv', type: 'text/csv', content: dataUrl('text/csv', Buffer.from('Name,Amount\nAnn,3\n')) }, /** @type {any} */ (ctx));
    const scope = nextTurnScope(ctx.persistedAttachments[0]);
    assert.ok(scope.has(DOC_ID));
    assert.ok(!scope.has(UNRELATED));
});
