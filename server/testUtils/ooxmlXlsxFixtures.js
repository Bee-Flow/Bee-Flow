// @typecheck strict
'use strict';
/**
 * Excel workbooks for the tests of core/documents/ooxml/xlsx/, built in the test (no
 * binary fixture is committed). The package-level builders and injections
 * (spreadsheetToolXlsx, exceljsXlsx, injectParts, ...) are in ./ooxmlFixtures.js.
 *
 *   exceljsWorkbookXlsx()   exceljs, the things an xlsx edit has to respect: a table, a
 *                           frozen header, shared and array formulas, merges, defined names
 *                           and a print area, an autoFilter, a conditional format, a list
 *                           validation, a note, a date, a boolean, an error, a hidden row and
 *                           column, a protected sheet, a very hidden sheet
 *   exceljs1904Xlsx()       exceljs with the 1904 date system and a date cell
 *   officeLikeXlsx()        written by hand the way Excel and the OpenXML SDK write files:
 *                           rich-text and phonetic shared strings, xml:space, mc:Ignorable
 *                           x14ac attributes, an x14 data-bar conditional format in extLst,
 *                           CRLF after the declaration, a second sheet whose elements carry
 *                           an "x:" prefix
 *   largeXlsx(rows)         a sheet of `rows` rows written directly (shared strings, numbers,
 *                           a formula per row), for time and memory tests
 */

const { zipWithEntries } = require('./ooxmlFixtures');

const OXML = 'application/vnd.openxmlformats-officedocument.';

/**
 * @param {import('exceljs').Worksheet} ws
 */
function fillCalcSheet(ws) {
    ws.addRow(['A', 'B', 'Product', null, 'Array', 'When']);
    const rows = [[2, 3], [4, 5], [6, 7], [8, 9]];
    rows.forEach(([a, b], i) => {
        const r = i + 2;
        ws.getCell(`A${r}`).value = a;
        ws.getCell(`B${r}`).value = b;
        ws.getCell(`C${r}`).value = r === 2 ? { formula: 'A2*B2', result: 6 } : { sharedFormula: 'C2', result: (a ?? 0) * (b ?? 0) };
    });
    /** An array formula: exceljs writes shareType and ref, which its types do not list. */
    const arrayFormula = { formula: 'SUM(A2:A5*B2:B5)', result: 140, shareType: 'array', ref: 'E2' };
    ws.getCell('E2').value = /** @type {import('exceljs').CellFormulaValue} */ (arrayFormula);
    ws.getCell('F2').value = new Date(Date.UTC(2026, 0, 31));
    ws.getCell('F2').numFmt = 'yyyy-mm-dd';
    ws.getCell('F3').value = true;
    ws.getCell('F4').value = { error: '#N/A' };
    ws.mergeCells('G1:H1');
    ws.getCell('G1').value = 'Merged';
    ws.getCell('G1').note = 'A note';
    ws.getColumn(9).hidden = true;
    ws.getCell('I2').value = 'hidden column';
    ws.getCell('A7').value = 'hidden row';
    ws.getRow(7).hidden = true;
    ws.autoFilter = 'A1:C5';
    ws.pageSetup.printArea = 'A1:F5';
    ws.addConditionalFormatting({ ref: 'A2:A5', rules: [{ type: 'cellIs', operator: 'greaterThan', priority: 1, formulae: [5], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } } } }] });
    ws.getCell('B2').dataValidation = { type: 'list', allowBlank: true, formulae: ['"3,5,7,9"'] };
}

/** @returns {Promise<Buffer>} */
async function exceljsWorkbookXlsx() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const sales = wb.addWorksheet('Sales', { views: [{ state: 'frozen', ySplit: 1 }] });
    sales.addTable({
        name: 'SalesTable', ref: 'A1', headerRow: true, totalsRow: false, style: { theme: 'TableStyleMedium2', showRowStripes: true },
        columns: [{ name: 'Item', filterButton: true }, { name: 'Region', filterButton: true }, { name: 'Qty', filterButton: true }, { name: 'Price', filterButton: true }],
        rows: [['Pens', 'North', 3, 1.5], ['Ink & paper', 'South', 2, 4.25], ['Clips', 'North', 10, 0.2]],
    });
    sales.getColumn(1).width = 18;
    sales.getCell('G2').value = { formula: 'SUM(SalesTable[Qty])', result: 15 };
    fillCalcSheet(wb.addWorksheet('Calc'));
    const locked = wb.addWorksheet('Locked');
    locked.getCell('A1').value = 'protected';
    await locked.protect('', { selectLockedCells: true });
    const hiddenSheet = wb.addWorksheet('Secret');
    hiddenSheet.state = 'veryHidden';
    hiddenSheet.getCell('A1').value = 'very hidden';
    wb.definedNames.add('Sales!$C$2:$C$4', 'Qty');
    return Buffer.from(await wb.xlsx.writeBuffer());
}

/** @returns {Promise<Buffer>} */
async function exceljs1904Xlsx() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    wb.properties.date1904 = true;
    const ws = wb.addWorksheet('Dates');
    ws.getCell('A1').value = 'When';
    ws.getCell('A2').value = new Date(Date.UTC(2026, 0, 31));
    ws.getCell('A2').numFmt = 'yyyy-mm-dd';
    return Buffer.from(await wb.xlsx.writeBuffer());
}

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

/**
 * The parts of a workbook with the given sheets (name, sheet XML), shared strings and styles.
 * @param {Array<[string, string]>} sheets @param {string} sst @param {string} styles
 * @returns {Array<[string, string]>}
 */
function workbookEntries(sheets, sst, styles) {
    const sheetTypes = sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${OXML}spreadsheetml.worksheet+xml"/>`).join('');
    const sheetRels = sheets.map((_, i) => `<Relationship Id="rId${i + 3}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('');
    const sheetList = sheets.map(([name], i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 3}"/>`).join('');
    return [
        ['[Content_Types].xml', `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${OXML}spreadsheetml.sheet.main+xml"/>${sheetTypes}<Override PartName="/xl/sharedStrings.xml" ContentType="${OXML}spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="${OXML}spreadsheetml.styles+xml"/></Types>`],
        ['_rels/.rels', `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
        ['xl/workbook.xml', `${XML_DECL}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x15"><workbookPr defaultThemeVersion="166925"/><sheets>${sheetList}</sheets><calcPr calcId="191029"/></workbook>`],
        ['xl/_rels/workbook.xml.rels', `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId2" Type="${REL_NS}/styles" Target="styles.xml"/>${sheetRels}</Relationships>`],
        ...sheets.map(([, xml], i) => /** @type {[string, string]} */ ([`xl/worksheets/sheet${i + 1}.xml`, xml])),
        ['xl/sharedStrings.xml', sst],
        ['xl/styles.xml', styles],
    ];
}

/** @returns {Promise<Buffer>} */
function officeLikeXlsx() {
    const ac = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac';
    const sst = `${XML_DECL}<sst xmlns="${MAIN_NS}" count="6" uniqueCount="4"><si><t>Name</t></si><si><r><rPr><b/><sz val="11"/></rPr><t>Bold</t></r><r><rPr><sz val="11"/></rPr><t xml:space="preserve"> part</t></r></si><si><t>Kanji</t><rPh sb="0" eb="1"><t>kana</t></rPh></si><si><t xml:space="preserve"> spaced </t></si></sst>`;
    const styles = `${XML_DECL}<styleSheet xmlns="${MAIN_NS}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac x16r2" xmlns:x14ac="${ac}"><fonts count="2" x14ac:knownFonts="1"><font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font><font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`;
    const x14 = '<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="dataBar" id="{00000000-0001-0000-0000-000000000001}"><x14:dataBar minLength="0" maxLength="100"><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/></x14:dataBar></x14:cfRule><xm:sqref>B2:B4</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>';
    const rows = '<row r="1" spans="1:2" x14ac:dyDescent="0.25"><c r="A1" s="1" t="s"><v>0</v></c><c r="B1" s="1" t="s"><v>1</v></c></row>'
        + '<row r="2" spans="1:2" x14ac:dyDescent="0.25"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>10</v></c></row>'
        + '<row r="3" spans="1:2" x14ac:dyDescent="0.25"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>20</v></c></row>'
        + '<row r="4" spans="1:2" x14ac:dyDescent="0.25"><c r="A4" t="s"><v>0</v></c><c r="B4"><f>B2+B3</f><v>30</v></c></row>';
    const first = `${XML_DECL}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac xr" xmlns:x14ac="${ac}" xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2014/revision" xr:uid="{00000000-0001-0000-0000-000000000000}"><dimension ref="A1:B4"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15" x14ac:dyDescent="0.25"/><sheetData>${rows}</sheetData><conditionalFormatting sqref="B2:B4"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:id>{00000000-0001-0000-0000-000000000001}</x14:id></ext></extLst></cfRule></conditionalFormatting><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>${x14}</worksheet>`;
    const prefixed = `${XML_DECL}<x:worksheet xmlns:x="${MAIN_NS}"><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c></x:row></x:sheetData></x:worksheet>`;
    return zipWithEntries(workbookEntries([['Sheet1', first], ['Prefixed', prefixed]], sst, styles));
}

/**
 * A workbook of one sheet with `rows` rows: Name (shared string), Amount, Rate and a formula.
 * @param {number} rows
 * @returns {Promise<Buffer>}
 */
function largeXlsx(rows) {
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    /** @type {string[]} */
    const body = ['<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>'];
    for (let r = 2; r <= rows; r += 1) {
        body.push(`<row r="${r}"><c r="A${r}" t="s"><v>${4 + (r % 50)}</v></c><c r="B${r}"><v>${r}</v></c><c r="C${r}" s="1"><v>${(r % 7) + 0.5}</v></c><c r="D${r}" s="1"><f>B${r}*C${r}</f></c></row>`);
    }
    const names = ['Name', 'Amount', 'Rate', 'Total', ...Array.from({ length: 50 }, (_, i) => `Person ${i}`)];
    const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="${main}" count="${4 + rows - 1}" uniqueCount="${names.length}">${names.map((n) => `<si><t>${n}</t></si>`).join('')}</sst>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${main}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    return zipWithEntries([
        ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${OXML}spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${OXML}spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${OXML}spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="${OXML}spreadsheetml.styles+xml"/></Types>`],
        ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
        ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Big" sheetId="1" r:id="rId1"/></sheets></workbook>`],
        ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
        ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${main}" xmlns:r="${rel}"><dimension ref="A1:D${rows}"/><sheetData>${body.join('')}</sheetData></worksheet>`],
        ['xl/sharedStrings.xml', sst],
        ['xl/styles.xml', styles],
    ]);
}

module.exports = { exceljsWorkbookXlsx, exceljs1904Xlsx, officeLikeXlsx, largeXlsx };
