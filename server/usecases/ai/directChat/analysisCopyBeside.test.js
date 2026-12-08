// @typecheck
/**
 * The analysis copy of an uploaded workbook (routes/ai/directChat/spreadsheetImportIntake.js) is kept out of sight
 * until the AI builds in it: a new tab or charts written into it open it beside the chat, and only then does the
 * model read that the person sees it (usecases/ai/directChat/analysisCopyBeside.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/analysisCopyBeside.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openWrittenAnalysisCopy } = require('./analysisCopyBeside.mts');

const COPY = '11111111-2222-3333-4444-555555555555';

/** @param {Set<string>} hidden the documents that are a chat's hidden analysis copy */
function chat(hidden) {
    /** @type {Array<[string, unknown]>} */
    const events = [];
    /** @type {Array<[string, string]>} */
    const asked = [];
    const ctx = { userId: 'u1', send: (/** @type {string} */ type, /** @type {unknown} */ data) => { events.push([type, data]); } };
    const deps = { isHiddenChatCopy: async (/** @type {string} */ id, /** @type {string} */ owner) => { asked.push([id, owner]); return hidden.has(id); } };
    return { ctx, deps, events, asked };
}

const written = (extra = {}) => ({ documentId: COPY, name: 'Omzet-Q1', saved: 12, tab: { id: 't3', name: 'Dashboard' }, message: 'Saved 12 cell(s) in the new tab "Dashboard" of "Omzet-Q1".', ...extra });

test('a new tab or charts in the hidden analysis copy open it beside the chat, and the model reads that it is open', async () => {
    for (const extra of [{ createdTab: true }, { charts: 2 }]) {
        const { ctx, deps, events, asked } = chat(new Set([COPY]));
        const result = written(extra);
        assert.equal(await openWrittenAnalysisCopy('document_write', result, ctx, deps), true);
        assert.deepEqual(asked, [[COPY, 'u1']], 'asked as the person who wrote');
        assert.deepEqual(events, [['document_open', { documentId: COPY, name: 'Omzet-Q1', docType: 'spreadsheet' }]]);
        assert.match(result.message, /now opens beside the chat/);
        assert.match(result.message, /not their own file/);
        assert.ok(result.message.includes(`(/app/studio/documents/${COPY})`), 'a link to open it again later');
    }
});

test('anything else opens nothing and says nothing about where the sheet is', async () => {
    const cases = [
        ['a document that is no hidden copy', 'document_write', written({ createdTab: true }), new Set()],
        ['cells only', 'document_write', written(), new Set([COPY])],
        ['charts removed only', 'document_write', written({ charts: 0, chartsRemoved: 1 }), new Set([COPY])],
        ['a failed write', 'document_write', { error: 'At most 500 cells per call.' }, new Set([COPY])],
        ['another tool', 'sheet_create_pivot', written({ createdTab: true }), new Set([COPY])],
    ];
    for (const [label, tool, result, hidden] of /** @type {Array<[string, string, any, Set<string>]>} */ (cases)) {
        const { ctx, deps, events } = chat(hidden);
        const before = result.message;
        assert.equal(await openWrittenAnalysisCopy(tool, result, ctx, deps), false, label);
        assert.deepEqual(events, [], label);
        assert.equal(result.message, before, label);
    }
});

test('a store that cannot answer opens nothing and does not fail the write', async () => {
    const { ctx, events } = chat(new Set());
    const result = written({ createdTab: true });
    const deps = { isHiddenChatCopy: async () => { throw new Error('store down'); } };
    assert.equal(await openWrittenAnalysisCopy('document_write', result, ctx, deps), false);
    assert.deepEqual(events, []);
});
