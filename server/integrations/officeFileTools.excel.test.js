// @typecheck
/**
 * office_inspect and office_edit on Excel files at the tool level (integrations/officeFileTools.mts):
 * the Excel guidance in the tool definitions and their size for a chat with only a workbook, the
 * compact cells view, a picture from the chat put into a sheet, and the answer the model reads
 * (refs per operation, after lines, warnings as objects with a ref) with the changed refs on the card, and a
 * chart added to a workbook the chat built or the person attached as its next version.
 *
 * Run: cd server && node --test integrations/officeFileTools.excel.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const ExcelJS = require('exceljs');
const { officeKit } = require('../testUtils/officeToolKit');
const F = require('../testUtils/ooxmlFixtures');
const X = require('../testUtils/ooxmlXlsxFixtures');
const { partText } = require('../testUtils/ooxmlPackageDiff');
const { officeToolDefinitions } = require('./officeFileToolDefs.mts');
const { prepareOfficeImage } = require('./officeFileImages.mts');
const { registerBuiltFile } = require('./builtFileGuard.mts');
const { officeFormatLimits } = require('../core/documents/ooxml/limits.mts');

test('a chat with only a workbook reads the Excel operations and recipe, in about 5 KB', (t) => {
    const defs = JSON.stringify(officeToolDefinitions(['Budget.xlsx']));
    t.diagnostic(`office tool definitions for an .xlsx-only chat: ${defs.length} chars`);
    assert.ok(defs.length < 5850, `${defs.length} chars`);
    for (const words of ['add_conditional_format {range, kind: dataBar|colorScale|cellIs', 'insert_rows {sheet, before: row | after: row', 'delete_rows {sheet, from, count?}', 'A row above/below X: insert_rows', 'Also freeze_panes', 'insert_picture {sheet, anchor: \\"E2\\"', 'add_chart {sheet, type: column|bar|line|pie|area|scatter, dataRange', 'is changed here as its next version, a chart in it too (add_chart)', 'never rebuilt', 'a dashboard of several files is a new workbook: create_spreadsheet', 'Never retype data the file holds', 'One number format per column', 'with a selection, skip it']) {
        assert.ok(defs.includes(words), words);
    }
    assert.ok(!defs.includes('format_text') && !defs.includes('set_paragraph_text'));
    const props = officeToolDefinitions(['xlsx'])[0].function.parameters.properties;
    assert.deepEqual(Object.keys(props), ['file', 'view', 'sheet', 'range', 'refs', 'against', 'fields', 'cursor']);
    const fields = /** @type {{ items: { enum: string[] } }} */ (officeToolDefinitions(['xlsx', 'pptx'])[0].function.parameters.properties.fields);
    assert.deepEqual(fields.items.enum, ['text', 'box', 'format', 'notes'], 'PowerPoint\'s fields already hold "format"');
});

test('cells through office_inspect: the summary, then lines of a range', async () => {
    const kit = officeKit();
    const upload = kit.upload('sales.xlsx', await X.exceljsWorkbookXlsx());
    const turn = kit.turn([{ role: 'user', content: 'here', attachments: [upload] }]);
    const summary = /** @type {any} */ (await kit.inspect(turn, { view: 'cells' }));
    assert.ok(summary.text.startsWith('workbook 4 sheets (1 hidden); date system 1900'), summary.text);
    const rows = /** @type {any} */ (await kit.inspect(turn, { view: 'cells', range: 'Sales!A1:D2' }));
    assert.equal(rows.text, 'Sales!A1:D2\nA1:D1 | "Item" | "Region" | "Qty" | "Price"\nA2:D2 | "Pens" | "North" | 3 | 1.5');
});

test('totals cover all 10,000 rows without putting any of the rows into the model context', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Bank');
    sheet.addRow(['Debit', 'Credit']);
    for (let i = 1; i <= 10_000; i++) sheet.addRow([i, i === 10_000 ? -50 : null]);
    sheet.getCell('B2').value = { formula: 'A2+7', result: 8 };
    sheet.getCell('B3').value = { formula: 'A3+7' };
    sheet.getCell('B4').value = { error: '#DIV/0!' };
    sheet.getRow(10_001).hidden = true;
    const kit = officeKit();
    const upload = kit.upload('bank.xlsx', Buffer.from(await workbook.xlsx.writeBuffer()));
    const turn = kit.turn([{ role: 'user', content: 'check totals', attachments: [upload] }]);
    const result = await kit.inspect(turn, { view: 'totals', range: 'Bank!A2:B10001' });
    assert.equal(result.rowsWithData, 10_000);
    assert.equal(result.range, 'Bank!A2:B10001');
    assert.deepEqual(result.columns, [
        { column: 'A', numbers: 10_000, otherValues: 0, errorCells: 0, formulas: 0, formulasWithoutValue: 0, sum: 50_005_000, min: 1, max: 10_000, average: 5000.5 },
        { column: 'B', numbers: 2, otherValues: 0, errorCells: 1, formulas: 2, formulasWithoutValue: 1, sum: -42, min: -50, max: 8, average: -21 },
    ]);
    assert.equal(result.nextCursor, undefined);
});

test('a picture from the chat goes into a sheet; the model reads refs, after lines and warnings with refs; the card carries the changed refs', async () => {
    const kit = officeKit();
    const png = await sharp({ create: { width: 64, height: 32, channels: 3, background: '#0F766E' } }).png().toBuffer();
    kit.deps.images = {
        resolve: async () => ({ bytes: png, filename: 'logo.png', mimeType: 'image/png' }),
        prepare: prepareOfficeImage,
        limits: officeFormatLimits,
    };
    const upload = kit.upload('sales.xlsx', await X.exceljsWorkbookXlsx());
    const turn = kit.turn([{ role: 'user', content: 'here', attachments: [upload] }]);
    const out = /** @type {any} */ (await kit.edit(turn, { operations: [
        { op: 'insert_picture', sheet: 'Sales', anchor: 'F6', image: 'asset:img_logo01' },
        { op: 'set_cells', sheet: 'Sales', cells: { C3: '4' } },
        { op: 'freeze_panes', sheet: 'Sales', rows: 1 },
    ] }));
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.applied.map((/** @type {any} */ a) => [a.i, a.op, a.refs]), [[1, 'insert_picture', ['Sales!F6']], [2, 'set_cells', ['Sales!C3']], [3, 'freeze_panes', ['Sales']]]);
    assert.deepEqual(out.after, ['Sales!F6 picture logo.png 64×32 px', 'Sales!C3 | "4"', 'Sales frozen 1 row, 0 columns']);
    assert.ok(out.warnings.some((/** @type {any} */ w) => w.ref === 'Sales!C3' && w.kind === 'text-number'), JSON.stringify(out.warnings));
    assert.deepEqual(out.file.officeOf.changed, ['Sales', 'Sales!C3', 'Sales!F6'], 'in sheet order, the whole sheet first');
    assert.equal(out.file.officeOf.lastChange, 'insert_picture Sales!F6; set_cells Sales!C3; freeze_panes Sales');
    const v2 = kit.bytesOf(out.file);
    assert.ok(partText(v2, 'xl/drawings/drawing1.xml').includes('descr="logo.png"'));
});

test('a chart in a workbook the chat built is the next version of the same file, with the edits made since kept', async () => {
    const kit = officeKit();
    const turn = kit.turn([{ role: 'user', content: 'make me an hours sheet' }]);
    const key = 'users/u1/documents/1_Hours.xlsx';
    kit.files.set(key, await F.spreadsheetToolXlsx());
    registerBuiltFile({ success: true, file: { kind: 'spreadsheet', name: 'Hours.xlsx', url: `/api/storage/file/${key}`, source: 'create_spreadsheet' } }, 'create_spreadsheet', turn);
    const own = /** @type {any} */ (await kit.edit(turn, { file: { name: 'Hours.xlsx' }, operations: [{ op: 'set_cells', sheet: 'Hours', cells: { B3: 9, A5: 'Dee' } }] }));
    assert.equal(own.error, undefined, own.error);
    assert.equal(own.version, 2);
    const next = kit.nextTurn(turn);
    const out = /** @type {any} */ (await kit.edit(next, { file: { name: 'Hours.xlsx' }, operations: [{ op: 'add_chart', sheet: 'Hours', type: 'column', dataRange: 'A1:B4', title: 'Hours per person' }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.version, 3, 'the next version, not a new file');
    assert.equal(out.file.name, 'Hours.xlsx');
    assert.deepEqual(out.applied.map((/** @type {any} */ a) => [a.op, a.refs]), [['add_chart', ['Hours!F1']]]);
    const v3 = kit.bytesOf(out.file);
    const cells = /** @type {any} */ (await kit.inspect(kit.nextTurn(next), { file: { name: 'Hours.xlsx' }, view: 'cells', range: 'Hours!A3:B5' }));
    assert.equal(cells.text, 'Hours!A3:B5\nA3:B3 | "Bob" | 9\nA4:B4 | "Cas" | 20\nA5 | "Dee"', 'the cells changed since the build are still there');
    const chart = partText(v3, 'xl/charts/chart2.xml');
    assert.ok(chart.includes('<a:t>Hours per person</a:t>') && chart.includes('<c:pt idx="1"><c:v>9</c:v></c:pt>'), 'the chart reads the changed cell');
    assert.ok(partText(v3, 'xl/charts/chart1.xml').includes('Total per person'), 'the chart the build made stays');
});

test('a chart in an uploaded workbook: a bad sheet or range is refused in a sentence and stores nothing', async () => {
    const kit = officeKit();
    const upload = kit.upload('sales.xlsx', await X.exceljsWorkbookXlsx());
    const turn = kit.turn([{ role: 'user', content: 'chart the sales', attachments: [upload] }]);
    const sheet = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'add_chart', sheet: 'Revenue', type: 'bar', dataRange: 'A1:C4' }] }));
    assert.match(sheet.error, /There is no sheet called "Revenue"\. The sheets are: Sales, Calc, Locked, Secret\./);
    assert.equal(sheet.stored, false);
    const range = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'add_chart', sheet: 'Sales', type: 'bar', dataRange: 'A1:B4' }] }));
    assert.match(range.error, /"Sales!A1:B4" holds no numbers to chart/);
    const ok = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'add_chart', sheet: 'Sales', type: 'bar', dataRange: 'Sales!A1:C4' }] }));
    assert.equal(ok.error, undefined, ok.error);
    assert.equal(ok.version, 2);
    assert.ok(partText(kit.bytesOf(ok.file), 'xl/charts/chart1.xml').includes('<c:barDir val="bar"/>'));
});
