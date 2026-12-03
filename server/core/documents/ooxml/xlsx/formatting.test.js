'use strict';
/**
 * core/documents/ooxml/xlsx formatting additions: fontName/fontSize on format_range (and refs),
 * autofit_columns, freeze_panes, set_table_style and add_conditional_format, each written as
 * splices in schema order (assertPackageDiff with the order check), read back by exceljs; the
 * result's after lines, changed refs and issues; refusals that carry the signature.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/formatting.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { editAndCheck, editRefused, reopen, fixtures: fx } = require('./xlsx.testkit');

const SHEET1 = 'xl/worksheets/sheet1.xml';

test('fontName and fontSize: the theme font gives way, the other font properties stay; refs format several ranges', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const op = { op: 'format_range', refs: ['Hours!A1:D1', 'Hours!A4'], fontName: 'Arial', fontSize: 13, bold: true };
    const { after, result } = await editAndCheck(before, [op], { expect: { touched: [SHEET1, 'xl/styles.xml'] } });
    const ws = (await reopen(after)).exceljs.getWorksheet('Hours');
    for (const a of ['A1', 'D1', 'A4']) {
        assert.equal(ws.getCell(a).font.name, 'Arial', a);
        assert.equal(ws.getCell(a).font.size, 13, a);
        assert.equal(ws.getCell(a).font.bold, true, a);
    }
    assert.notEqual(ws.getCell('A2').font?.name, 'Arial', 'outside the refs nothing changed');
    assert.deepEqual(result.changed, ['Hours!A1:D1', 'Hours!A4']);
    assert.deepEqual(result.applied[0].refs, ['Hours!A1:D1', 'Hours!A4']);
    assert.ok(result.after[0].startsWith('Hours!A1:D1 → bold font="Arial" 13pt'), result.after[0]);
    const styles = partText(after, 'xl/styles.xml');
    assert.ok(!styles.slice(styles.lastIndexOf('<font>')).split('</font>')[0].includes('scheme'), 'the new font has no theme scheme');
});

test('format_range takes "Data!B2:D9" without sheet; a bad size is refused with the signature', async () => {
    const before = await fx.spreadsheetToolXlsx();
    await editAndCheck(before, [{ op: 'format_range', range: 'Hours!B2:B4', italic: true }]);
    const refused = await editRefused(before, [{ op: 'format_range', range: 'Hours!A1', fontSize: 0 }]);
    assert.equal(refused.i, 1);
    assert.ok(refused.message.startsWith('Operation 1 (format_range): A font size must be'), refused.message);
    assert.ok(refused.message.includes('Signature: format_range {'), refused.message);
    assert.ok(refused.message.includes('Example: {"op":"format_range"'), refused.message);
});

test('freeze_panes: a new pane in the first sheetView, replaced on a second call, removed with 0', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const calc = 'xl/worksheets/sheet2.xml';
    const { after } = await editAndCheck(before, [{ op: 'freeze_panes', sheet: 'Calc', rows: 1, columns: 2 }], { expect: { touched: [calc] } });
    const text = partText(after, calc);
    assert.ok(text.includes('<pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="C2" sqref="C2"/>'), text.slice(0, 600));
    const views = (await reopen(after)).exceljs.getWorksheet('Calc').views[0];
    assert.equal(views.state, 'frozen');
    assert.equal(views.ySplit, 1);
    assert.equal(views.xSplit, 2);
    const again = await editAndCheck(after, [{ op: 'freeze_panes', sheet: 'Calc', rows: 3 }]);
    const second = partText(again.after, calc);
    assert.equal(second.split('<pane ').length, 2, 'one pane');
    assert.ok(second.includes('<pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/>'));
    const off = await editAndCheck(again.after, [{ op: 'freeze_panes', sheet: 'Calc', rows: 0 }]);
    assert.ok(!partText(off.after, calc).includes('<pane'));
    const sales = await editAndCheck(before, [{ op: 'freeze_panes', sheet: 'Sales', rows: 2 }]);
    assert.equal(partText(sales.after, 'xl/worksheets/sheet1.xml').split('<pane ').length, 2, 'an existing frozen pane is replaced');
});

test('freeze_panes on a sheet without sheetViews writes them in schema order', async () => {
    const before = await fx.officeLikeXlsx();
    const { after } = await editAndCheck(before, [{ op: 'freeze_panes', sheet: 'Prefixed', rows: 1 }]);
    const text = partText(after, 'xl/worksheets/sheet2.xml');
    assert.ok(text.includes('x:pane ySplit="1"'), text.slice(0, 500));
});

test('set_table_style: the style and banding change in tableStyleInfo; unknown styles and tables are refused', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const { after, result } = await editAndCheck(before, [{ op: 'set_table_style', table: 'salestable', style: 'tablestylelight9', bandedRows: false, firstColumn: true }]);
    const table = partText(after, 'xl/tables/table1.xml');
    assert.ok(table.includes('name="TableStyleLight9"'), table);
    assert.ok(table.includes('showRowStripes="0"') && table.includes('showFirstColumn="1"'), table);
    assert.deepEqual(result.changed, ['Sales!A1:D4']);
    const bySheet = await editAndCheck(before, [{ op: 'set_table_style', sheet: 'Sales', style: 'TableStyleDark3' }]);
    assert.ok(partText(bySheet.after, 'xl/tables/table1.xml').includes('name="TableStyleDark3"'));
    assert.ok((await editRefused(before, [{ op: 'set_table_style', table: 'SalesTable', style: 'TableStyleMedium99' }])).message.includes('not a table style'));
    assert.ok((await editRefused(before, [{ op: 'set_table_style', table: 'Nope', style: 'TableStyleMedium2' }])).message.includes('The tables are: SalesTable'));
    assert.ok((await editRefused(before, [{ op: 'set_table_style', sheet: 'Calc', style: 'TableStyleMedium2' }])).message.includes('has no table'));
});

test('add_conditional_format: data bar, colour scale and cellIs (with a dxf) after the existing rules, next priority', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const calc = 'xl/worksheets/sheet2.xml';
    const ops = [
        { op: 'add_conditional_format', range: 'Calc!B2:B5', kind: 'dataBar', color: '#5B9BD5' },
        { op: 'add_conditional_format', sheet: 'Calc', range: 'C:C', kind: 'colorScale', colors: ['#FFFFFF', '#63BE7B'] },
        { op: 'add_conditional_format', sheet: 'Calc', range: 'A2:A5', kind: 'cellIs', operator: 'between', value: 3, value2: '=B2', fill: '#FFEB9C', bold: true },
    ];
    const { after, result } = await editAndCheck(before, ops, { expect: { touched: [calc, 'xl/styles.xml'] } });
    const text = partText(after, calc);
    assert.ok(text.includes('<conditionalFormatting sqref="B2:B5"><cfRule type="dataBar" priority="2"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF5B9BD5"/></dataBar></cfRule></conditionalFormatting>'), text);
    assert.ok(text.includes('<conditionalFormatting sqref="C1:C7"><cfRule type="colorScale" priority="3">'), 'a whole column is limited to the used rows');
    assert.ok(text.includes('operator="between"><formula>3</formula><formula>B2</formula></cfRule>'));
    assert.ok(text.indexOf('sqref="A2:A5"><cfRule type="cellIs" dxfId="0" priority="1"') < text.indexOf('sqref="B2:B5"'), 'the existing rule stays first');
    const styles = partText(after, 'xl/styles.xml');
    assert.ok(styles.includes('<dxf><font><b/></font><fill><patternFill><bgColor rgb="FFFFEB9C"/></patternFill></fill></dxf></dxfs>'), styles.slice(styles.indexOf('<dxfs')));
    const ws = (await reopen(after)).exceljs.getWorksheet('Calc');
    assert.equal(ws.conditionalFormattings.length, 4);
    assert.deepEqual(result.after.slice(0, 3), ['Calc!B2:B5 conditional dataBar', 'Calc!C1:C7 conditional colorScale', 'Calc!A2:A5 conditional between 3 and B2']);
    const plain = await editAndCheck(await fx.spreadsheetToolXlsx(), [{ op: 'add_conditional_format', range: 'Hours!C2:C4', kind: 'cellIs', operator: 'lessThan', value: 'none' }]);
    assert.ok(partText(plain.after, SHEET1).includes('<formula>"none"</formula>'), 'text is quoted');
    assert.ok(partText(plain.after, 'xl/styles.xml').includes('<color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/>'), 'the default look');
    const refused = await editRefused(before, [{ op: 'add_conditional_format', range: 'Calc!A1', kind: 'iconSet' }]);
    assert.ok(refused.message.includes('"kind" must be one of: dataBar, colorScale, cellIs.') && refused.message.includes('Signature: add_conditional_format'), refused.message);
});

test('autofit_columns: widths from the displayed values (number formats, bold, size); wrapped and merged cells left out', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const ops = [
        { op: 'set_cells', sheet: 'Sales', cells: { B3: 'A much longer region name' } },
        { op: 'autofit_columns', sheet: 'Sales', columns: 'A:B' },
    ];
    const { after, result } = await editAndCheck(before, ops);
    const ws = (await reopen(after)).exceljs.getWorksheet('Sales');
    const a = ws.getColumn(1).width;
    const b = ws.getColumn(2).width;
    assert.ok(a > 8 && a < 16, `A fits "Ink & paper": ${a}`);
    assert.ok(b > 20 && b < 30, `B fits the long name: ${b}`);
    assert.equal(ws.getColumn(3).width, (await reopen(before)).exceljs.getWorksheet('Sales').getColumn(3).width, 'C is outside the asked columns');
    assert.ok(result.after.some((l) => l.startsWith('Sales!A:B widths A=')), result.after.join('\n'));
    const all = await editAndCheck(before, [{ op: 'autofit_columns', sheet: 'Calc' }]);
    const calc = (await reopen(all.after)).exceljs.getWorksheet('Calc');
    assert.ok(calc.getColumn(6).width >= 10, `the date column fits "2026-01-31": ${calc.getColumn(6).width}`);
    assert.ok(calc.getColumn(7).width === undefined || calc.getColumn(7).width < 9, 'a merged header does not widen its column');
    assert.ok((await editRefused(before, [{ op: 'autofit_columns', sheet: 'Sales', columns: '1:2' }])).message.includes('not a column'));
});

test('an unknown operation close to a real one is answered with that operation; the result shape matches the other formats', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const refused = await editRefused(before, [{ op: 'set_cells', sheet: 'Hours', cells: { A9: 'x' } }, { op: 'insert_image', sheet: 'Hours' }]);
    assert.equal(refused.i, 2);
    assert.ok(refused.message.startsWith('Operation 2: "insert_image" is not an operation for Excel files; use insert_picture: insert_picture {sheet, anchor'), refused.message);
    const { result } = await editAndCheck(before, [{ op: 'set_cells', sheet: 'Hours', cells: { A5: 'Dee', B5: '7', C5: 30 } }]);
    assert.deepEqual(Object.keys(result).sort(), ['after', 'applied', 'changed', 'issues', 'notChanged', 'ok', 'recalcOnOpen', 'warnings']);
    assert.deepEqual(result.applied, [{ i: 1, op: 'set_cells', summary: 'Set 3 cells on "Hours": A5, B5, C5.', refs: ['Hours!A5:C5'] }]);
    assert.deepEqual(result.after, ['Hours!A5:C5 | "Dee" | "7" | 30']);
    assert.deepEqual(result.issues, [{ ref: 'Hours!B5', kind: 'text-number', detail: 'B5 holds "7" as text, so it does not count in sums; write it as a number.' }]);
});

test('column widths come back as facts: a value cut off by set_column_width, one autofit cannot fit, a column autofit left alone', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const narrow = await editAndCheck(before, [
        { op: 'set_cells', sheet: 'Sales', cells: { B3: 'Tandartspraktijk Mondzorg Noord' } },
        { op: 'set_column_width', sheet: 'Sales', columns: 'B', width: 12 },
    ]);
    assert.deepEqual(narrow.result.issues, [{ ref: 'Sales!B3', kind: 'cut', detail: narrow.result.issues[0]?.detail }]);
    assert.match(narrow.result.issues[0].detail, /^column B is 12 wide; "Tandartspraktijk Mondzorg Noord" \(B3\) needs about \d+(\.\d)?, so it is cut off\.$/);
    const wide = await editAndCheck(before, [{ op: 'set_column_width', sheet: 'Sales', columns: 'A:B', width: 40 }]);
    assert.deepEqual(wide.result.issues, []);
    assert.match(wide.result.applied[0].summary, /to 40; every value fits\.$/);

    const long = 'x'.repeat(120);
    const capped = await editAndCheck(before, [
        { op: 'set_cells', sheet: 'Sales', cells: { B3: long } },
        { op: 'format_range', sheet: 'Sales', range: 'C1:C9', wrap: true },
        { op: 'autofit_columns', sheet: 'Sales', columns: 'B:C' },
    ]);
    assert.equal(capped.result.issues.length, 1, JSON.stringify(capped.result.issues));
    assert.match(capped.result.issues[0].detail, /^column B is 80 wide; "x{39}…" \(B3\) needs about \d+(\.\d)?, so it is cut off\.$/);
    assert.match(capped.result.applied.at(-1).summary, /; 1 still too narrow\.$/);
    assert.ok(capped.result.warnings.includes('autofit left column C of "Sales" as it was: its cells wrap.'), JSON.stringify(capped.result.warnings));
});
