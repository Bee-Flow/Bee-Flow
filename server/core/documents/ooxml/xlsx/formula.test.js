'use strict';
/**
 * core/documents/ooxml/xlsx/formulaLexer.mts and formulaRewrite.mts: the Excel formula
 * tokenizer and the rewrites built on it (fill down/right, sheet rename, table column
 * rename, references for reports).
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/formula.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { tokenizeFormula, FormulaSyntaxError } = require('./formulaLexer.mts');
const {
    shiftFormula, renameSheetInFormula, renameTableColumnInFormula, quoteSheetName, formulaReferences,
} = require('./formulaRewrite.mts');
const cellRef = require('./cellRef.mts');

const kinds = (f) => tokenizeFormula(f).filter((t) => t.kind !== 'space').map((t) => `${t.kind}:${t.text}`);

test('tokens: references, functions, strings, names and operators', () => {
    assert.deepEqual(kinds('SUM(A1:$B$2)*2'), ['function:SUM', 'open:(', 'ref:A1', 'operator::', 'ref:$B$2', 'close:)', 'operator:*', 'number:2']);
    assert.deepEqual(kinds('IF(A1="x;y",TRUE,#N/A)'), ['function:IF', 'open:(', 'ref:A1', 'operator:=', 'string:"x;y"', 'separator:,', 'bool:TRUE', 'separator:,', 'error:#N/A', 'close:)']);
    assert.deepEqual(kinds("'My ''Q'' Sheet'!A1+Data!B:C+Jan:Mar!$2:$5"), ["ref:'My ''Q'' Sheet'!A1", 'operator:+', 'ref:Data!B:C', 'operator:+', 'ref:Jan:Mar!$2:$5']);
    assert.deepEqual(kinds('[1]Sheet1!A1&Rates&_xlfn.XLOOKUP(1,2)'), ['ref:[1]Sheet1!A1', 'operator:&', 'name:Rates', 'operator:&', 'function:_xlfn.XLOOKUP', 'open:(', 'number:1', 'separator:,', 'number:2', 'close:)']);
    assert.deepEqual(kinds("Table1[[#This Row],[Unit ']price]]*1.5E+3"), ["structured:Table1[[#This Row],[Unit ']price]]", 'operator:*', 'number:1.5E+3']);
    assert.deepEqual(kinds("SUM(1:3)+Sheet1!#REF!+A1#"), ['function:SUM', 'open:(', 'ref:1:3', 'close:)', 'operator:+', 'error:Sheet1!#REF!', 'operator:+', 'ref:A1', 'operator:#']);
    const quoted = tokenizeFormula("'Q1 data'!B2")[0];
    assert.deepEqual(quoted.prefix.sheets, ['Q1 data']);
    assert.equal(quoted.prefix.external, false);
    assert.equal(tokenizeFormula("'[Book.xlsx]Data'!B2")[0].prefix.external, true);
});

test('tokens: a broken formula is refused', () => {
    for (const bad of ['SUM(A1', 'A1)', '"open', "'Sheet!A1", 'Table1[Col', 'A1 | 2']) {
        assert.throws(() => tokenizeFormula(bad), FormulaSyntaxError, bad);
    }
});

test('shift: relative parts move, absolute parts stay, off-sheet becomes #REF!', () => {
    assert.equal(shiftFormula('B2*C2', 1, 0), 'B3*C3');
    assert.equal(shiftFormula('SUM($B$2:B2)+Rates', 2, 0), 'SUM($B$2:B4)+Rates');
    assert.equal(shiftFormula("'Other sheet'!A$1+B:B+3:3", 1, 1), "'Other sheet'!B$1+C:C+4:4");
    assert.equal(shiftFormula('A1-1', -1, 0), '#REF!-1');
    assert.equal(shiftFormula('"B2"&Table1[@Amount]', 5, 5), null);
    assert.equal(shiftFormula('XFD1', 0, 1), '#REF!');
});

test('rename sheet: every prefix naming it, quoted as needed, other workbooks left alone', () => {
    assert.equal(renameSheetInFormula('Data!A1+data!B2', 'Data', 'Sales 2026'), "'Sales 2026'!A1+'Sales 2026'!B2");
    assert.equal(renameSheetInFormula("'Old name'!A1:B2", 'Old name', 'New'), 'New!A1:B2');
    assert.equal(renameSheetInFormula('Jan:Mar!A1', 'Mar', "Q1's end"), "'Jan:Q1''s end'!A1");
    assert.equal(renameSheetInFormula('[1]Data!A1+Data!A1', 'Data', 'X'), '[1]Data!A1+X!A1');
    assert.equal(renameSheetInFormula('"Data!A1"&A1', 'Data', 'X'), null);
    assert.equal(renameSheetInFormula('Data!Total', 'Data', 'A1'), "'A1'!Total");
});

test('quote sheet names the way Excel does', () => {
    assert.equal(quoteSheetName('Sales'), 'Sales');
    assert.equal(quoteSheetName('Sales 2026'), "'Sales 2026'");
    assert.equal(quoteSheetName('2026'), "'2026'");
    assert.equal(quoteSheetName('AB12'), "'AB12'");
    assert.equal(quoteSheetName('R1C1'), "'R1C1'");
    assert.equal(quoteSheetName("Bob's"), "'Bob''s'");
});

test('rename table column in structured references', () => {
    assert.equal(renameTableColumnInFormula('SUM(Sales[Amount])', 'Sales', 'Amount', 'Net'), 'SUM(Sales[Net])');
    assert.equal(renameTableColumnInFormula('Sales[[#This Row],[amount]]*2', 'sales', 'Amount', 'Price [EUR]'), "Sales[[#This Row],[Price '[EUR']]]*2");
    assert.equal(renameTableColumnInFormula('Sales[@Amount]+Other[Amount]', 'Sales', 'Amount', 'Net'), 'Sales[@Net]+Other[Amount]');
    assert.equal(renameTableColumnInFormula('Sales[#Totals]', 'Sales', 'Amount', 'Net'), null);
});

test('references for reports', () => {
    assert.deepEqual(formulaReferences("'Hours'!$D$2:$D$4"), [{ sheet: 'Hours', ref: '$D$2:$D$4' }]);
    assert.deepEqual(formulaReferences('SUM(A1:B2,Data!C3)'), [{ sheet: '', ref: 'A1:B2' }, { sheet: 'Data', ref: 'C3' }]);
});

test('cell references', () => {
    assert.deepEqual(cellRef.parseCell('$B$7'), { row: 7, col: 2, absRow: true, absCol: true });
    assert.equal(cellRef.parseCell('XFE1'), null);
    assert.equal(cellRef.parseCell('A0'), null);
    assert.deepEqual(cellRef.parseRange('C9:A1'), { top: 1, left: 1, bottom: 9, right: 3 });
    assert.equal(cellRef.columnLetters(16384), 'XFD');
    assert.equal(cellRef.columnIndex('AA'), 27);
    assert.equal(cellRef.rangeName({ top: 2, left: 2, bottom: 2, right: 2 }), 'B2');
    assert.deepEqual(cellRef.parseSqref('A1 B2:C3').length, 2);
});
