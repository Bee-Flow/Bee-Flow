// @typecheck
'use strict';

/**
 * Importing a workbook as a spreadsheet document (core/documents/sheetImport.js):
 * every worksheet a tab, formulas kept as text, clipping reported, all-or-nothing.
 * Real xlsx bytes (office/xlsxWorkbook.js), stubbed stores.
 *
 * Run: cd server && node --test core/documents/sheetImport.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { makeSheetImport, formatOf, functionsIn } = require('./sheetImport');
const { buildXlsxWorkbook } = require('./office/xlsxWorkbook');

function fakes({ failWriteOn = null, failUpdate = false } = {}) {
    const s = { tables: new Map(), dropped: [], docs: [], updates: [] };
    let n = 0;
    return {
        s,
        cells: {
            async createSheetTable({ name }) { n += 1; s.tables.set(`t${n}`, { name, cells: {} }); return { id: `t${n}` }; },
            async writeCells(owner, id, c) {
                assert.ok(Object.keys(c).length <= 500);
                if (failWriteOn === id) throw new Error('boom');
                Object.assign(s.tables.get(id).cells, c);
                return { cells: c };
            },
            async dropSheetTable(owner, id) { s.dropped.push(id); },
        },
        documents: {
            async createDocument(input) { const d = { id: 'doc1', versionId: 'v1', settings: {}, ...input }; s.docs.push(d); return d; },
            async updateDocument(id, ctx, upd) { if (failUpdate) throw new Error('nope'); s.updates.push([id, ctx, upd]); return { id }; },
        },
        readerLocale: async () => 'nl',
    };
}

test('formats come from the name, else the mime', () => {
    assert.strictEqual(formatOf('a.XLSX'), 'xlsx');
    assert.strictEqual(formatOf('a.ods'), 'ods');
    assert.strictEqual(formatOf('data', 'text/csv; charset=utf-8'), 'csv');
    assert.strictEqual(formatOf('a.pdf', 'application/pdf'), null);
});

test('functionsIn ignores text in quotes', () => {
    assert.deepStrictEqual(functionsIn('=SUM(A1:A2)+XLOOKUP(B1,"MAX(",C1)'), ['SUM', 'XLOOKUP']);
});

test('an xlsx becomes a document with a tab per sheet, formulas kept, odd functions listed', async () => {
    const f = fakes();
    const buffer = await buildXlsxWorkbook([
        { name: 'Budget', matrix: [['Item', 'Cost'], ['Rent', 1200], ['Food', 300.5], ['Total', { formula: '=SUM(B2:B3)' }]] },
        { name: 'Notes', matrix: [['x'], [{ formula: '=XLOOKUP(A1,A1:A2,A1:A2)' }]] },
    ], { formulas: true });
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer, fileName: 'Budget 2026.xlsx' });
    assert.strictEqual(out.name, 'Budget 2026');
    assert.strictEqual(out.documentId, 'doc1');
    assert.deepStrictEqual(out.tabs, [{ name: 'Budget', rows: 4, cols: 2 }, { name: 'Notes', rows: 2, cols: 1 }]);
    assert.deepStrictEqual(out.unsupportedFunctions, ['XLOOKUP']);
    assert.deepStrictEqual(out.truncated, []);
    assert.deepStrictEqual(f.s.tables.get('t1').cells, { A1: 'Item', B1: 'Cost', A2: 'Rent', B2: '1200', A3: 'Food', B3: '300.5', A4: 'Total', B4: '=SUM(B2:B3)' });
    assert.strictEqual(f.s.docs[0].sheetTableId, 't1');
    assert.strictEqual(f.s.docs[0].docType, 'spreadsheet');
    const tabs = f.s.updates[0][2].settings.sheet.tabs;
    assert.deepStrictEqual(tabs.map((t) => [t.name, t.datatableId]), [['Budget', 't1'], ['Notes', 't2']]);
});

test('a csv is one tab; rows and columns past the sheet are cut and reported', async () => {
    const f = fakes();
    const rows = [];
    for (let r = 0; r < 2005; r += 1) rows.push(Array.from({ length: 28 }, (_, c) => (r === 0 ? `h${c}` : (c === 0 ? String(r) : ''))).join(','));
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer: Buffer.from(rows.join('\n')), fileName: 'big.csv', mimeType: 'text/csv' });
    assert.deepStrictEqual(out.tabs, [{ name: 'Sheet1', rows: 2000, cols: 26 }]);
    assert.deepStrictEqual(out.truncated, [{ tab: 'Sheet1', droppedRows: 5, droppedCols: 2 }]);
    // What was cut is kept with the document, per table, so every later read of the tab can say so.
    assert.deepStrictEqual(f.s.updates[0][2].settings.sheet.importCut, { t1: { droppedRows: 5, droppedCols: 2 } });
});

test('one default tab that fits needs no settings save', async () => {
    const f = fakes();
    await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer: Buffer.from('a,b\n1,2'), fileName: 'small.csv', mimeType: 'text/csv' });
    assert.strictEqual(f.s.updates.length, 0);
});

test('more than 20 sheets: the rest is skipped and named', async () => {
    const f = fakes();
    const sheets = Array.from({ length: 22 }, (_, i) => ({ name: `S${i + 1}`, matrix: [['a']] }));
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer: await buildXlsxWorkbook(sheets), fileName: 'many.xlsx' });
    assert.strictEqual(out.tabs.length, 20);
    assert.deepStrictEqual(out.skippedSheets, ['S21', 'S22']);
});

test('a failure drops every table made', async () => {
    const f = fakes({ failWriteOn: 't2' });
    const buffer = await buildXlsxWorkbook([{ name: 'A', matrix: [['1']] }, { name: 'B', matrix: [['2']] }]);
    await assert.rejects(makeSheetImport(f).importWorkbook({ userId: 'u1', buffer, fileName: 'x.xlsx' }), /boom/);
    assert.deepStrictEqual(f.s.dropped, ['t1', 't2']);
    assert.strictEqual(f.s.docs.length, 0);
});

test('when the tabs cannot be saved the document keeps its first tab and the rest is given back', async () => {
    const f = fakes({ failUpdate: true });
    const buffer = await buildXlsxWorkbook([{ name: 'A', matrix: [['1']] }, { name: 'B', matrix: [['2']] }]);
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer, fileName: 'x.xlsx' });
    assert.deepStrictEqual(out.tabs.map((t) => t.name), ['A']);
    assert.deepStrictEqual(out.skippedSheets, ['B']);
    assert.deepStrictEqual(f.s.dropped, ['t2']);
});

test('a file that is not a workbook is refused before anything is made', async () => {
    const f = fakes();
    await assert.rejects(makeSheetImport(f).importWorkbook({ userId: 'u1', buffer: Buffer.from('hello'), fileName: 'x.xlsx' }), /not a valid \.xlsx|could not be read/);
    await assert.rejects(makeSheetImport(f).importWorkbook({ userId: 'u1', buffer: Buffer.from('x'), fileName: 'x.pdf' }), /Only \.xlsx/);
    assert.strictEqual(f.s.tables.size, 0);
});

/**
 * A workbook written by the spreadsheet library itself, cell formats (`z`) included; `chartSheet`
 * adds a chart sheet (a tab that holds only a chart) after the worksheets.
 * @param {{ name: string, rows: any[][], formats?: Record<string, string> }[]} sheets
 * @param {{ chartSheet?: string }} [opts]
 */
async function workbookWithFormats(sheets, opts = {}) {
    const XLSX = require('@e965/xlsx');
    const wb = XLSX.utils.book_new();
    for (const sh of sheets) {
        const ws = XLSX.utils.aoa_to_sheet(sh.rows);
        for (const [ref, z] of Object.entries(sh.formats || {})) ws[ref].z = z;
        XLSX.utils.book_append_sheet(wb, ws, sh.name);
    }
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    if (!opts.chartSheet) return buffer;
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(buffer);
    const edit = async (/** @type {string} */ part, /** @type {string} */ close, /** @type {string} */ add) => zip.file(part, (await zip.file(part).async('string')).replace(close, add + close));
    await edit('xl/workbook.xml', '</sheets>', `<sheet name="${opts.chartSheet}" sheetId="99" r:id="rId99"/>`);
    await edit('xl/_rels/workbook.xml.rels', '</Relationships>', '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/>');
    await edit('[Content_Types].xml', '</Types>', '<Override PartName="/xl/chartsheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml"/>');
    zip.file('xl/chartsheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"/></sheetViews></chartsheet>');
    return zip.generateAsync({ type: 'nodebuffer' });
}

test('number formats go along: a margin as a percentage, euros with red negatives, dates', async () => {
    const f = fakes();
    const buffer = await workbookWithFormats([{
        name: 'Margins',
        rows: [['Item', 'Revenue', 'Margin', 'Since', 'Code'], ['A', 1450, 0.1655172414, 45000, 7], ['B', -12.5, 0.2, 45001, 8]],
        formats: { B2: '"€"\\ #,##0.00;[Red]"€"\\ \\-#,##0.00', B3: '"€"\\ #,##0.00;[Red]"€"\\ \\-#,##0.00', C2: '0.00%', C3: '0.00%', D2: 'dd-mm-yyyy', D3: 'dd-mm-yyyy', E2: '0.0E+00' },
    }]);
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer, fileName: 'margins.xlsx' });
    assert.deepStrictEqual(out.emptySheets, []);
    // The values stay what they are; only how they show is stored.
    const cells = f.s.tables.get('t1').cells;
    assert.strictEqual(cells.C2, '0.1655172414');
    assert.strictEqual(cells.D2, '2023-03-15');
    const sheet = f.s.updates[0][2].settings.sheet;
    const tabId = sheet.tabs[0].id;
    assert.deepStrictEqual(sheet.formats[tabId], [
        { range: 'B2:B3', format: { type: 'currency', currency: 'EUR', decimals: 2, negativeRed: true } },
        { range: 'C2:C3', format: { type: 'percent', decimals: 2 } },
        { range: 'D2:D3', format: { type: 'date' } },
    ]);
    // The sheet reads numbers in its creator's language.
    assert.strictEqual(f.s.docs[0].sheetLocale, 'nl');
});

test('a workbook without number formats stores none', async () => {
    const f = fakes();
    const buffer = await workbookWithFormats([{ name: 'Sheet1', rows: [['a', 1]] }]);
    await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer, fileName: 'plain.xlsx' });
    assert.strictEqual(f.s.updates.length, 0);
});

test('a chart sheet and a worksheet without cells become no empty tab, and are named', async () => {
    const f = fakes();
    const buffer = await workbookWithFormats([
        { name: 'Data', rows: [['Month', 'Sales'], ['Jan', 10]] },
        { name: 'Blank', rows: [] },
    ], { chartSheet: 'Chart1' });
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer, fileName: 'charts.xlsx' });
    assert.deepStrictEqual(out.tabs.map((t) => t.name), ['Data']);
    assert.deepStrictEqual(out.emptySheets, ['Blank', 'Chart1']);
    assert.strictEqual(f.s.tables.size, 1);
});

test('a workbook with only empty sheets still opens, with its first tab', async () => {
    const f = fakes();
    const buffer = await workbookWithFormats([{ name: 'Empty', rows: [] }], { chartSheet: 'Chart1' });
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer, fileName: 'empty.xlsx' });
    assert.deepStrictEqual(out.tabs.map((t) => t.name), ['Empty']);
    assert.deepStrictEqual(out.emptySheets, ['Chart1']);
});

/**
 * A real chart sheet as Excel writes one: the chartsheet part links a drawing, the drawing a chart part.
 * @param {string} plot  the c:plotArea body (chart group with its series)
 * @param {string} [title]
 */
async function workbookWithChartSheet(plot, title = '') {
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(await workbookWithFormats([{ name: 'Data', rows: [['Month', 'Sales', 'Costs'], ['Jan', 10, 4], ['Feb', 12, 5], ['Mar', 9, 6]] }], { chartSheet: 'Chart1' }));
    const rel = (id, type, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
    const rels = (...items) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`;
    zip.file('xl/chartsheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"/></sheetViews><drawing r:id="rId1"/></chartsheet>');
    zip.file('xl/chartsheets/_rels/sheet1.xml.rels', rels(rel('rId1', 'drawing', '../drawings/drawing1.xml')));
    zip.file('xl/drawings/drawing1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="8666585" cy="6293304"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:absoluteAnchor></xdr:wsDr>');
    zip.file('xl/drawings/_rels/drawing1.xml.rels', rels(rel('rId1', 'chart', '../charts/chart1.xml')));
    const heading = title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : '';
    zip.file('xl/charts/chart1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>${heading}<c:plotArea><c:layout/>${plot}</c:plotArea></c:chart></c:chartSpace>`);
    const types = await zip.file('[Content_Types].xml').async('string');
    zip.file('[Content_Types].xml', types.replace('</Types>', '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>'));
    return zip.generateAsync({ type: 'nodebuffer' });
}

/** One series of a chart group: values (and labels) by reference. */
const ser = (i, val, cat) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${cat ? `<c:cat><c:strRef><c:f>${cat}</c:f></c:strRef></c:cat>` : ''}<c:val><c:numRef><c:f>${val}</c:f></c:numRef></c:val></c:ser>`;

test('a column chart on its own chart sheet becomes a native chart beside its data on the data tab', async () => {
    const f = fakes();
    const plot = `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${ser(0, 'Data!$B$2:$B$4', 'Data!$A$2:$A$4')}${ser(1, 'Data!$C$2:$C$4', 'Data!$A$2:$A$4')}<c:axId val="1"/><c:axId val="2"/></c:barChart>`;
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer: await workbookWithChartSheet(plot, 'Sales per month'), fileName: 'sales.xlsx' });
    assert.deepStrictEqual(out.tabs.map((t) => t.name), ['Data']);
    assert.deepStrictEqual(out.emptySheets, [], 'the chart sheet is not lost: its chart moved');
    assert.deepStrictEqual(out.convertedCharts, [{ sheet: 'Chart1', tab: 'Data' }]);
    const sheet = f.s.updates[0][2].settings.sheet;
    assert.strictEqual(sheet.charts.length, 1);
    const { id, width, height, ...chart } = sheet.charts[0];
    assert.match(id, /^chart-[0-9a-f]{10}$/);
    assert.ok(width > 0 && height > 0);
    assert.deepStrictEqual(chart, { type: 'bar', dataRange: 'B2:C4', categoriesRange: 'A2:A4', anchor: 'E2', title: 'Sales per month', tab: sheet.tabs[0].id });
});

test('a line or pie chart sheet is converted too; a pie reads its first series', async () => {
    const f = fakes();
    const pie = `<c:pieChart><c:varyColors val="1"/>${ser(0, "'Data'!$C$2:$C$4", "'Data'!$A$2:$A$4")}</c:pieChart>`;
    await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer: await workbookWithChartSheet(pie), fileName: 'pie.xlsx' });
    const chart = f.s.updates[0][2].settings.sheet.charts[0];
    assert.deepStrictEqual([chart.type, chart.dataRange, chart.categoriesRange, chart.title], ['pie', 'C2:C4', 'A2:A4', 'Chart1']);
    const g = fakes();
    await makeSheetImport(g).importWorkbook({ userId: 'u1', buffer: await workbookWithChartSheet(`<c:lineChart><c:grouping val="standard"/>${ser(0, 'Data!$B$2:$B$4')}</c:lineChart>`), fileName: 'line.xlsx' });
    const line = g.s.updates[0][2].settings.sheet.charts[0];
    assert.deepStrictEqual([line.type, line.dataRange, line.categoriesRange], ['line', 'B2:B4', undefined]);
});

test('a chart sheet that is not a simple chart stays out and says why', async () => {
    const f = fakes();
    const scatter = `<c:scatterChart><c:scatterStyle val="lineMarker"/>${ser(0, 'Data!$B$2:$B$4')}</c:scatterChart>`;
    const out = await makeSheetImport(f).importWorkbook({ userId: 'u1', buffer: await workbookWithChartSheet(scatter), fileName: 'x.xlsx' });
    assert.deepStrictEqual(out.emptySheets, ['Chart1']);
    assert.deepStrictEqual(out.convertedCharts, []);
    assert.strictEqual(out.chartsNotConverted.length, 1);
    assert.strictEqual(out.chartsNotConverted[0].sheet, 'Chart1');
    assert.match(out.chartsNotConverted[0].reason, /scatter/);
    const apart = await makeSheetImport(fakes()).importWorkbook({ userId: 'u1', buffer: await workbookWithChartSheet(`<c:barChart><c:barDir val="col"/>${ser(0, 'Data!$B$2:$B$4')}${ser(1, 'Data!$B$3:$B$4')}</c:barChart>`), fileName: 'y.xlsx' });
    assert.match(apart.chartsNotConverted[0].reason, /rows/);
});
