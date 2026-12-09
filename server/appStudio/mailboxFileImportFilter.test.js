/**
 * The row filter of a mailbox file import (mailboxFileImportFilter.mts): what the setting check
 * says about a filter, what a row looks like to it, its verdict over batches, and what the import
 * setting validator makes of it (mailboxFileImport.mts fileImportErrors).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/mailboxFileImportFilter.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { rowFilterProblem, openRowFilter, rowByHeader, filterKeeps, MAX_ROW_FILTER_CHARS } = require('./mailboxFileImportFilter.mts');
const { fileImportErrors } = require('./mailboxFileImport.mts');

const HEADER = ['Code', 'Description', 'Net price', null, 'Code'];

test('a filter that reads row and fields is fine; a parse error says where, another name is refused', () => {
    assert.equal(rowFilterProblem('pick(row.Description, ["SWITCH", "SOCKET"]) != null && row["Net price"] > 2'), null);
    assert.equal(rowFilterProblem('fields.price > 2'), null);
    assert.equal(rowFilterProblem('row.Code +* 2'), 'the filter cannot be read: Unexpected token: * (at character 11)');
    assert.match(String(rowFilterProblem('steps.x == 1')), /reads "steps"; it reads row\.<column in the file> and fields\.<field key>/);
    assert.match(String(rowFilterProblem('   ')), /must be a formula/);
    assert.match(String(rowFilterProblem(`row.Code == "${'x'.repeat(MAX_ROW_FILTER_CHARS)}"`)), /the most it holds is 8000/);
});

test('a row is read by the names of the header row: the first column of a name, empty cells null, a date as its ISO text', () => {
    const row = rowByHeader(HEADER, ['A-1', '', 4.5, 'no name', 'later', 'extra']);
    assert.deepEqual(row, { Code: 'A-1', Description: null, 'Net price': 4.5 });
    assert.deepEqual(rowByHeader(['On', 'At'], [new Date('2026-03-01T00:00:00Z'), new Date('2026-03-01T10:30:00Z')]), { On: '2026-03-01', At: '2026-03-01T10:30:00.000Z' });
});

test('true or a value that is not empty keeps a row; false, null, 0, empty text and an empty list leave it out', () => {
    assert.deepEqual([true, 'SWITCH', 3, ['x']].map(filterKeeps), [true, true, true, true]);
    assert.deepEqual([false, null, undefined, 0, '', []].map(filterKeeps), [false, false, false, false, false, false]);
});

test('the verdict over batches: kept rows with their row of the file, left-out and failed rows counted, a sample of the failures', () => {
    const filter = openRowFilter({ rowFilter: 'range(0, row["Net price"]) != null && pick(row.Description, ["SWITCH", "SOCKET"])' });
    const batch = (rows) => filter.judge(rows, HEADER, () => assert.fail('the filter does not read fields'));
    const first = batch([['1', 'TORVEL SWITCH 2-way', 3], ['2', 'VANTRO cable 3m', 3], ['3', 'TORVEL SOCKET', 100_000]]);
    const second = batch([['4', 'VANTRO SOCKET double', 1]]);
    assert.deepEqual([first, second], [{ kept: [0], positions: [1] }, { kept: [0], positions: [4] }]);
    assert.deepEqual([filter.skipped(), filter.errors()], [2, 1]);
    assert.deepEqual(filter.failures().map((f) => f.row), [3]);
    assert.match(filter.failures()[0].reason, /range\(\)/);
});

test('a filter that reads fields gets the batch by field key; without a filter there is none', () => {
    const filter = openRowFilter({ rowFilter: 'fields.price >= 10' });
    assert.equal(filter.readsFields, true);
    assert.deepEqual(filter.judge([['a'], ['b']], ['Code'], () => [{ price: 12 }, { price: 3 }]).kept, [0]);
    assert.equal(openRowFilter({}), null);
    assert.equal(openRowFilter({ rowFilter: ' ' }), null);
});

test('the import setting refuses a filter that cannot be read, with the sentence of the check', () => {
    const tables = new Map([['tbl_a', { id: 'tbl_a', key: 'a', fields: [{ key: 'code', type: 'text' }] }]]);
    const connector = (rowFilter) => ({ kind: 'mailbox', sync: { tableId: 'tbl_mail' }, fileImport: { tableId: 'tbl_a', rowFilter } });
    assert.deepEqual(fileImportErrors(connector('row.Code != null'), 'connectors[0]', tables), []);
    assert.deepEqual(fileImportErrors(connector('app.name == 1'), 'connectors[0]', tables),
        ['connectors[0].fileImport.rowFilter: the filter reads "app"; it reads row.<column in the file> and fields.<field key>, nothing else']);
    const [unreadable] = fileImportErrors(connector('row.Code =='), 'connectors[0]', tables);
    assert.match(unreadable, /^connectors\[0\]\.fileImport\.rowFilter: the filter cannot be read: .* \(at character \d+\)$/);
});
