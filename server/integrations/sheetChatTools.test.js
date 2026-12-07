'use strict';

/**
 * The chat's bulk spreadsheet tools (integrations/sheetChatTools.mts): find,
 * replace (a dry run first, then a confirmed write), rows page by page,
 * formulas computed or filled, a pivot. All of it runs on the server over the
 * whole tab; a write answers what each changed cell held before, for one undo
 * step in the open sheet.
 *
 * Run: cd server && node --test integrations/sheetChatTools.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { makeSheetChatTools, SHEET_CHAT_TOOLS, SHEET_CHAT_TOOL_NAMES } = require('./sheetChatTools.mts');
const { evaluateSheet } = require('../shared/expr/sheet.mjs');

const DOC = { id: 's1', userId: 'owner', name: 'Leden', docType: 'spreadsheet', settings: { sheet: { tabs: [{ id: 't1', name: 'Leden', datatableId: 'dt1' }, { id: 't2', name: 'Totals', datatableId: 'dt2' }] } } };

function world({ doc = DOC, start } = {}) {
    const tables = {
        dt1: { ...(start || { A1: 'Voornaam', B1: 'Bedrag', A2: 'Sem', B2: '10', A3: 'Anna', B3: '20', A4: 'sem', B4: '5', A5: 'Semra', B5: '7' }) },
        dt2: { A1: 'x' },
    };
    const writes = [];
    const tools = makeSheetChatTools({
        documents: { async getDocument(id, userId) { assert.strictEqual(userId, 'u1'); return id === doc.id ? doc : null; } },
        cells: {
            async readSheet(owner, table) { assert.strictEqual(owner, 'owner'); return { cells: { ...tables[table] }, rows: 5, columns: 26 }; },
            async writeCells(owner, table, cells) {
                assert.ok(Object.keys(cells).length <= 500);
                writes.push([table, cells]);
                for (const [k, v] of Object.entries(cells)) { if (v === '') delete tables[table][k]; else tables[table][k] = v; }
                return { cells };
            },
        },
        evaluate: evaluateSheet,
    });
    const call = (name, args) => tools.execute(name, { documentId: 's1', ...args }, 'u1');
    return { call, tables, writes };
}

test('the tools are offered with a schema each, and named for the dispatcher', () => {
    const names = SHEET_CHAT_TOOLS.map((t) => t.function.name);
    assert.deepStrictEqual(names, ['sheet_find', 'sheet_replace', 'sheet_query', 'sheet_evaluate', 'sheet_fill_formula', 'sheet_create_pivot']);
    for (const t of SHEET_CHAT_TOOLS) assert.ok(t.function.parameters.required.includes('documentId'), t.function.name);
    assert.ok(SHEET_CHAT_TOOL_NAMES.has('sheet_replace'));
});

test('find answers a count and the first cells, not the data', async () => {
    const { call } = world();
    const out = await call('sheet_find', { match: 'equals', value: 'Sem', column: 'Voornaam' });
    assert.strictEqual(out.count, 2);
    assert.deepStrictEqual(out.cells, ['A2', 'A4']);
    assert.strictEqual(out.truncated, false);
    assert.match((await call('sheet_find', { match: 'equals', value: 'Sem', column: 'Postcode' })).error, /no column "Postcode"/);
});

test('a find over many cells names only the first 50', async () => {
    const start = { A1: 'Naam' };
    for (let r = 2; r <= 1500; r++) start[`A${r}`] = 'Sem';
    const { call } = world({ start });
    const out = await call('sheet_find', { match: 'equals', value: 'Sem', column: 'A' });
    assert.strictEqual(out.count, 1499);
    assert.strictEqual(out.cells.length, 50);
    assert.strictEqual(out.truncated, true);
});

test('replace is a dry run by default: a count and a sample, nothing written', async () => {
    const { call, writes } = world();
    const out = await call('sheet_replace', { match: 'whole', find: 'Sem', replace: 'Gerard', column: 'Voornaam' });
    assert.strictEqual(out.dryRun, true);
    assert.strictEqual(out.matched, 2);
    assert.deepStrictEqual(out.sample, [{ cell: 'A2', before: 'Sem', after: 'Gerard' }, { cell: 'A4', before: 'sem', after: 'Gerard' }]);
    assert.match(out.message, /confirm: true/);
    assert.deepStrictEqual(writes, []);
    assert.strictEqual(out._sheetEdit, undefined);
});

test('a confirmed replace writes every match server-side and answers the undo step', async () => {
    const start = { A1: 'Voornaam' };
    for (let r = 2; r <= 1200; r++) start[`A${r}`] = r % 2 ? 'Anna' : 'Sem';
    const { call, tables, writes } = world({ start });
    const out = await call('sheet_replace', { match: 'whole', find: 'Sem', replace: 'Gerard', column: 'A', confirm: true });
    assert.strictEqual(out.replaced, 600);
    assert.strictEqual(tables.dt1.A2, 'Gerard');
    assert.strictEqual(tables.dt1.A3, 'Anna');
    assert.deepStrictEqual(writes.map((w) => Object.keys(w[1]).length), [500, 100]);
    assert.strictEqual(Object.keys(out._sheetEdit.changes).length, 600);
    assert.deepStrictEqual(out._sheetEdit.changes.A2, { before: 'Sem', after: 'Gerard' });
    assert.strictEqual(out._sheetEdit.tab, 't1');
    assert.strictEqual(out.documentId, 's1');
});

test('nothing to replace is said plainly, and writes nothing', async () => {
    const { call, writes } = world();
    const out = await call('sheet_replace', { match: 'whole', find: 'Piet', replace: 'Gerard', confirm: true });
    assert.strictEqual(out.replaced, 0);
    assert.deepStrictEqual(writes, []);
});

test('a reader who may only view gets no writing tool to work', async () => {
    const { call, writes } = world({ doc: { ...DOC, sharingRole: 'viewer' } });
    for (const [name, args] of [
        ['sheet_replace', { find: 'Sem', replace: 'X', confirm: true }],
        ['sheet_fill_formula', { range: 'C2:C5', formula: '=B2*2' }],
        ['sheet_create_pivot', { sourceRange: 'A1:B5', rowField: 'Voornaam', valuesField: 'Bedrag', aggregation: 'SUM', targetCell: 'D1' }],
    ]) assert.match((await call(name, args)).error, /read-only/, name);
    assert.deepStrictEqual(writes, []);
    assert.strictEqual((await call('sheet_find', { value: 'Sem' })).count, 3);
});

test('query reads rows a page at a time, filtered, with the header', async () => {
    const { call } = world();
    const out = await call('sheet_query', { where: { column: 'Voornaam', match: 'contains', value: 'sem' }, limit: 2 });
    assert.deepStrictEqual(out.header, { A: 'Voornaam', B: 'Bedrag' });
    assert.deepStrictEqual(out.rows, [{ row: 2, cells: { A: 'Sem', B: '10' } }, { row: 4, cells: { A: 'sem', B: '5' } }]);
    assert.strictEqual(out.total, 3);
    assert.strictEqual(out.nextOffset, 2);
    assert.strictEqual(out.tab.name, 'Leden');
});

test('query on a tab that was cut at import says so', async () => {
    const cut = { ...DOC, settings: { sheet: { ...DOC.settings.sheet, importCut: { dt1: { droppedRows: 12, droppedCols: 0 } } } } };
    const { call } = world({ doc: cut });
    assert.match((await call('sheet_query', {})).message, /cut when it was imported: 12 row/);
});

test('evaluate computes over the tab without writing', async () => {
    const { call, writes } = world();
    const out = await call('sheet_evaluate', { formulas: ['=COUNTIF(A2:A2000,"sem")', '=SUM(B2:B2000)'] });
    assert.deepStrictEqual(out.results, [{ formula: '=COUNTIF(A2:A2000,"sem")', value: '2' }, { formula: '=SUM(B2:B2000)', value: '42' }]);
    assert.deepStrictEqual(writes, []);
    assert.match((await call('sheet_evaluate', { formulas: [] })).error, /formulas/);
});

test('fill_formula writes one formula down a range, reports results and new errors, with the undo step', async () => {
    const { call, tables } = world();
    const out = await call('sheet_fill_formula', { range: 'C2:C5', formula: '=B2*2' });
    assert.deepStrictEqual([tables.dt1.C2, tables.dt1.C5], ['=B2*2', '=B5*2']);
    assert.strictEqual(out.written, 4);
    assert.match(out.message, /C2=20/);
    assert.deepStrictEqual(out.newErrors, []);
    assert.deepStrictEqual(out._sheetEdit.changes.C3, { before: '', after: '=B3*2' });
    const bad = await call('sheet_fill_formula', { range: 'D2:D3', formula: '=B2/0' });
    assert.deepStrictEqual(bad.newErrors, ['D2 #DIV/0!', 'D3 #DIV/0!']);
});

test('a new formula that names another tab is computed over that tab, on a tab that named none before', async () => {
    const { call } = world();
    const evaluated = await call('sheet_evaluate', { tab: 'Totals', formulas: ['=SUM(Leden!B2:B5)', '=COUNTIF(Leden!$A$2:$A$5,"sem")'] });
    assert.deepStrictEqual(evaluated.results.map((r) => r.value), ['42', '2']);
    const filled = await call('sheet_fill_formula', { tab: 'Totals', range: 'B2:B3', formula: '=SUM(Leden!$B$2:$B$5)' });
    assert.deepStrictEqual(filled.newErrors, []);
    assert.match(filled.message, /B2=42, B3=42/);
    assert.doesNotMatch(filled.message, /NEW ERRORS/);
});

test('on a tab that already names another tab, a write is checked as it now stands', async () => {
    const { call } = world();
    await call('sheet_fill_formula', { tab: 'Totals', range: 'B2:B2', formula: '=SUM(Leden!B2:B5)' });
    const next = await call('sheet_fill_formula', { tab: 'Totals', range: 'C2:C3', formula: '=B$2*2' });
    assert.match(next.message, /C2=84, C3=84/);
    const bad = await call('sheet_fill_formula', { tab: 'Totals', range: 'D2:D2', formula: '=1/0' });
    assert.deepStrictEqual(bad.newErrors, ['D2 #DIV/0!']);
});

test('create_pivot writes a summary table at the target cell', async () => {
    const { call, tables } = world();
    const out = await call('sheet_create_pivot', { sourceRange: 'A1:B5', rowField: 'Voornaam', valuesField: 'Bedrag', aggregation: 'SUM', targetCell: 'D1' });
    assert.ok(out._sheetEdit);
    assert.strictEqual(tables.dt1.D1, 'Voornaam');
    assert.strictEqual(tables.dt1.E1, 'SUM Bedrag');
    assert.match((await call('sheet_create_pivot', { sourceRange: 'A1:B5', rowField: 'Nope', valuesField: 'Bedrag', aggregation: 'SUM', targetCell: 'D1' })).error, /rowField "Nope"/);
});

test('another tab by name; a document that is not a spreadsheet, or not there, is explained', async () => {
    const { call } = world();
    assert.strictEqual((await call('sheet_find', { tab: 'totals', value: 'x' })).count, 1);
    const page = world({ doc: { ...DOC, docType: 'page' } });
    assert.match((await page.call('sheet_find', { value: 'x' })).error, /not a spreadsheet/);
    assert.match((await world().call('sheet_find', { documentId: 'nope', value: 'x' })).error, /not found/);
});
