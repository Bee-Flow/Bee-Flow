'use strict';
/**
 * An Excel workbook end to end (opt-in: OFFICE_TEST_SOFFICE=<a soffice binary>; the pieces in
 * ./realConverter.testkit.js):
 *
 *   1. a workbook with number formats, a frozen header, a merged title, an Excel table and formulas;
 *   2. its grid through GET /api/file-previews (part=grid), as the file panel draws it;
 *   3. an office_edit: a font on the header, the frozen rows moved, a data bar, a picture;
 *   4. the grid of the new version and the refs the edit changed (the panel outlines them);
 *   5. a LibreOffice round trip of both versions: every formula gives the value it should;
 *   6. what the model reads in such a turn: a selection of two ranges, the inspect and the edit.
 *
 * Run: cd server && OFFICE_TEST_SOFFICE=/path/to/soffice node --test core/documents/preview/realConverter.excel.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { logoPng } = require('../../../testUtils/pagePictureFixtures.mts');
const { runOoxmlJobInProcess } = require('../ooxml/worker.mts');
const { resolveFileSelection } = require('../../../usecases/ai/directChat/fileSelection.mts');
const { selectionDeps } = require('../../../usecases/ai/directChat/fileSelection.testkit.js');
const { modelCopyOf } = require('../../../usecases/ai/directChat/toolModelCopy.mts');
const { skip, startConverter, harness, sofficeConvert } = require('./realConverter.testkit');

const ROWS = [
    ['Groepenkast', 1, 1975.3], ['Aardlekschakelaar', 4, 78], ['Kabel (m)', 120, 2.15], ['Stopcontact', 12, 14.5],
    ['Schakelaar', 8, 11.25], ['Lasdoos', 20, 1.6], ['Arbeid (uur)', 16, 62.5], ['Voorrijkosten', 1, 45],
];

/** The workbook: a merged title, a header row, a table with a formula per row, a total and a VAT line. */
async function budgetWorkbook() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data', { views: [{ state: 'frozen', ySplit: 2 }] });
    ws.mergeCells('A1:D1');
    ws.getCell('A1').value = 'Begroting installatie 2027';
    ws.getCell('A1').font = { bold: true, size: 16 };
    ws.addTable({
        name: 'Posten', ref: 'A2', headerRow: true, style: { theme: 'TableStyleMedium2', showRowStripes: true },
        columns: [{ name: 'Post' }, { name: 'Aantal' }, { name: 'Prijs' }, { name: 'Bedrag' }],
        rows: ROWS.map(([post, qty, price], i) => [post, qty, price, { formula: `B${i + 3}*C${i + 3}`, result: qty * price }]),
    });
    const last = ROWS.length + 2;
    const total = ROWS.reduce((n, [, q, p]) => n + q * p, 0);
    ws.getCell(`C${last + 1}`).value = 'Totaal';
    ws.getCell(`D${last + 1}`).value = { formula: `SUM(D3:D${last})`, result: total };
    ws.getCell(`C${last + 2}`).value = 'BTW 21%';
    ws.getCell(`D${last + 2}`).value = { formula: `ROUND(D${last + 1}*0.21,2)`, result: Math.round(total * 21) / 100 };
    for (const c of ['C', 'D']) ws.getColumn(c).numFmt = '"€" #,##0.00';
    ws.getColumn('A').width = 22;
    return Buffer.from(await wb.xlsx.writeBuffer());
}

/** What every formula of the sheet should give. */
function expectedValues() {
    const out = {};
    ROWS.forEach(([, q, p], i) => { out[`D${i + 3}`] = Math.round(q * p * 100) / 100; });
    const last = ROWS.length + 2;
    const total = ROWS.reduce((n, [, q, p]) => n + q * p, 0);
    out[`D${last + 1}`] = Math.round(total * 100) / 100;
    out[`D${last + 2}`] = Math.round(total * 0.21 * 100) / 100;
    return out;
}

/** The formula cells' values as a LibreOffice round trip stores them (recalculated on load). */
async function valuesAfterRoundTrip(bytes) {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await sofficeConvert(bytes, 'xlsx', 'xlsx'));
    const ws = wb.getWorksheet('Data');
    const out = {};
    for (const ref of Object.keys(expectedValues())) {
        const v = ws.getCell(ref).value;
        out[ref] = typeof v === 'object' && v !== null && 'result' in v ? v.result : v;
    }
    return out;
}

const grid = async (h, key, query = '') => (await h.api.call('GET', `/api/file-previews?file=${encodeURIComponent(key)}&part=grid${query}`)).body;
const gridFacts = (g) => ({
    sheet: g.sheet, size: g.size, frozen: g.frozen, merges: g.merges, styles: g.styles.length, rows: g.rows.length,
    header: g.rows.find((r) => r.row === 2)?.cells.map((c) => [c.text, g.styles[c.style ?? -1] ?? null]),
});

test('Excel: grid, an edit with font, freeze, data bar and picture, the new grid, and formulas after a LibreOffice round trip', { skip, timeout: 600_000 }, async (t) => {
    const started = await startConverter(t);
    const h = await harness(t, started.client);
    h.kit.deps.images.resolve = async () => ({ bytes: logoPng(), filename: 'logo.png', mimeType: 'image/png' });
    const name = 'Begroting.xlsx';
    const v1 = await budgetWorkbook();
    const upload = h.kit.upload(name, v1);
    const turn = { ...h.kit.turn([{ role: 'user', attachments: [upload] }]), conversationId: 'conv-excel' };

    const before = await grid(h, upload.storageKey);
    t.diagnostic(`grid v1: ${JSON.stringify(gridFacts(before))}`);
    assert.deepEqual(before.frozen, { rows: 2, columns: 0 });
    assert.deepEqual(before.merges, ['A1:D1']);

    const inspected = await h.kit.inspect(turn, { file: { name }, view: 'cells' });
    assert.equal(inspected.error, undefined, inspected.error);
    const edited = await h.kit.edit(turn, { file: { name }, operations: [
        { op: 'format_range', range: 'Data!A2:D2', fontName: 'Arial', fontSize: 12, bold: true, fill: '#DDEBF7' },
        { op: 'freeze_panes', sheet: 'Data', rows: 3, columns: 1 },
        { op: 'add_conditional_format', range: 'Data!D3:D10', kind: 'dataBar', color: '#5B9BD5' },
        { op: 'insert_picture', sheet: 'Data', anchor: 'F2', image: 'asset:img_logo', width: 160 },
    ] });
    assert.equal(edited.error, undefined, edited.error);
    const v2 = h.kit.bytesOf(edited.file);
    const after = await grid(h, edited.file.officeOf.storageKey);
    t.diagnostic(`grid v2: ${JSON.stringify(gridFacts(after))}`);
    t.diagnostic(`changed refs on the card: ${JSON.stringify(edited.file.officeOf.changed)}`);
    t.diagnostic(`edit answer: ${modelCopyOf(edited, true)}`);
    assert.deepEqual(after.frozen, { rows: 3, columns: 1 });
    const headerStyles = after.rows.find((r) => r.row === 2).cells.map((c) => after.styles[c.style]);
    assert.ok(headerStyles.every((s) => s && s.bold && s.fill === '#DDEBF7'), JSON.stringify(headerStyles));
    assert.ok(edited.file.officeOf.changed.includes('Data!A2:D2'));
    assert.ok(edited.file.officeOf.changed.includes('Data!D3:D10'));

    const expected = expectedValues();
    const roundTrips = { v1: await valuesAfterRoundTrip(v1), v2: await valuesAfterRoundTrip(v2) };
    t.diagnostic(`formulas after a LibreOffice round trip: ${JSON.stringify({ expected, ...roundTrips })}`);
    for (const [version, values] of Object.entries(roundTrips)) {
        for (const [ref, want] of Object.entries(expected)) assert.ok(Math.abs(Number(values[ref]) - want) < 0.005, `${version} ${ref}: ${values[ref]} ≠ ${want}`);
    }

    const files = h.kit.nextTurn(turn).chatFiles;
    const selection = await resolveFileSelection({ name, version: 2, items: ['Data!A2:D2', 'Data!D3:D10'] }, { chatFiles: files, userId: h.kit.userId }, selectionDeps(async () => v2));
    const chars = { selectionBlock: selection.block.length, stub: selection.stored.stub, inspect: modelCopyOf(inspected, true).length, edit: modelCopyOf(edited, true).length };
    t.diagnostic(`model text (Excel): ${JSON.stringify(chars)}`);
    t.diagnostic(`selection block:\n${selection.block}`);
    assert.ok((await runOoxmlJobInProcess({ handler: 'xlsx.grid', buffer: v2, args: { sheet: 'Data', rowsFrom: 1, rowsTo: 3 } })).result.sheet);
});
