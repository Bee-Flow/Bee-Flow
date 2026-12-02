/**
 * What kind of data a column holds, and the field that fits it.
 *
 * Run: cd server && node --test appStudio/columnTypeDetect.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { detectColumns, looksLikeHeader, proposeTable, tableNameFrom, fieldOfKind, fieldKinds, COLUMN_KINDS } = require('./columnTypeDetect.mts');

/** The kinds of a one-column-per-entry table: { header: [values…] }. */
function kinds(columns, opts) {
    const headers = Object.keys(columns);
    const height = Math.max(...Object.values(columns).map((v) => v.length));
    const rows = Array.from({ length: height }, (_, r) => headers.map((h) => columns[h][r] ?? null));
    return Object.fromEntries(detectColumns(headers, rows, opts).map((c) => [c.header, c]));
}

test('numbers: whole, decimal, Dutch and English spellings alike', () => {
    const k = kinds({
        Aantal: ['1', '2', '1.250', '7'],
        Gewicht: ['1,5', '2,25', '3', '4,75'],
        Weight: ['1.5', '2.25', '1,234.5', '4'],
        Dutch: ['1.234,56', '12,00', '0,5', '3'],
    });
    assert.strictEqual(k.Aantal.kind, 'whole');
    assert.deepStrictEqual(k.Aantal.field, { type: 'number', display: { decimals: 0 } });
    assert.strictEqual(k.Gewicht.kind, 'decimal');
    assert.strictEqual(k.Weight.kind, 'decimal');
    assert.strictEqual(k.Dutch.kind, 'decimal');
    assert.strictEqual(k.Dutch.strays, 0);
});

test('amounts: a currency sign, or decimals under an amount-like header', () => {
    const k = kinds({ Prijs: ['€ 12,50', '€ 1.250,00', '€ 3'], Total: ['12.50', '3.10', '8.00'], USD: ['$5', '$7.25', '$1'] });
    assert.strictEqual(k.Prijs.kind, 'amount');
    assert.deepStrictEqual(k.Prijs.field, { type: 'number', display: { currency: 'EUR' } });
    assert.strictEqual(k.Total.kind, 'amount');
    assert.strictEqual(k.USD.field.display.currency, 'USD');
});

test('percentages', () => {
    const k = kinds({ Korting: ['10%', '12,5%', '0%'] });
    assert.strictEqual(k.Korting.kind, 'percent');
    assert.strictEqual(k.Korting.field.type, 'number');
});

test('dates: ISO, dd-mm-yyyy, dd/mm/yyyy, a date cell, and an Excel serial under a date header', () => {
    const k = kinds({
        Iso: ['2026-01-15', '2026-02-01'],
        Dashed: ['15-01-2026', '01-02-2026'],
        Slashed: ['15/01/2026', '28/02/2026'],
        Cell: [new Date(Date.UTC(2026, 0, 15)), new Date(Date.UTC(2026, 1, 1))],
        Factuurdatum: [46037, 46054],
        Stamp: ['2026-01-15 13:45', '2026-01-16T08:00'],
    });
    for (const h of ['Iso', 'Dashed', 'Slashed', 'Cell', 'Factuurdatum']) assert.strictEqual(k[h].kind, 'date', h);
    assert.strictEqual(k.Factuurdatum.strays, 0, 'a serial reads as a date');
    assert.strictEqual(k.Stamp.kind, 'datetime');
});

test('a plain number column is not mistaken for serial dates without a date header', () => {
    assert.strictEqual(kinds({ Klantnummer: [46037, 46054] }).Klantnummer.kind, 'whole');
});

test('yes/no, e-mail, web address, long text and plain text', () => {
    const long = 'x'.repeat(300);
    const k = kinds({
        Actief: ['ja', 'nee', 'ja'],
        Mail: ['a@b.nl', 'c.d@example.com'],
        Site: ['https://example.com', 'http://acme.nl/x'],
        Notes: ['short', long],
        Name: ['Jan', 'Piet', 'Klaas'],
        Mixed: ['a@b.nl', 'not an address'],
    });
    assert.strictEqual(k.Actief.kind, 'yesno');
    assert.deepStrictEqual(k.Mail.field, { type: 'text', format: 'email' });
    assert.deepStrictEqual(k.Site.field, { type: 'text', format: 'url' });
    assert.strictEqual(k.Notes.kind, 'longtext');
    assert.strictEqual(k.Notes.field.type, 'richtext');
    assert.strictEqual(k.Name.kind, 'text');
    assert.strictEqual(k.Mixed.kind, 'text');
});

test('the whole sample decides, not the first row', () => {
    assert.strictEqual(kinds({ Code: ['12', '13', 'AB-14', 'CD-15'] }).Code.kind, 'text');
    assert.strictEqual(kinds({ Bedrag: ['10', '12,50', '3'] }).Bedrag.kind, 'amount');
});

test('an empty column is text', () => {
    const k = kinds({ Leeg: [null, '', null], Naam: ['a', 'b', 'c'] });
    assert.strictEqual(k.Leeg.kind, 'text');
    assert.strictEqual(k.Leeg.filled, 0);
});

test('a few repeating values are offered as a choice, never chosen', () => {
    const k = kinds({ Status: ['open', 'closed', 'open', 'open', 'closed', 'open', 'closed'] });
    assert.strictEqual(k.Status.kind, 'text');
    assert.deepStrictEqual(k.Status.choiceOptions, ['closed', 'open']);
    assert.deepStrictEqual(fieldOfKind('choice', { options: k.Status.choiceOptions }), { type: 'select', options: ['closed', 'open'] });
    assert.strictEqual(kinds({ Name: ['a', 'b', 'c', 'd', 'e', 'f'] }).Name.choiceOptions, undefined);
});

test('the reader\'s formats count: a percent or currency number format', () => {
    const k = detectColumns(['P', 'C'], [[0.1, 12], [0.2, 13.5]], { numFmts: new Map([[0, '0%'], [1, '€ #,##0.00']]) });
    assert.strictEqual(k[0].kind, 'percent');
    assert.strictEqual(k[1].kind, 'amount');
});

test('the proposed table: one field per column, keys valid and mapped by header', () => {
    const cols = detectColumns(['Order nr', 'Datum', 'id', ''], [['1', '15-01-2026', 'x', 'y']]);
    const table = proposeTable('Orders', cols);
    assert.deepStrictEqual(table.fields.map((f) => f.key), ['order_nr', 'datum', 'id_col']);
    assert.deepStrictEqual(table.columns, { order_nr: 'Order nr', datum: 'Datum', id_col: 'id' });
    assert.strictEqual(table.fields[1].type, 'date');
});

test('a table name from the file or a named sheet', () => {
    assert.strictEqual(tableNameFrom('weekly_orders-2026.xlsx'), 'Weekly orders 2026');
    assert.strictEqual(tableNameFrom('report.xlsx', 'Orders'), 'Orders');
    assert.strictEqual(tableNameFrom('report.xlsx', 'Sheet1'), 'Report');
    assert.strictEqual(tableNameFrom(''), 'Imported rows');
});

test('a header row: column names, not a title line or data', () => {
    assert.strictEqual(looksLikeHeader(['Order', 'Qty', 'Price']), true);
    assert.strictEqual(looksLikeHeader(['Order', null, 'Price']), true);
    assert.strictEqual(looksLikeHeader(['Orders week 12']), false);
    assert.strictEqual(looksLikeHeader(['A-100', 12, 3.5]), false);
    assert.strictEqual(looksLikeHeader(['2026', '2027']), false);
    assert.strictEqual(looksLikeHeader(['a', null, null, null, null, 'b']), false);
});

test('the kind catalogue covers every kind', () => {
    assert.deepStrictEqual(fieldKinds().map((k) => k.kind), [...COLUMN_KINDS]);
});
