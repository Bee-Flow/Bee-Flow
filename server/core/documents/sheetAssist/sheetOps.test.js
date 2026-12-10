'use strict';

/**
 * The spreadsheet operations the chat runs server-side (sheetOps.mts): finding
 * cells, planning a replace, reading rows page by page, computing formulas
 * without writing them. Pure: cells in, answers out.
 *
 * Run: cd server && node --test core/documents/sheetAssist/sheetOps.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const ops = require('./sheetOps.mts');
const { evaluateSheet } = require('../../../shared/expr/sheet.mjs');

const CELLS = {
    A1: 'Voornaam', B1: 'Achternaam', C1: 'Bedrag',
    A2: 'Sem', B2: 'de Vries', C2: '120',
    A3: 'Semra', B3: 'Jansen', C3: '80',
    A4: 'sem', B4: 'Bakker', C4: '=C2+C3',
    A5: 'Anna', B5: 'Sem', C5: '15',
};
const SHOWN = evaluateSheet(CELLS);

test('a column is named by its letter or by its header in row 1, and means the rows under the header', () => {
    assert.deepStrictEqual(ops.areaOf(CELLS, SHOWN, { column: 'B' }), { c0: 1, c1: 1, r0: 1, r1: 1999 });
    assert.deepStrictEqual(ops.areaOf(CELLS, SHOWN, { column: 'voornaam' }), { c0: 0, c1: 0, r0: 1, r1: 1999 });
    assert.deepStrictEqual(ops.areaOf(CELLS, SHOWN, { range: 'A2:B3' }), { c0: 0, c1: 1, r0: 1, r1: 2 });
    assert.strictEqual(ops.areaOf(CELLS, SHOWN, {}), null);
    assert.match(ops.areaOf(CELLS, SHOWN, { column: 'Postcode' }).error, /no column "Postcode".*Voornaam, Achternaam, Bedrag/);
    assert.match(ops.areaOf(CELLS, SHOWN, { range: 'A1:ZZ9' }).error, /range/);
});

test('find counts every match and names cells in reading order, on equals, contains, regex or a condition', () => {
    const find = (args) => ops.findCells(CELLS, SHOWN, args);
    assert.deepStrictEqual(find({ match: 'equals', value: 'Sem', column: 'A' }), { cells: ['A2', 'A4'] });
    assert.deepStrictEqual(find({ match: 'equals', value: 'Sem', column: 'A', caseSensitive: true }), { cells: ['A2'] });
    assert.deepStrictEqual(find({ match: 'contains', value: 'sem' }), { cells: ['A2', 'A3', 'A4', 'B5'] });
    assert.deepStrictEqual(find({ match: 'regex', value: '^Sem$', column: 'Voornaam' }), { cells: ['A2', 'A4'] });
    assert.deepStrictEqual(find({ match: 'condition', value: '>=100', column: 'C' }), { cells: ['C2', 'C4'] });
    assert.deepStrictEqual(find({ match: 'condition', value: '<>Sem', column: 'A' }), { cells: ['A3', 'A5'] });
    assert.match(find({ match: 'regex', value: '(a+)+' }).error, /pattern/);
    assert.match(find({ match: 'contains', value: '' }).error, /value/);
});

test('a replace plan changes typed values only: the whole cell, a part of it, or by a pattern', () => {
    const whole = ops.replacePlan(CELLS, SHOWN, { match: 'whole', find: 'Sem', replace: 'Harmen', column: 'Voornaam' });
    assert.deepStrictEqual(whole.writes, { A2: 'Harmen', A4: 'Harmen' });
    const part = ops.replacePlan(CELLS, SHOWN, { match: 'substring', find: 'Sem', replace: 'Harmen', caseSensitive: true });
    assert.deepStrictEqual(part.writes, { A2: 'Harmen', A3: 'Harmenra', B5: 'Harmen' });
    const pattern = ops.replacePlan(CELLS, SHOWN, { match: 'regex', find: '^(\\w)\\w*$', replace: '$1.', column: 'A' });
    assert.strictEqual(pattern.writes.A5, 'A.');
    // A formula is never rewritten as text: it is counted and left alone.
    const formulas = ops.replacePlan(CELLS, SHOWN, { match: 'substring', find: 'C2', replace: 'C9' });
    assert.deepStrictEqual(formulas.writes, {});
    assert.strictEqual(formulas.skippedFormulas, 1);
    assert.match(ops.replacePlan(CELLS, SHOWN, { match: 'whole', find: '', replace: 'x' }).error, /find/);
});

test('rows are read page by page, optionally filtered, with the header and how many there are', () => {
    const page = ops.queryRows(CELLS, SHOWN, { columns: ['A', 'Bedrag'], limit: 2 });
    assert.deepStrictEqual(page.header, { A: 'Voornaam', C: 'Bedrag' });
    assert.deepStrictEqual(page.rows, [{ row: 2, cells: { A: 'Sem', C: '120' } }, { row: 3, cells: { A: 'Semra', C: '80' } }]);
    assert.strictEqual(page.total, 4);
    assert.strictEqual(page.nextOffset, 2);
    const filtered = ops.queryRows(CELLS, SHOWN, { where: { column: 'A', match: 'equals', value: 'sem' } });
    assert.deepStrictEqual(filtered.rows.map((r) => r.row), [2, 4]);
    // A formula shows what it computes, and the formula itself.
    assert.deepStrictEqual(filtered.rows[1].cells.C, '200');
    assert.deepStrictEqual(filtered.rows[1].formulas, { C: '=C2+C3' });
    assert.strictEqual(filtered.nextOffset, null);
});

test('formulas are computed over the sheet without writing them', () => {
    const out = ops.evaluateFormulas(CELLS, ['=COUNTIF(A2:A5,"sem")', 'SUM(C2:C3)'], (cells, o) => evaluateSheet(cells, o), {});
    assert.deepStrictEqual(out, [{ formula: '=COUNTIF(A2:A5,"sem")', value: '2' }, { formula: '=SUM(C2:C3)', value: '200' }]);
});

test('the cells that newly show an error after a write', () => {
    const before = evaluateSheet({ A1: '1' });
    const after = evaluateSheet({ A1: '1', B1: '=A1/0', B2: '=A1*2' });
    assert.deepStrictEqual(ops.newErrors(before, after), ['B1 #DIV/0!']);
});
