// @typecheck
/**
 * office_inspect and office_edit on Excel files at the tool level (integrations/officeFileTools.mts):
 * the Excel guidance in the tool definitions and their size for a chat with only a workbook, the
 * compact cells view, a picture from the chat put into a sheet, and the answer the model reads
 * (refs per operation, after lines, warnings as objects with a ref) with the changed refs on the card.
 *
 * Run: cd server && node --test integrations/officeFileTools.excel.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { officeKit } = require('../testUtils/officeToolKit');
const X = require('../testUtils/ooxmlXlsxFixtures');
const { partText } = require('../testUtils/ooxmlPackageDiff');
const { officeToolDefinitions } = require('./officeFileToolDefs.mts');
const { prepareOfficeImage } = require('./officeFileImages.mts');
const { officeFormatLimits } = require('../core/documents/ooxml/limits.mts');

test('a chat with only a workbook reads the Excel operations and recipe, in about 5 KB', (t) => {
    const defs = JSON.stringify(officeToolDefinitions(['Budget.xlsx']));
    t.diagnostic(`office tool definitions for an .xlsx-only chat: ${defs.length} chars`);
    assert.ok(defs.length < 5600, `${defs.length} chars`);
    for (const words of ['add_conditional_format {range, kind: dataBar|colorScale|cellIs', 'insert_rows {sheet, before: row | after: row', 'delete_rows {sheet, from, count?}', 'A row above/below X: insert_rows', 'Also freeze_panes', 'insert_picture {sheet, anchor: \\"E2\\"', 'Never retype data the file holds', 'One number format per column', 'with a selection, skip it']) {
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
