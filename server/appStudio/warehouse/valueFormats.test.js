'use strict';

/**
 * How a source writes its dates and numbers (valueFormats.mts): a decimal comma with points between
 * the thousands, a date day first, detected from a column's values and chosen per column in the
 * load block. A Dutch CSV (semicolons, 10-01-2026, 6588,83) is inspected as a date and a number
 * column, and its trial maps every row.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/valueFormats.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { parseNumber, parseDate, parseDateTime, detectFormat, formatsErrors } = require('./valueFormats.mts');
const { coerceValue, rawFieldsOf } = require('./rawRows.mts');
const { fileReader, bulkCells } = require('./fileSource.mts');
const { inspectRead } = require('./inspectSource.mts');
const { trialRead } = require('./trialRun.mts');

test('a number with a decimal comma and points between the thousands, or the other way round', () => {
    assert.equal(parseNumber('6588,83', ','), 6588.83);
    assert.equal(parseNumber('1.234.567,5', ','), 1234567.5);
    assert.equal(parseNumber('-12', ','), -12);
    assert.equal(parseNumber('1,234.50', '.'), 1234.5);
    assert.equal(parseNumber('6588,83', '.'), null);
    assert.equal(parseNumber('12.34.5', ','), null);
    assert.equal(parseNumber('abc', ','), null);
    assert.equal(parseNumber('1 234,50', ','), 1234.5, 'a space between groups of three thousands');
    assert.equal(parseNumber('0,5', ','), 0.5);
});

test('a phone number or a code with a leading zero or plus is no number, so it keeps its zero', async () => {
    for (const v of ['06 12345678', '0612345678', '+31612345678', '+31 6 87654321', '0123', '12 34']) {
        assert.equal(parseNumber(v, ','), null, v);
        assert.equal(parseNumber(v, '.'), null, v);
    }
    assert.equal(detectFormat(['06 12345678', '06 87654321']), null);
    assert.equal(detectFormat(['+31612345678']), null);
    const insp = await inspectRead(async () => ({ rows: [{ tel: '0612345678' }, { tel: '0687654321' }], next: null }), null);
    assert.equal(insp.columns[0].type, 'text', 'a column of numbers with a leading zero stays text');
});

test('under a date order an ISO date and time with a zone is read as written', () => {
    assert.deepEqual(coerceValue('datetime', '2026-01-10T10:00:00Z', { date: 'dmy' }), { value: '2026-01-10T10:00:00.000Z' });
    assert.deepEqual(coerceValue('date', '2026-01-10T10:00:00Z', { date: 'dmy' }), { value: '2026-01-10' });
    assert.deepEqual(coerceValue('datetime', '01/13/2026', { date: 'dmy' }), { bad: 'not a date and time' }, 'a value written month first stays refused');
});

test('a date day first, month first or year first, and only a real day', () => {
    assert.equal(parseDate('10-01-2026', 'dmy'), '2026-01-10');
    assert.equal(parseDate('1/10/2026', 'mdy'), '2026-01-10');
    assert.equal(parseDate('2026/01/10', 'ymd'), '2026-01-10');
    assert.equal(parseDate('31-02-2026', 'dmy'), null);
    assert.equal(parseDate('10-01-26', 'dmy'), null);
    assert.match(parseDateTime('10-01-2026 14:30', 'dmy'), /^2026-01-1\dT\d\d:30:00\.000Z$/);
});

test('a column proposes its format: year first and a day above 12 decide, otherwise the owner chooses', () => {
    assert.deepEqual(detectFormat(['10-01-2026', '25-01-2026']), { type: 'date', format: { date: 'dmy' } });
    assert.deepEqual(detectFormat(['01/25/2026']), { type: 'date', format: { date: 'mdy' } });
    assert.deepEqual(detectFormat(['2026/01/25']), { type: 'date', format: { date: 'ymd' } });
    assert.deepEqual(detectFormat(['10-01-2026', '11-02-2026']), { type: 'date', format: {}, ambiguous: true });
    assert.deepEqual(detectFormat(['6588,83', '1.234,50']), { type: 'number', format: { decimal: ',' } });
    assert.deepEqual(detectFormat(['1,234']), { type: 'number', format: {}, ambiguous: true });
    assert.equal(detectFormat(['ORD-1005', '12,5']), null);
});

test('a value is read under its column\'s format; without one as before', () => {
    assert.deepEqual(coerceValue('number', '6588,83', { decimal: ',' }), { value: 6588.83 });
    assert.deepEqual(coerceValue('number', '6588,83'), { bad: 'not a number' });
    assert.deepEqual(coerceValue('date', '10-01-2026', { date: 'dmy' }), { value: '2026-01-10' });
    assert.deepEqual(coerceValue('date', '2026-01-10', { date: 'dmy' }), { value: '2026-01-10' }, 'year first cannot be mistaken');
    assert.deepEqual(coerceValue('date', '10-01-2026'), { bad: 'not a date' });
    const fields = rawFieldsOf({ fields: [{ key: 'datum', type: 'date' }, { key: 'klant', type: 'text' }] }, { formats: { datum: { date: 'dmy' } } });
    assert.deepEqual(fields, [{ key: 'datum', type: 'date', format: { date: 'dmy' } }, { key: 'klant', type: 'text' }]);
});

test('the load block\'s formats name fields of the target, a date order and a decimal sign', () => {
    const keys = new Set(['datum', 'bedrag']);
    assert.deepEqual(formatsErrors({ datum: { date: 'dmy' }, bedrag: { decimal: ',' } }, keys, 'load.formats'), []);
    assert.equal(formatsErrors({ other: { date: 'dmy' } }, keys, 'load.formats').length, 1);
    assert.equal(formatsErrors({ datum: { date: 'dd-mm' } }, keys, 'load.formats').length, 1);
    assert.equal(formatsErrors({ bedrag: { decimal: ';', x: 1 } }, keys, 'load.formats').length, 2);
});

test('a Dutch CSV is inspected as a date and a number column, and its trial maps every row', async () => {
    const lines = ['ordernummer;datum;bedrag;status', ...Array.from({ length: 50 }, (_, i) => `ORD-${1001 + i};${String((i % 28) + 1).padStart(2, '0')}-01-2026;${6588 + i},83;open`)];
    const buffer = Buffer.from(lines.join('\n') + '\n', 'utf8');
    const read = () => fileReader(bulkCells(buffer, { attachmentId: 'att', format: 'csv', headerRow: 1, skipRows: 0 }), { headerRow: 1 });
    const insp = await inspectRead(read(), null);
    const col = (k) => insp.columns.find((c) => c.key === k);
    assert.equal(col('datum').type, 'date');
    assert.deepEqual(col('datum').format, { date: 'dmy' });
    assert.equal(col('bedrag').type, 'number');
    assert.deepEqual(col('bedrag').format, { decimal: ',' });
    const load = { key: ['ordernummer'], formats: { datum: col('datum').format, bedrag: col('bedrag').format } };
    const table = { fields: insp.columns.map((c) => ({ key: c.key, type: c.type })) };
    const trial = await trialRead(read(), rawFieldsOf(table, load), load, 0);
    assert.equal(trial.read, 50);
    assert.equal(trial.rows, 50, JSON.stringify(trial.rejects));
    assert.equal(trial.sample[0].datum, '2026-01-01');
    assert.equal(trial.sample[0].bedrag, 6588.83);
});
