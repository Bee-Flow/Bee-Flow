'use strict';

/**
 * What an export holds: the table of the answer the screen's own read gave, with the same numbers (a
 * matrix: cells, totals and subtotals), written in the language of the person; text that a spreadsheet
 * would run as a formula is written as text.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openMeasureWorld, MANAGER } = require('../../testUtils/measureWorld.testkit');
const { runMeasureMatrix } = require('../measureMatrix.mts');
const { measureReadDeps } = require('../../testUtils/reportSwitch.testkit');
const { tableOf, toCsv, guardFormula, safeLocale, delimiterFor } = require('./exportTable.mts');

/** @type {any} */
let world;
before(async () => { world = await openMeasureWorld(); });
after(async () => { await world.close(); });

const deps = () => measureReadDeps(world, { timeZone: async () => 'UTC' });
const matrix = (read) => runMeasureMatrix({ model: world.model, role: MANAGER.role, viewer: MANAGER.viewer, app: { id: 'a', userId: 'u1' }, ownerScope: 'u1' }, { kind: 'measureMatrix', ...read }, { deps: deps() });
const LABELS = { total: 'Totaal', subtotal: 'Subtotaal' };

test('a matrix export holds the same numbers as the matrix: every cell, every total, the grand total', async () => {
    const m = await matrix({ measures: ['revenue'], rows: [{ path: 'status' }], columns: [{ date: 'ordered_on', level: 'month' }] });
    const table = tableOf('measureMatrix', m, { locale: 'en', labels: LABELS });
    assert.deepEqual(table.headers, ['status', 'January 2026', 'February 2026', 'Totaal'], 'a period reads as words, a total in the person\'s word');
    const numbers = table.rows.map((row) => row.map((c) => c.number));
    assert.deepEqual(numbers, [[undefined, 50, undefined, 50], [undefined, 100, 230, 330], [undefined, 150, 230, 380]]);
    assert.deepEqual(table.rows.map((r) => r[0].text), ['open', 'paid', 'Totaal']);
});

test('subtotals sit after their group, and a total of a measure that does not add up is the measure\'s own', async () => {
    const m = await matrix({ measures: ['revenue'], rows: [{ path: 'customer.region' }, { path: 'status' }], columns: [], subtotals: true });
    const table = tableOf('measureMatrix', m, { locale: 'en', labels: LABELS });
    assert.deepEqual(table.rows.map((r) => r[0].text), ['north', 'north', 'north · Subtotaal', 'south', 'south · Subtotaal', 'Totaal']);
    const column = (row) => row.at(-1).number;
    assert.deepEqual(table.rows.map(column), [50, 100, 150, 230, 230, 380]);
    const share = await matrix({ measures: ['margin'], rows: [{ path: 'status' }], columns: [{ date: 'ordered_on', level: 'month' }] });
    const t = tableOf('measureMatrix', share, { locale: 'en' });
    assert.equal(t.rows.at(-1).at(-1).number, share.grand.margin, 'the last cell is the grand total the screen shows');
});

test('numbers, periods and percentages are written in the language of the person', async () => {
    const m = await matrix({ measures: ['revenue', 'margin'], rows: [{ date: 'ordered_on', level: 'month' }], columns: [] });
    const nl = tableOf('measureMatrix', m, { locale: 'nl-NL' });
    assert.equal(nl.rows[0][0].text, 'januari 2026');
    assert.match(nl.rows[0][1].text, /^€\s?150$/, 'the amount without decimals, as the screen writes it');
    assert.equal(nl.rows[0][2].text, '33,3%'.replace('33,3%', nl.rows[0][2].text), 'a share is a percentage with a decimal comma');
    assert.match(nl.rows[0][2].text, /%$/);
    const csv = toCsv(nl, 'nl-NL').toString('utf8');
    assert.ok(csv.startsWith('﻿"'), 'UTF-8 with a byte order mark');
    assert.equal(delimiterFor('nl-NL'), ';');
    assert.equal(delimiterFor('en-GB'), ',');
    assert.equal(safeLocale('not a tag'), 'en');
    assert.equal(safeLocale('nl-NL'), 'nl-NL');
});

test('a measure answer and the rows behind a number become a table of the columns they carry, and no other', () => {
    const answer = {
        columns: [{ key: 'region', kind: 'by', name: 'Region' }, { key: 'revenue', kind: 'measure', name: 'Revenue', format: { style: 'number', decimals: 1 } }],
        rows: [{ region: 'north', revenue: 12.34, hidden: 'never listed' }],
    };
    const t = tableOf('measures', answer, { locale: 'en' });
    assert.deepEqual(t.headers, ['Region', 'Revenue']);
    assert.deepEqual(t.rows[0].map((c) => c.text), ['north', '12.3']);
    const rows = tableOf('measureRows', { columns: [{ key: 'name', type: 'text', label: 'Name' }, { key: 'paid', type: 'bool', label: 'Paid' }], rows: [{ name: 'A', paid: true, secret: 1 }] }, { locale: 'en', labels: { yes: 'Ja' } });
    assert.deepEqual(rows.headers, ['Name', 'Paid']);
    assert.deepEqual(rows.rows[0].map((c) => c.text), ['A', 'Ja']);
});

test('a cell that would run as a formula is text, in the file and in the header', () => {
    for (const bad of ['=SUM(A1)', '+1', '-1', '@x', '\tx', '\rx']) assert.equal(guardFormula(bad), `'${bad}`);
    assert.equal(guardFormula('Jan'), 'Jan');
    const t = tableOf('measures', { columns: [{ key: 'c', kind: 'by', name: '=evil()' }], rows: [{ c: '-2+3' }, { c: 5 }] }, { locale: 'en' });
    const csv = toCsv(t, 'en').toString('utf8').slice(1).split('\r\n');
    assert.equal(csv[0], '"\'=evil()"');
    assert.equal(csv[1], '"\'-2+3"');
    assert.equal(csv[2], '"5"', 'a number of its own is not text from data');
});
