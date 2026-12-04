'use strict';
/**
 * core/documents/ooxml/xlsx set_cells: values, formulas, number formats and dates written
 * into an existing workbook with everything else left as it was; the refusals; shared
 * formulas un-shared; table headers renaming their column; recalculation set up.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/setCells.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { editAndCheck, editRefused, reopen, fixtures: fx } = require('./xlsx.testkit');
const worker = require('../worker.mts');

const SHEET1 = 'xl/worksheets/sheet1.xml';
const set = (sheet, cells) => ({ op: 'set_cells', sheet, cells });

test('values, a formula and a number format; untouched cells, merges, names, validations and notes stay', async () => {
    const before = await fx.exceljsXlsx();
    const { after, result } = await editAndCheck(before, [set('Data', { B2: 5, A4: 'New & <ok>', E2: { formula: '=B2*2' }, C3: { value: 1.25, numberFormat: '0.00' }, A2: 'Pens' })], {
        expect: { touched: [SHEET1, 'xl/sharedStrings.xml', 'xl/styles.xml', 'xl/workbook.xml'] },
    });
    assert.equal(result.recalcOnOpen, true);
    const sheet = partText(after, SHEET1);
    assert.ok(sheet.includes('<c r="E2"><f>B2*2</f><v>10</v></c>'), 'a written formula gets its computed result');
    assert.ok(sheet.includes('<c r="A2" t="s"><v>4</v></c>'), 'an existing shared string is reused');
    assert.ok(sheet.includes('<row r="4"><c r="A4" t="s"><v>8</v></c></row><row r="5"'), 'a new row goes between its neighbours');
    const sst = partText(after, 'xl/sharedStrings.xml');
    assert.ok(sst.includes('count="9" uniqueCount="9"') && sst.endsWith('<si><t>New &amp; &lt;ok&gt;</t></si></sst>'));
    assert.ok(partText(after, 'xl/workbook.xml').includes('fullCalcOnLoad="1"'));
    const { exceljs, sheetjs } = await reopen(after);
    const ws = exceljs.getWorksheet('Data');
    assert.equal(ws.getCell('B2').value, 5);
    assert.equal(ws.getCell('A4').value, 'New & <ok>');
    assert.equal(ws.getCell('C3').numFmt, '0.00');
    assert.deepEqual(ws.getCell('D2').value, { formula: 'B2*C2', result: 7.5 }, 'an untouched formula gets its result again after B2 changed');
    assert.equal(ws.getCell('A2').note.texts?.[0]?.text ?? ws.getCell('A2').note, 'Checked');
    assert.deepEqual(ws.model.merges, ['A5:D5']);
    assert.equal(ws.getCell('B2').dataValidation.type, 'whole');
    assert.equal(sheetjs.Sheets.Data.E2.f, 'B2*2');
    assert.equal(sheetjs.Workbook.Names[0].Ref, 'Data!$D$2:$D$3');
    assert.equal(sheetjs.Sheets.Hidden.A1.v, 'secret');
});

test('a cell keeps its format; inline strings stay inline in a workbook without shared strings', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [set('Hours', { C2: 45, A3: 'Bo' })], { expect: { touched: [SHEET1] } });
    assert.ok(partText(before, 'xl/workbook.xml').includes('fullCalcOnLoad="1"'), 'already set to recalculate, so the workbook part stays');
    const sheet = partText(after, SHEET1);
    assert.ok(sheet.includes('<c r="C2" s="4"><v>45</v></c>'));
    assert.ok(sheet.includes('<c r="A3" t="inlineStr"><is><t>Bo</t></is></c>'));
    const { exceljs } = await reopen(after);
    assert.equal(exceljs.getWorksheet('Hours').getCell('C2').numFmt, '"€ "#,##0.00');
});

test('a new cell takes the format of its row, else of its column', async () => {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    ws.getColumn(2).numFmt = '0.000';
    ws.getCell('A1').value = 1;
    ws.getRow(3).font = { bold: true };
    ws.getRow(3).getCell(1).value = 'x';
    const before = Buffer.from(await wb.xlsx.writeBuffer());
    const { after } = await editAndCheck(before, [set('S', { B5: 2, C3: 3 })]);
    const out = new ExcelJS.Workbook();
    await out.xlsx.load(after);
    assert.equal(out.getWorksheet('S').getCell('B5').numFmt, '0.000');
    assert.equal(out.getWorksheet('S').getCell('C3').font.bold, true);
});

test('a values-only workbook: only the sheet (and shared strings) change; dates use the 1904 system', async () => {
    const before = await fx.exceljs1904Xlsx();
    const { after, result } = await editAndCheck(before, [set('Dates', { A3: { date: '2026-02-01' }, B1: 'Note' })], {
        expect: { touched: [SHEET1, 'xl/sharedStrings.xml'] },
    });
    assert.ok(partText(after, SHEET1).includes('<c r="A3" s="1">'), 'the existing date format is reused, styles.xml stays as it was');
    assert.equal(result.recalcOnOpen, false);
    const serial = (Date.UTC(2026, 1, 1) - Date.UTC(1904, 0, 1)) / 86_400_000;
    assert.ok(partText(after, SHEET1).includes(`<v>${serial}</v>`));
    const { exceljs } = await reopen(after);
    assert.equal(exceljs.getWorksheet('Dates').getCell('A3').value.toISOString().slice(0, 10), '2026-02-01');
});

test('refusals change nothing and say why', async () => {
    const plain = await fx.exceljsXlsx();
    const rich = await fx.exceljsWorkbookXlsx();
    const cases = [
        [plain, set('Data', { B5: 1 }), 'inside the merged cells A5:D5'],
        [rich, set('Calc', { E2: 1 }), 'part of the array formula'],
        [rich, set('Locked', { A1: 'x' }), 'is protected'],
        [plain, set('Nope', { A1: 1 }), 'There is no sheet called "Nope"'],
        [plain, set('Data', { Z0: 1 }), 'not a cell address'],
        [plain, set('Data', { A1: { formula: '=SUM(A1' } }), 'cannot be read'],
        [plain, set('Data', { A1: 'Call [person_1] today' }), 'privacy placeholder'],
        [rich, set('Sales', { C1: 7 }), 'a table header must be text'],
        [rich, set('Sales', { B1: 'qty' }), 'already has a column called "Qty"'],
        [plain, { op: 'delete_columns', sheet: 'Data' }, 'not supported yet'],
        [plain, { op: 'delete_rows', sheet: 'Data' }, 'needs "from"'],
        [plain, { op: 'insert_rows', sheet: 'Data' }, 'needs either "before"'],
        [plain, { op: 'frobnicate' }, 'not an operation for Excel files'],
    ];
    for (const [buffer, op, words] of cases) {
        const refused = await editRefused(buffer, [op]);
        assert.ok(refused.message.includes(words), `${JSON.stringify(op)}: ${refused.message}`);
    }
    const second = await editRefused(plain, [set('Data', { A1: 'fine' }), set('Data', { B5: 1 })]);
    assert.equal(second.i, 2, 'all or nothing: the first operation is not applied either');
    assert.ok(second.message.startsWith('Operation 2 (set_cells): '), second.message);
});

test('a locked cell on a protected sheet is changed once acknowledged', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const { after } = await editAndCheck(before, [set('Locked', { A1: 'changed' })], { acknowledge: ['protected_sheet'] });
    const { exceljs } = await reopen(after);
    assert.equal(exceljs.getWorksheet('Locked').getCell('A1').value, 'changed');
});

test('overwriting the first cell of a shared formula gives the others their own formula', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const sheet = 'xl/worksheets/sheet2.xml';
    assert.ok(partText(before, sheet).includes('t="shared"'));
    const { after } = await editAndCheck(before, [{ ...set('Calc', { C2: 100 }), replaceFormula: true }]);
    const text = partText(after, sheet);
    assert.ok(!text.includes('t="shared"'));
    const { sheetjs } = await reopen(after);
    const calc = sheetjs.Sheets.Calc;
    assert.equal(calc.C2.v, 100);
    assert.deepEqual(['C3', 'C4', 'C5'].map((a) => calc[a].f), ['A3*B3', 'A4*B4', 'A5*B5']);
    assert.ok(text.includes('<c r="C4"><f>A4*B4</f><v>42</v></c>'), 'a formula on the changed sheet gets its computed result');
});

test('a table header cell renames its column and every structured reference to it', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const { after, result } = await editAndCheck(before, [set('Sales', { C1: 'Units' })]);
    assert.ok(result.warnings.some((w) => w.includes('"Qty" is now called "Units"')));
    assert.ok(partText(after, 'xl/tables/table1.xml').includes('name="Units"'));
    assert.ok(partText(after, SHEET1).includes('SUM(SalesTable[Units])'));
    const { exceljs } = await reopen(after);
    assert.equal(exceljs.getWorksheet('Sales').getCell('C1').value, 'Units');
});

test('a stale calculation chain is removed when values change', async () => {
    const base = await fx.exceljsXlsx();
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain';
    const withChain = await fx.addRelationshipXml(
        await fx.injectParts(base, {
            set: { 'xl/calcChain.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="D2" i="1"/><c r="D3"/></calcChain>' },
            overrides: { 'xl/calcChain.xml': 'application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml' },
        }),
        'xl/_rels/workbook.xml.rels', `<Relationship Id="rId9" Type="${rel}" Target="calcChain.xml"/>`,
    );
    const { changes } = await editAndCheck(withChain, [{ ...set('Data', { D3: 1 }), replaceFormula: true }]);
    assert.deepEqual(changes.removed, ['xl/calcChain.xml']);
});

test('worker handlers: xlsx.edit and xlsx.inspect run through the job table', async () => {
    const buffer = await fx.exceljsXlsx();
    const edit = await worker.runOoxmlJobInProcess({ handler: 'xlsx.edit', buffer, args: { operations: [set('Data', { B3: 9 })] } });
    assert.equal(edit.result.ok, true);
    assert.ok(Buffer.isBuffer(edit.output));
    const refused = await worker.runOoxmlJobInProcess({ handler: 'xlsx.edit', buffer, args: { operations: [set('Data', { B5: 9 })] } });
    assert.equal(refused.output, null);
    const inspect = await worker.runOoxmlJobInProcess({ handler: 'xlsx.inspect', buffer: edit.output, args: { view: 'cellData', sheet: 'Data', range: 'B3' } });
    assert.equal(inspect.result.rows[0].cells[0].value, 9);
    assert.equal(inspect.output, null);
});
