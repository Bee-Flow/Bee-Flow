'use strict';
/**
 * core/documents/ooxml/xlsx add_sheet and rename_sheet: a new worksheet part with its
 * relationship, content type and workbook entry; a rename that rewrites every formula,
 * defined name, chart series and pivot source naming the sheet.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/sheets.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { editAndCheck, editRefused, reopen, fixtures: fx } = require('./xlsx.testkit');
const { sheetNameProblem } = require('./sheets.mts');

test('add a sheet with rows; then write to it in the same edit', async () => {
    const before = await fx.exceljsXlsx();
    const ops = [
        { op: 'add_sheet', name: 'Summary 2026', rows: [['Total', { formula: 'SUM(Data!D2:D3)' }]] },
        { op: 'set_cells', sheet: 'summary 2026', cells: { A2: 'Checked', B2: true } },
    ];
    const { after, changes } = await editAndCheck(before, ops);
    assert.deepEqual(changes.added, ['xl/worksheets/sheet3.xml']);
    assert.ok(changes.touched.includes('[Content_Types].xml') && changes.touched.includes('xl/_rels/workbook.xml.rels'));
    assert.ok(partText(after, 'xl/workbook.xml').includes('<sheet name="Summary 2026" sheetId="3" r:id="rId6"/></sheets>'));
    const { exceljs, sheetjs } = await reopen(after);
    assert.deepEqual(exceljs.worksheets.map((w) => w.name), ['Data', 'Hidden', 'Summary 2026']);
    const s = sheetjs.Sheets['Summary 2026'];
    assert.equal(s.A1.v, 'Total');
    assert.equal(s.B1.f, 'SUM(Data!D2:D3)');
    assert.equal(s.B2.v, true);
});

test('sheet names follow Excel rules', async () => {
    assert.equal(sheetNameProblem('Fine name'), null);
    for (const bad of ['', 'a'.repeat(32), 'Q1/Q2', "'quoted", 'History', 'x[1]']) assert.ok(sheetNameProblem(bad), bad);
    const before = await fx.exceljsXlsx();
    const dup = await editRefused(before, [{ op: 'add_sheet', name: 'data' }]);
    assert.ok(dup.message.includes('already a sheet called "Data"'));
    const rename = await editRefused(before, [{ op: 'rename_sheet', sheet: 'Data', name: 'hidden' }]);
    assert.ok(rename.message.includes('already a sheet'));
});

test('rename a sheet: chart series, formulas on other sheets and defined names follow', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const ops = [
        { op: 'set_cells', sheet: 'Chart', cells: { A20: { formula: 'Hours!D2+SUM(hours!$D$2:$D$4)' } } },
        { op: 'rename_sheet', sheet: 'Hours', name: 'Hours 2026' },
    ];
    const { after, result } = await editAndCheck(before, ops);
    assert.match(result.applied[1].summary, /Renamed the sheet "Hours" to "Hours 2026"/);
    const chart = partText(after, 'xl/charts/chart1.xml');
    assert.ok(chart.includes("<c:f>'Hours 2026'!$A$2:$A$4</c:f>") && !chart.includes('>Hours!'));
    assert.ok(partText(after, 'xl/worksheets/sheet2.xml').includes("<f>'Hours 2026'!D2+SUM('Hours 2026'!$D$2:$D$4)</f>"));
    const { sheetjs } = await reopen(after);
    assert.deepEqual(sheetjs.SheetNames, ['Hours 2026', 'Chart']);
});

test('rename a sheet: defined names and pivot cache sources follow, other workbooks do not', async () => {
    const base = await fx.exceljsXlsx();
    const pivot = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<pivotCacheDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" refreshOnLoad="1"><cacheSource type="worksheet"><worksheetSource ref="A1:D3" sheet="Data"/></cacheSource><cacheFields count="0"/></pivotCacheDefinition>';
    const withPivot = await fx.addRelationshipXml(
        await fx.injectParts(base, { set: { 'xl/pivotCache/pivotCacheDefinition1.xml': pivot }, overrides: { 'xl/pivotCache/pivotCacheDefinition1.xml': 'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml' } }),
        'xl/_rels/workbook.xml.rels', '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition" Target="pivotCache/pivotCacheDefinition1.xml"/>',
    );
    const ops = [{ op: 'set_cells', sheet: 'Hidden', cells: { B1: { formula: '[1]Data!A1+Data!A1' } } }, { op: 'rename_sheet', sheet: 'Data', name: 'Q1 Data' }];
    const { after } = await editAndCheck(withPivot, ops);
    assert.ok(partText(after, 'xl/workbook.xml').includes("<definedName name=\"Totals\">'Q1 Data'!$D$2:$D$3</definedName>"));
    assert.ok(partText(after, 'xl/pivotCache/pivotCacheDefinition1.xml').includes('sheet="Q1 Data"'));
    assert.ok(partText(after, 'xl/worksheets/sheet2.xml').includes("<f>[1]Data!A1+'Q1 Data'!A1</f>"));
    const { exceljs } = await reopen(after);
    assert.equal(exceljs.getWorksheet('Q1 Data').getCell('A2').value, 'Pens');
});
