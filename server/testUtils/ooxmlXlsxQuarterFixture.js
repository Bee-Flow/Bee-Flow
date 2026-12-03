// @typecheck strict
'use strict';
/**
 * A quarterly overview workbook the way a small business keeps one, for the tests of the
 * file panel's grid and of the results an edit stores: sheet "Q3" with a header row, 40 rows
 * of date, description, customer, category, amount excluding VAT, VAT (=E*0.21) and total
 * (=E+F), each formula with its stored result rounded to cents, and a totals row of SUMs.
 * Written by exceljs from a fixed seed, so every run gets the same numbers.
 *
 *   quarterXlsx()      Buffer
 *   QUARTER_ROWS       { first: 2, last: 41, totals: 42 }
 *   quarterAmounts()   the 40 amounts of column E, in row order
 */
const ExcelJS = require('exceljs');

const QUARTER_ROWS = Object.freeze({ first: 2, last: 41, totals: 42 });
const CUSTOMERS = ['Klant Noord', 'Klant Oost', 'Klant Zuid', 'Klant West', 'Klant Centrum', 'Klant Haven', 'Klant Dorp'];
const CATEGORIES = ['Installatie', 'Onderhoud', 'Materiaal', 'Storing', 'Advies'];
const WORK = ['Groepenkast vervangen', 'Jaarlijkse keuring', 'Lampen en armaturen', 'Storing meterkast', 'Advies zonnepanelen', 'Extra wandcontactdozen', 'Laadpaal geplaatst', 'Noodverlichting getest', 'Kabelgoot geplaatst', 'Aardlekschakelaar vervangen'];

function quarterRows() {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const rows = [];
    for (let i = 0; i < 40; i += 1) {
        const date = new Date(Date.UTC(2026, 6, 1 + Math.floor(i * 2.2)));
        const amount = Math.round((60 + rnd() * 1800) * 100) / 100;
        const customer = CUSTOMERS[Math.floor(rnd() * CUSTOMERS.length)];
        const category = CATEGORIES[Math.floor(rnd() * CATEGORIES.length)];
        rows.push({ date, work: WORK[i % WORK.length], customer, category, amount });
    }
    return rows;
}

const quarterAmounts = () => quarterRows().map((r) => r.amount);

async function quarterXlsx() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Q3');
    ws.addRow(['Datum', 'Omschrijving', 'Klant', 'Categorie', 'Bedrag excl. btw', 'Btw', 'Totaal']);
    let sumE = 0;
    let sumF = 0;
    quarterRows().forEach((x, i) => {
        const r = i + QUARTER_ROWS.first;
        const vat = Math.round(x.amount * 21) / 100;
        sumE += x.amount;
        sumF += vat;
        ws.addRow([x.date, x.work, x.customer, x.category, x.amount, { formula: `E${r}*0.21`, result: vat }, { formula: `E${r}+F${r}`, result: Math.round(x.amount * 121) / 100 }]);
    });
    const { first, last } = QUARTER_ROWS;
    ws.addRow(['Totaal', '', '', '', { formula: `SUM(E${first}:E${last})`, result: Math.round(sumE * 100) / 100 },
        { formula: `SUM(F${first}:F${last})`, result: Math.round(sumF * 100) / 100 }, { formula: `SUM(G${first}:G${last})`, result: Math.round((sumE + sumF) * 100) / 100 }]);
    return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { quarterXlsx, quarterAmounts, QUARTER_ROWS };
