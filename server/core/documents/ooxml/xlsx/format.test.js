'use strict';
/**
 * core/documents/ooxml/xlsx format_range, set_column_width and set_row_height: formats
 * derived from each cell's own, appended to styles.xml without touching an existing entry,
 * reused when equal; columns split around a new width; rows sized.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/format.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { editAndCheck, editRefused, reopen, fixtures: fx } = require('./xlsx.testkit');

const SHEET1 = 'xl/worksheets/sheet1.xml';

/** Every existing cellXfs, font, fill and border entry of `before` is still in `after`, at the same place. */
function assertAppendOnly(before, after) {
    for (const container of ['<fonts', '<fills', '<borders', '<cellXfs', '<numFmts']) {
        const a = partText(before, 'xl/styles.xml');
        const b = partText(after, 'xl/styles.xml');
        const start = a.indexOf(container);
        if (start < 0) continue;
        const open = a.indexOf('>', start) + 1;
        const close = a.indexOf(`</${container.slice(1)}>`, open);
        assert.ok(b.includes(a.slice(open, close)), `${container}: existing entries unchanged and in order`);
    }
}

test('format a range: only the asked properties change, the rest of each cell format stays', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const op = { op: 'format_range', sheet: 'Hours', range: 'C2:D3', bold: true, fill: '#FFFF00', horizontal: 'center', wrap: true, border: { style: 'thin', sides: 'outline', color: 'red' } };
    const { after } = await editAndCheck(before, [op], { expect: { touched: [SHEET1, 'xl/styles.xml'] } });
    assertAppendOnly(before, after);
    const { exceljs } = await reopen(after);
    const ws = exceljs.getWorksheet('Hours');
    for (const a of ['C2', 'C3', 'D2', 'D3']) {
        const cell = ws.getCell(a);
        assert.equal(cell.font.bold, true, a);
        assert.equal(cell.fill.fgColor.argb, 'FFFFFF00', a);
        assert.equal(cell.alignment.horizontal, 'center', a);
        assert.equal(cell.alignment.wrapText, true, a);
        assert.equal(cell.numFmt, '"€ "#,##0.00', `${a} keeps its number format`);
    }
    assert.equal(ws.getCell('C2').border.top.style, 'thin');
    assert.equal(ws.getCell('C2').border.left.style, 'thin');
    assert.equal(ws.getCell('C2').border.right, undefined, 'outline: no inner border');
    assert.equal(ws.getCell('D3').border.bottom.color.argb, 'FFFF0000');
    assert.equal(ws.getCell('B2').font?.bold, undefined, 'outside the range nothing changed');
    assert.equal(ws.getCell('C2').value, 40);
});

test('an equal format is reused, not added again; empty positions get a formatted empty cell', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [{ op: 'format_range', sheet: 'Hours', range: 'A2:B2', bold: true }]);
    const styles = partText(after, 'xl/styles.xml');
    assert.equal(styles, partText(before, 'xl/styles.xml'), 'bold on the default format is format 1, which exists');
    assert.ok(partText(after, SHEET1).includes('<c r="A2" t="inlineStr" s="1">'));
    const empty = await editAndCheck(before, [{ op: 'format_range', sheet: 'Hours', range: 'F7', numberFormat: '0.0%' }]);
    assert.ok(partText(empty.after, SHEET1).includes('<row r="7"><c r="F7" s="5"/></row>'));
    assert.ok(partText(empty.after, 'xl/styles.xml').includes('<numFmt numFmtId="165" formatCode="0.0%"/>'));
});

test('format refusals', async () => {
    const before = await fx.spreadsheetToolXlsx();
    for (const [op, words] of [
        [{ op: 'format_range', sheet: 'Hours', range: 'A1' }, 'at least one of'],
        [{ op: 'format_range', sheet: 'Hours', range: 'A1', fontColor: 'sparkly' }, 'not a colour'],
        [{ op: 'format_range', sheet: 'Hours', range: 'A1', horizontal: 'middle' }, 'Horizontal alignment'],
        [{ op: 'format_range', sheet: 'Hours', range: 'nope', bold: true }, 'needs "range"'],
        [{ op: 'format_range', sheet: 'Hours', range: 'A1', border: { style: 'zigzag' } }, 'border style'],
    ]) {
        const refused = await editRefused(before, [op]);
        assert.ok(refused.message.includes(words), refused.message);
    }
    const locked = await editRefused(await fx.exceljsWorkbookXlsx(), [{ op: 'format_range', sheet: 'Locked', range: 'A1', bold: true }]);
    assert.ok(locked.message.includes('protected'));
});

test('column width: an existing <col> range is split, the others stay; a missing <cols> is created in place', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [{ op: 'set_column_width', sheet: 'Hours', columns: 'B:C', width: 21.5 }, { op: 'set_column_width', sheet: 'Hours', columns: 'F', width: 30 }]);
    const sheet = partText(after, SHEET1);
    assert.ok(sheet.includes('<cols><col min="1" max="1" width="9" customWidth="1"/><col min="2" max="2" width="21.5" customWidth="1"/><col min="3" max="3" width="21.5" customWidth="1"/><col min="4" max="4" width="14" customWidth="1"/><col min="6" max="6" width="30" customWidth="1"/></cols>'));
    const plain = await fx.exceljsXlsx();
    const { after: second } = await editAndCheck(plain, [{ op: 'set_column_width', sheet: 'Data', columns: 'A', width: 40 }]);
    const text = partText(second, SHEET1);
    assert.ok(text.indexOf('<cols>') > text.indexOf('<sheetFormatPr') && text.indexOf('<cols>') < text.indexOf('<sheetData>'), 'cols sits between sheetFormatPr and sheetData');
    const { exceljs } = await reopen(second);
    assert.equal(exceljs.getWorksheet('Data').getColumn(1).width, 40);
});

test('row height: existing rows get ht, missing rows are added empty and in order', async () => {
    const before = await fx.exceljsXlsx();
    const { after } = await editAndCheck(before, [{ op: 'set_row_height', sheet: 'Data', rows: '3:4', height: 30 }]);
    const sheet = partText(after, SHEET1);
    assert.ok(sheet.includes('<row r="3" spans="1:4" x14ac:dyDescent="0.25" ht="30" customHeight="1">'));
    assert.ok(sheet.includes('<row r="4" ht="30" customHeight="1"/><row r="5"'));
    const { exceljs } = await reopen(after);
    assert.equal(exceljs.getWorksheet('Data').getRow(4).height, 30);
    const refused = await editRefused(before, [{ op: 'set_row_height', sheet: 'Data', rows: '2', height: 900 }]);
    assert.ok(refused.message.includes('at most 409'));
});
