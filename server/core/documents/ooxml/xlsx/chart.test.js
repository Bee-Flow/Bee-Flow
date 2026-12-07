'use strict';
/**
 * core/documents/ooxml/xlsx add_chart: a native chart in the sheet's drawing (a new drawing part with its
 * relationship and <drawing r:id> when the sheet has none), the chart part written by the same writer as
 * create_spreadsheet's charts (core/documents/office/xlsxCharts.js), reading the cells by reference with
 * their values cached; the rest of the package byte-identical; refusals in plain sentences.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/chart.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { XMLValidator } = require('fast-xml-parser');
const { openPackage } = require('../package.mts');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { XlsxDraft } = require('./draft.mts');
const { sheetCharts } = require('./linkedParts.mts');
const { refusalFor } = require('./operations.mts');
const { editAndCheck, editRefused, reopen, fixtures: fx } = require('./xlsx.testkit');

/** A sheet of months with two series and a formula column without stored results. */
async function salesXlsx() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sales');
    ws.addRow(['Month', 'North', 'South', 'Total']);
    [['Jan', 10, 4], ['Feb', 20, 6], ['Mar', 15, 9]].forEach(([m, n, s], i) => {
        ws.addRow([m, n, s, { formula: `B${i + 2}+C${i + 2}` }]);
    });
    wb.addWorksheet('Notes').getCell('A1').value = 'no numbers here';
    return Buffer.from(await wb.xlsx.writeBuffer());
}

async function chartsOf(buffer, sheetPart) {
    return sheetCharts(new XlsxDraft(await openPackage(buffer)), sheetPart);
}

test('a column chart on a sheet without a drawing: drawing, chart part, relationships, <drawing>, values cached', async () => {
    const before = await salesXlsx();
    const { after, result } = await editAndCheck(before, [
        { op: 'add_chart', sheet: 'Sales', type: 'column', dataRange: 'A1:C4', title: 'North & South' },
    ], {
        expect: {
            touched: ['xl/worksheets/sheet1.xml', '[Content_Types].xml'],
            added: ['xl/charts/chart1.xml', 'xl/drawings/drawing1.xml', 'xl/drawings/_rels/drawing1.xml.rels', 'xl/worksheets/_rels/sheet1.xml.rels'],
        },
    });
    const chart = partText(after, 'xl/charts/chart1.xml');
    assert.equal(XMLValidator.validate(chart), true);
    assert.ok(chart.includes('<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>'), 'column = vertical bars');
    assert.ok(chart.includes('<a:t>North &amp; South</a:t>'), 'the title');
    for (const ref of ["'Sales'!$B$1", "'Sales'!$B$2:$B$4", "'Sales'!$C$1", "'Sales'!$C$2:$C$4", "'Sales'!$A$2:$A$4"]) {
        assert.ok(chart.includes(`<c:f>${ref.replace(/'/g, '&apos;')}</c:f>`), ref);
    }
    assert.ok(chart.includes('<c:pt idx="1"><c:v>20</c:v></c:pt>'), 'North for Feb cached');
    assert.ok(chart.includes('<c:pt idx="2"><c:v>Mar</c:v></c:pt>'), 'the labels cached');
    assert.ok(chart.includes('<c:legend>'), 'two series get a legend');
    const drawing = partText(after, 'xl/drawings/drawing1.xml');
    assert.ok(drawing.includes('<xdr:from><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'), 'two columns right of the data (D), at its top row: F1');
    assert.ok(drawing.includes('<xdr:graphicFrame') && drawing.includes('r:id="rId1"'), drawing);
    assert.ok(partText(after, '[Content_Types].xml').includes('<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'));
    assert.ok(partText(after, 'xl/worksheets/sheet1.xml').includes('r:id="rId1"/></worksheet>'));
    const charts = await chartsOf(after, 'xl/worksheets/sheet1.xml');
    assert.deepEqual(charts.map((c) => c.title), ['North & South']);
    assert.deepEqual(result.applied.map((a) => [a.op, a.refs]), [['add_chart', ['Sales!F1']]]);
    assert.match(result.applied[0].summary, /column chart "North & South" of Sales!A1:C4 \(2 series, 3 points\) on "Sales" at F1/);
    assert.deepEqual(result.after, ['Sales!F1 column chart "North & South" of Sales!A1:C4']);
    const back = await reopen(after);
    assert.equal(back.exceljs.getWorksheet('Sales').getCell('B3').value, 20, 'the cells as they were');
});

test('formula cells without a stored result are computed for the cache; seriesIn rows reads one series per row', async () => {
    const before = await salesXlsx();
    const { after } = await editAndCheck(before, [
        { op: 'add_chart', sheet: 'Sales', type: 'line', dataRange: 'Sales!A1:D2', seriesIn: 'rows', anchor: 'H20' },
        { op: 'add_chart', sheet: 'Sales', type: 'area', dataRange: 'D1:D4' },
    ]);
    const rows = partText(after, 'xl/charts/chart1.xml');
    assert.ok(rows.includes('<c:lineChart>'));
    assert.ok(rows.includes('<c:f>&apos;Sales&apos;!$B$2:$D$2</c:f>'), 'the series is row 2');
    assert.ok(rows.includes('<c:f>&apos;Sales&apos;!$A$2</c:f>'), 'named by its first cell');
    assert.ok(rows.includes('<c:f>&apos;Sales&apos;!$B$1:$D$1</c:f>'), 'the labels are the header row');
    assert.ok(rows.includes('<c:pt idx="2"><c:v>14</c:v></c:pt>'), 'D2 = B2+C2 computed for the cache');
    const total = partText(after, 'xl/charts/chart2.xml');
    assert.ok(total.includes('<c:areaChart>'));
    assert.ok(total.includes('<c:pt idx="1"><c:v>26</c:v></c:pt>'), 'D3 = 20+6');
    assert.ok(!total.includes('<c:cat>'), 'one column: no labels');
    const drawing = partText(after, 'xl/drawings/drawing1.xml');
    assert.ok(drawing.includes('<xdr:col>7</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>19</xdr:row>'), 'the anchor given: H20');
    assert.equal(drawing.split('<xdr:graphicFrame').length, 3, 'both charts in the one drawing');
    assert.ok(drawing.includes('<xdr:cNvPr id="2"') && drawing.includes('<xdr:cNvPr id="3"'), 'ids differ');
    assert.equal(partText(after, 'xl/drawings/_rels/drawing1.xml.rels').split('<Relationship ').length, 3);
});

test('two charts without an anchor do not land on the same cell; a sheet with a drawing (a chart) gets the new chart in it', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [
        { op: 'add_chart', sheet: 'Chart', type: 'pie', dataRange: 'Hours!A1:C4', title: 'Hours' },
        { op: 'add_chart', sheet: 'Hours', type: 'bar', dataRange: 'A1:B4' },
        { op: 'add_chart', sheet: 'Hours', type: 'scatter', dataRange: 'B1:C4' },
    ], {
        expect: {
            touched: ['xl/drawings/drawing1.xml', 'xl/drawings/_rels/drawing1.xml.rels', 'xl/worksheets/sheet1.xml', '[Content_Types].xml'],
            added: ['xl/charts/chart2.xml', 'xl/charts/chart3.xml', 'xl/charts/chart4.xml', 'xl/drawings/drawing2.xml', 'xl/drawings/_rels/drawing2.xml.rels', 'xl/worksheets/_rels/sheet1.xml.rels'],
        },
    });
    const pie = partText(after, 'xl/charts/chart2.xml');
    assert.ok(pie.includes('<c:pieChart>') && pie.includes('<c:f>&apos;Hours&apos;!$B$2:$B$4</c:f>') && !pie.includes('$C$2'), 'a pie shows the first series only');
    assert.equal((await chartsOf(after, 'xl/worksheets/sheet2.xml')).length, 2, 'the old chart and the pie on the chart sheet');
    assert.ok(partText(after, 'xl/charts/chart3.xml').includes('<c:barDir val="bar"/>'), 'bar = horizontal bars');
    const scatter = partText(after, 'xl/charts/chart4.xml');
    assert.ok(scatter.includes('<c:xVal><c:numRef><c:f>&apos;Hours&apos;!$B$2:$B$4</c:f>'), 'the first column holds the x values');
    const drawing = partText(after, 'xl/drawings/drawing2.xml');
    const froms = [...drawing.matchAll(/<xdr:from><xdr:col>(\d+)<\/xdr:col><xdr:colOff>0<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row>/g)].map((m) => `${m[1]}:${m[2]}`);
    assert.equal(froms.length, 2);
    assert.equal(new Set(froms).size, 2, `different places: ${froms}`);
    assert.equal(partText(after, 'xl/charts/chart1.xml'), partText(before, 'xl/charts/chart1.xml'), 'the old chart unchanged');
});

test('a pie of several columns says it shows the first; a range past the data and whole columns are cut to it', async () => {
    const { result, after } = await editAndCheck(await salesXlsx(), [
        { op: 'add_chart', sheet: 'Sales', type: 'pie', dataRange: 'A1:C40' },
        { op: 'add_chart', sheet: 'Sales', type: 'line', dataRange: 'Sales!A:C' },
    ]);
    assert.ok(result.warnings.some((w) => w.includes('A pie chart shows one series') && w.includes('North')), JSON.stringify(result.warnings));
    assert.ok(partText(after, 'xl/charts/chart1.xml').includes('<c:f>&apos;Sales&apos;!$B$2:$B$4</c:f>'), 'rows 5-40 hold nothing');
    assert.ok(partText(after, 'xl/charts/chart2.xml').includes('<c:f>&apos;Sales&apos;!$C$2:$C$4</c:f>'), 'columns A:C are their data');
    assert.match(result.applied[1].summary, /line chart of Sales!A1:C4 \(2 series, 3 points\)/);
});

test('add_chart refusals are plain sentences that name the fix', async () => {
    const before = await salesXlsx();
    for (const [op, words] of [
        [{ op: 'add_chart', sheet: 'Nope', type: 'column', dataRange: 'A1:C4' }, 'There is no sheet called "Nope". The sheets are: Sales, Notes.'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'column' }, 'needs "dataRange"'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'column', dataRange: 'Sales' }, 'needs "dataRange"'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'column', dataRange: 'Other!A1:C4' }, 'There is no sheet called "Other"'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'radar', dataRange: 'A1:C4' }, '"type" must be one of column, bar, line, pie, area, scatter'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'column', dataRange: 'A1:C4', seriesIn: 'diagonal' }, '"seriesIn" must be "columns" or "rows"'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'column', dataRange: 'A1:C4', anchor: 'F2:G9' }, '"anchor" must be one cell'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'column', dataRange: 'A1:C1' }, 'a header row and at least one row of numbers'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'column', dataRange: 'A1:A4' }, 'holds no numbers to chart'],
        [{ op: 'add_chart', sheet: 'Notes', type: 'column', dataRange: 'A1:B5' }, 'holds no numbers to chart'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'scatter', dataRange: 'B1:B4' }, 'A scatter chart needs the x values'],
        [{ op: 'add_chart', sheet: 'Sales', type: 'column', dataRange: 'A1:C4', title: 7 }, '"title" must be text'],
    ]) {
        const refused = await editRefused(before, [op]);
        assert.ok(refused.message.includes(words), `${JSON.stringify(op)}: ${refused.message}`);
    }
    const signature = await editRefused(before, [{ op: 'add_chart', sheet: 'Sales', type: 'column' }]);
    assert.ok(signature.message.includes('Signature: add_chart'), signature.message);
});

test('chart names that mean adding one lead to add_chart; changing an existing chart is still refused by name', () => {
    for (const name of ['chart', 'insert_chart', 'create_chart']) assert.match(refusalFor(name), /use add_chart: add_chart \{sheet, type: column\|bar\|line\|pie\|area\|scatter, dataRange/, name);
    assert.match(refusalFor('set_chart_data'), /not supported yet; add_chart adds a new chart/);
});
