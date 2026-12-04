'use strict';
/**
 * The workbook the insert_rows and delete_rows tests change (./insertRows.test.js,
 * ./deleteRows.test.js): a staff list with totals and averages under it, a summary sheet that
 * reads it, and a table of orders; optionally a note, sheet protection or a picture.
 *
 *   staffWorkbook({ note?, protect?, image? })   the .xlsx bytes
 *   threeDWorkbook()                             Jan, Feb, Mar and a Year sheet summing B5 across them
 *   arrayWorkbook()                              a Data sheet with an array formula in B1:B4
 *   cellXml(sheetXml, ref)                       one cell's XML ('' when it has none)
 *   STAFF, SUMMARY, ORDERS, TABLE                their part names; MONEY the salary format
 */
const STAFF = 'xl/worksheets/sheet1.xml';
const SUMMARY = 'xl/worksheets/sheet2.xml';
const ORDERS = 'xl/worksheets/sheet3.xml';
const TABLE = 'xl/tables/table1.xml';
const MONEY = '#,##0.00';

/** A staff list with totals and averages under it, a summary that reads it, and a table of orders. */
async function staffWorkbook({ note = false, protect = false, image = false } = {}) {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Staff');
    ws.addRow(['Name', 'Salary', 'Hours', 'Team', 'Rate']);
    [['Ann', 3000, 38], ['Bob', 3200, 40], ['Cas', 2800, 32], ['Dee', 3500, 40]].forEach(([name, salary, hours], i) => {
        const r = i + 2;
        ws.getCell(`A${r}`).value = name;
        ws.getCell(`B${r}`).value = salary;
        ws.getCell(`B${r}`).numFmt = MONEY;
        ws.getCell(`C${r}`).value = hours;
        ws.getCell(`E${r}`).value = r === 2 ? { formula: 'B2/C2', result: salary / hours } : { sharedFormula: 'E2', result: salary / hours };
    });
    ws.getCell('D2').value = 'Ops';
    ws.mergeCells('D2:D5');
    ws.getCell('A6').value = 'Total';
    ws.getCell('B6').value = { formula: 'SUM(B2:B5)', result: 12500 };
    ws.getCell('B6').numFmt = MONEY;
    ws.getCell('C6').value = { formula: 'SUM(C2:C5)', result: 150 };
    ws.getCell('A7').value = 'Average';
    ws.getCell('B7').value = { formula: 'AVERAGE(B2:B5)', result: 3125 };
    ws.getCell('B7').numFmt = '0.0';
    for (const ref of ['A6', 'B6', 'C6', 'A7', 'B7']) ws.getCell(ref).font = { bold: true };
    ws.getCell('A9').value = 'Notes';
    ws.mergeCells('A9:C9');
    ws.addConditionalFormatting({ ref: 'B2:B5', rules: [{ type: 'cellIs', operator: 'greaterThan', priority: 1, formulae: [3100], style: { font: { bold: true } } }] });
    ws.pageSetup.printArea = 'A1:E7';
    wb.definedNames.add('Staff!$B$6', 'TotalSalary');
    if (note) ws.getCell('A8').note = 'Check';
    if (protect) await ws.protect('', {});
    if (image) {
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        const id = wb.addImage({ buffer: png, extension: 'png' });
        ws.addImage(id, 'G8:H10');
    }
    const sum = wb.addWorksheet('Summary');
    sum.getCell('A1').value = { formula: 'Staff!B6', result: 12500 };
    sum.getCell('A2').value = { formula: 'SUM(Staff!B2:B5)', result: 12500 };
    sum.getCell('A3').value = { formula: 'Staff!B3', result: 3200 };
    const orders = wb.addWorksheet('Orders');
    orders.addTable({
        name: 'Orders', ref: 'A1', headerRow: true, style: { theme: 'TableStyleMedium2', showRowStripes: true },
        columns: [{ name: 'Item', filterButton: true }, { name: 'Qty', filterButton: true }],
        rows: [['Pens', 3], ['Ink', 2], ['Tape', 4]],
    });
    return Buffer.from(await wb.xlsx.writeBuffer());
}

const cellXml = (sheet, ref) => new RegExp(`<c r="${ref}"[^>]*?(/>|>.*?</c>)`).exec(sheet)?.[0] ?? '';

async function threeDWorkbook() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    for (const name of ['Jan', 'Feb', 'Mar']) wb.addWorksheet(name).getCell('B5').value = 1;
    wb.addWorksheet('Year').getCell('A1').value = { formula: 'SUM(Jan:Mar!B5)', result: 3 };
    return Buffer.from(await wb.xlsx.writeBuffer());
}

async function arrayWorkbook() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    for (let r = 1; r <= 4; r += 1) ws.getCell(`A${r}`).value = r;
    ws.getCell('B1').value = { formula: 'A1:A4*2', result: 2, shareType: 'array', ref: 'B1:B4' };
    return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { STAFF, SUMMARY, ORDERS, TABLE, MONEY, staffWorkbook, threeDWorkbook, arrayWorkbook, cellXml };
