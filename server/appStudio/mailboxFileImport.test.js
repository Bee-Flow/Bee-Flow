'use strict';

/**
 * A mailbox connector's file import, the rules: the setting the validator accepts,
 * which attachments are taken, and how a file's columns land on the table's fields.
 * The I/O half is in mailboxFileImportRun.test.js.
 *
 * Run: cd server && node --test appStudio/mailboxFileImport.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    formatOfFile, headerKey, fileImportErrors, importCandidates, attachmentGrainOf, planColumns, mapRows,
} = require('./mailboxFileImport.mts');
const { validateConnectors } = require('./dataModel/connectorValidate');

const MESSAGES = { id: 'tbl_msgs01', key: 'messages', fields: [{ key: 'provider_message_id', type: 'text' }] };
const ORDERS = { id: 'tbl_ordr01', key: 'orders', name: 'Orders', fields: [
    { key: 'article', name: 'Article', type: 'text' },
    { key: 'quantity', name: 'Quantity', type: 'number' },
    { key: 'unit_price', name: 'Unit price', type: 'number' },
    { key: 'delivery', name: 'Delivery date', type: 'date' },
    { key: 'urgent', name: 'Urgent', type: 'bool' },
    { key: 'source', name: 'Source file', type: 'text' },
    { key: 'photo', name: 'Photo', type: 'file' },
] };
const tables = new Map([[MESSAGES.id, MESSAGES], [ORDERS.id, ORDERS]]);

/** @param {Record<string, unknown>} [fileImport] @param {Record<string, unknown>} [extra] */
const mailbox = (fileImport = { tableId: ORDERS.id }, extra = {}) => ({
    id: 'conn_aa11bb', kind: 'mailbox', provider: 'outlook',
    sync: { tableId: MESSAGES.id, mode: 'upsert', keyField: 'provider_message_id', retentionDays: 30 },
    fileImport, ...extra,
});

test('the format comes from the extension, and from the content type only when there is none', () => {
    assert.equal(formatOfFile('Orders week 12.XLSX', 'application/octet-stream'), 'xlsx');
    assert.equal(formatOfFile('export.tsv', ''), 'tsv');
    assert.equal(formatOfFile('legacy.xls', null), 'xls');
    assert.equal(formatOfFile('orders', 'text/csv; charset=utf-8'), 'csv');
    assert.equal(formatOfFile('report.pdf', 'text/csv'), null, 'a known other extension is not overruled by the content type');
    assert.equal(formatOfFile('macro.xlsm', ''), null);
});

test('column names compare without case, spaces, punctuation or accents', () => {
    assert.equal(headerKey('Unit price (€)'), headerKey('unit_price'));
    assert.equal(headerKey('Leverdatum'), headerKey('leverdatum'));
    assert.equal(headerKey('Café'), headerKey('cafe'));
    assert.equal(headerKey('  '), '');
});

test('the setting: an absent import is fine, a complete one passes', () => {
    assert.deepEqual(fileImportErrors(mailbox(undefined), 'c', tables), []);
    assert.deepEqual(fileImportErrors(mailbox({
        tableId: ORDERS.id, fileTypes: ['xlsx', 'csv'], nameContains: 'order', sheet: 'Lines', headerRow: 2,
        columns: { quantity: 'Aantal' }, fileNameField: 'source',
    }), 'c', tables), []);
    assert.deepEqual(fileImportErrors(mailbox({ tableId: ORDERS.id, sheet: 2 }), 'c', tables), []);
});

test('the setting: every wrong part is named', () => {
    const errs = (fi, extra) => fileImportErrors(mailbox(fi, extra), 'c', tables);
    assert.deepEqual(errs({}), ['c.fileImport.tableId must name the table the rows go into']);
    assert.deepEqual(errs({ tableId: 'tbl_nope00' }), ['c.fileImport.tableId "tbl_nope00" is not a table of this app']);
    assert.deepEqual(errs({ tableId: MESSAGES.id }), ['c.fileImport.tableId must be a table of its own, not the one the mail goes into']);
    assert.deepEqual(errs({ tableId: ORDERS.id, fileTypes: ['pdf'] }), ['c.fileImport.fileTypes must list one or more of xlsx, xls, csv, tsv, json']);
    assert.deepEqual(errs({ tableId: ORDERS.id, sheet: 0 }), ['c.fileImport.sheet must be a worksheet name or its position (1 is the first)']);
    assert.deepEqual(errs({ tableId: ORDERS.id, headerRow: 99 }), ['c.fileImport.headerRow must be a whole number from 1 to 50']);
    assert.deepEqual(errs({ tableId: ORDERS.id, columns: { nope: 'A', photo: 'B' } }), [
        'c.fileImport.columns: "nope" is not a field of the table',
        'c.fileImport.columns: field "photo" (file) cannot be filled from a file',
    ]);
    assert.deepEqual(errs({ tableId: ORDERS.id, fileNameField: 'quantity' }), ['c.fileImport.fileNameField must be a text field of the table']);
    assert.deepEqual(errs({ tableId: ORDERS.id }, { includeAttachmentMeta: false }), ['c.fileImport needs the connector to list attachments (includeAttachmentMeta)']);
    assert.deepEqual(errs({ tableId: ORDERS.id }, { lookbackDays: 14, sync: { tableId: MESSAGES.id, retentionDays: 7 } }),
        ['c.fileImport needs the mail kept at least as long as the connector looks back (14 days), or a file is imported twice']);
    assert.deepEqual(fileImportErrors({ kind: 'rest', fileImport: { tableId: ORDERS.id } }, 'c', tables), ['c.fileImport is only for a mailbox connector']);
});

test('the data model gate runs the same rules', () => {
    const errors = [];
    validateConnectors({ tables: [MESSAGES, ORDERS], connectors: [mailbox({ tableId: MESSAGES.id })] }, errors);
    assert.ok(errors.includes('connectors[0].fileImport.tableId must be a table of its own, not the one the mail goes into'), errors.join('\n'));
});

const ATTACHMENTS = [
    { provider_message_id: 'm1', provider_attachment_id: 'm1:Orders.xlsx:900', filename: 'Orders.xlsx', size: 900, file: { messageId: 'm1', attachmentId: 'tok-1', threadKey: 'tk1' } },
    { provider_message_id: 'm1', filename: 'logo.png', size: 10, is_inline: true, file: { messageId: 'm1', attachmentId: 'tok-2' } },
    { provider_message_id: 'm2', filename: 'prices.csv', size: 40, file: { messageId: 'm2', attachmentId: 'tok-3' } },
    { provider_message_id: 'm3', filename: 'Invoice.pdf', size: 40, file: { messageId: 'm3', attachmentId: 'tok-4' } },
    { provider_message_id: 'm4', filename: 'inline.csv', size: 40, is_inline: true, file: { messageId: 'm4', attachmentId: 'tok-5' } },
    { provider_message_id: 'm5', filename: 'no-token.csv', size: 40, file: { messageId: 'm5' } },
];

test('the candidates: the matching types only, never an inline part or a file without its token', () => {
    const all = importCandidates(ATTACHMENTS, { tableId: ORDERS.id });
    assert.deepEqual(all.map((c) => [c.name, c.format, c.key]), [
        ['Orders.xlsx', 'xlsx', 'm1:Orders.xlsx:900'],
        ['prices.csv', 'csv', 'm2:prices.csv:40'],
    ]);
    assert.deepEqual(importCandidates(ATTACHMENTS, { tableId: ORDERS.id, fileTypes: ['csv'] }).map((c) => c.name), ['prices.csv']);
    assert.deepEqual(importCandidates(ATTACHMENTS, { tableId: ORDERS.id, nameContains: 'ORDER' }).map((c) => c.name), ['Orders.xlsx']);
});

test('the attachment rows sit one level deeper when the connector groups conversations', () => {
    const grains = [{ rows: [] }, { rows: [{ filename: 'a.csv' }] }, { rows: [{ filename: 'b.csv' }] }];
    assert.equal(attachmentGrainOf(grains, {})[0].filename, 'a.csv');
    assert.equal(attachmentGrainOf(grains, { groupIntoThreads: true })[0].filename, 'b.csv');
    assert.deepEqual(attachmentGrainOf(null, {}), []);
});

test('columns: the named header first, else the field name or key; the rest is ignored and said', () => {
    const header = ['Artikel', 'Quantity', 'unit_price', 'Delivery date', 'Remarks', null];
    const plan = planColumns(header, ORDERS, { article: 'artikel', urgent: 'Spoed' });
    assert.deepEqual(plan.mapping, [
        { field: 'article', column: 'Artikel' },
        { field: 'quantity', column: 'Quantity' },
        { field: 'unit_price', column: 'unit_price' },
        { field: 'delivery', column: 'Delivery date' },
    ]);
    assert.deepEqual(plan.ignoredColumns, ['Remarks']);
    assert.deepEqual(plan.missingColumns, ['Spoed']);
});

test('rows: cells are read for their field type; a cell that does not fit stays empty and is counted', () => {
    const header = ['Article', 'Quantity', 'Unit price', 'Delivery date', 'Urgent'];
    const plan = planColumns(header, ORDERS, undefined);
    const { values, unreadableCells } = mapRows([
        ['A-100', '12', '1.234,56', '03-04-2026', 'ja'],
        ['B-200', 'twelve', 7.5, new Date(Date.UTC(2026, 3, 9)), ''],
    ], ORDERS, plan, { source: 'Orders.xlsx' });
    assert.deepEqual(values, [
        { source: 'Orders.xlsx', article: 'A-100', quantity: 12, unit_price: 1234.56, delivery: '2026-04-03', urgent: true },
        { source: 'Orders.xlsx', article: 'B-200', unit_price: 7.5, delivery: '2026-04-09' },
    ]);
    assert.equal(unreadableCells, 1);
});

test('rows: a value that is not an e-mail address stays out of an e-mail field instead of refusing the file', () => {
    const table = { id: 't', key: 'people', fields: [{ key: 'name', type: 'text' }, { key: 'email', type: 'text', format: 'email' }] };
    const plan = planColumns(['name', 'email'], table, undefined);
    const { values, unreadableCells } = mapRows([['Ann', 'ann@acme.nl'], ['Bob', 'n.v.t.']], table, plan);
    assert.deepEqual(values, [{ name: 'Ann', email: 'ann@acme.nl' }, { name: 'Bob' }]);
    assert.equal(unreadableCells, 1);
});
