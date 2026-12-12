'use strict';
/**
 * The focus packet (focusPacket.mts) and the profile it carries (focusProfile.mts): what is in view
 * with its steps as short lines, counts and ranges only, a wide table cut with a note under the
 * cap; the profile read once per table state, a personal column's values never in it, and none for
 * a builder of the app or with the assistant in the query editor off.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/dataPack/focusPacket.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { renderFocusPacket } = require('./focusPacket.mts');
const { focusProfile, clearFocusProfiles } = require('./focusProfile.mts');
const { FOCUS_MAX_CHARS } = require('./dataTurnBudget.mts');
const { clientDesk, clientDeskDraft, wideModel, wideProfile } = require('./dataPack.testkit');

const STEP_CONTEXT = { dataView: 'tables', kind: 'recipeStep', tableId: 'tbl_inv', stepIndex: 2, stepKind: 'derive' };

const profile = () => ({
    rows: 8412, truncated: false,
    columns: [
        { key: 'invoice_no', type: 'text', filled: 8412, empty: 0, distinct: 8412, min: '2026-0001', max: '2026-8412', personal: null },
        { key: 'amount_excl', type: 'number', filled: 8400, empty: null, distinct: 6311, min: '12.4', max: '48210', personal: null },
        { key: 'customer_no', type: 'text', filled: 8375, empty: 37, distinct: 1012, min: '00012', max: 'A-9999', personal: 'subject' },
        { key: 'born_on', type: 'date', filled: 900, empty: null, distinct: 870, min: '1950-01-01', max: '2001-12-31', personal: 'subject' },
    ],
});

test('the packet names the table, its steps without values, and the step in view', () => {
    const text = renderFocusPacket({ view: 'table', context: STEP_CONTEXT, dataModel: clientDesk(), profile: profile() });
    const lines = text.split('\n');
    assert.equal(lines[0], 'IN VIEW data · table t1 Invoices [tbl_inv] · step s3 (derive)');
    assert.equal(lines[1], 'steps s1 from t4 · s2 filter status · s3 derive amount_excl · s4 join t2');
    assert.equal(text.includes('draft'), false, 'no filter value');
    assert.equal(text.includes('1 + vat_rate'), false, 'no formula');
    assert.match(text, /columns after s3 \(8,412 rows read; P: counts only\)/);
});

test('counts for every column, a range only for a number or date that is not personal', () => {
    const text = renderFocusPacket({ view: 'table', context: STEP_CONTEXT, dataModel: clientDesk(), profile: profile() });
    assert.match(text, /c7 amount_excl:number filled 8,400 · distinct 6,311 · 12\.4 to 48210/);
    assert.match(text, /c1 invoice_no:text filled 8,412 · distinct 8,412$/m);
    assert.match(text, /c3 customer_no:text P filled 8,375 · empty 37 · distinct 1,012$/m);
    assert.match(text, /born_on:date P filled 900 · distinct 870$/m);
    for (const value of ['2026-0001', '2026-8412', '00012', 'A-9999', '1950-01-01', '2001-12-31']) assert.equal(text.includes(value), false, value);
});

test('the focus packet stays under its cap for a wide table, with a note of what was left out', () => {
    const text = renderFocusPacket({ view: 'table', context: { dataView: 'tables', kind: 'recipeStep', tableId: 'tbl_wide' }, dataModel: wideModel(400), profile: wideProfile(400) });
    assert.ok(text.length <= FOCUS_MAX_CHARS, `${text.length} characters`);
    const note = text.split('\n').at(-1);
    const shown = text.split('\n').filter((l) => /^ {2}c\d+ /.test(l)).length;
    assert.equal(note, `  +${400 - shown} more columns: app_preview_recipe { tableId: "tbl_wide" } shows them`);
    assert.ok(shown >= 5, `${shown} columns shown`);
    // A smaller cap cuts sooner and still says so.
    const small = renderFocusPacket({ view: 'table', context: { dataView: 'tables', kind: 'recipeStep', tableId: 'tbl_wide' }, dataModel: wideModel(400), profile: wideProfile(400), maxChars: 400 });
    assert.ok(small.length <= 400, `${small.length} characters`);
    assert.match(small, /more columns/);
});

test('other views: a measure, a source, or only the view', () => {
    assert.equal(renderFocusPacket({ view: 'measures', context: { dataView: 'models', measureId: 'msr_rev' }, dataModel: clientDesk() }), 'IN VIEW data · measures · measure m1 Revenue [revenue]');
    assert.equal(renderFocusPacket({ view: 'sources', context: { dataView: 'sources', sourceId: 'conn_file' }, dataModel: clientDesk() }), 'IN VIEW data · sources · source [conn_file]');
    assert.equal(renderFocusPacket({ view: 'links', context: { dataView: 'map' }, dataModel: clientDesk() }), 'IN VIEW data · links');
    // An app table without a profile: its column count, the digest has the columns.
    assert.match(renderFocusPacket({ view: 'table', context: { dataView: 'tables', tableId: 'tbl_cus' }, dataModel: clientDesk() }), /t2 Customers \[tbl_cus\]\n5 columns: the digest lists them/);
});

test('the profile is read once per table state, without a personal value, and only for the owner with the assistant on', async () => {
    clearFocusProfiles();
    let reads = 0;
    const deps = {
        now: () => 1_000,
        read: async (_draft, input) => {
            reads += 1;
            assert.deepEqual(input, { tableId: 'tbl_inv', steps: clientDesk().tables[0].recipe.steps, upTo: 2 });
            return { ...profile(), index: 2, errors: [], cap: 100000, leftOut: 0, columns: profile().columns.map((c) => ({ ...c, rows: 8412, top: [{ value: 'x', count: 1 }] })) };
        },
    };
    const draft = clientDeskDraft();
    const got = await focusProfile(draft, { tableId: 'tbl_inv', stepIndex: 2, recipeOn: true }, deps);
    assert.equal(reads, 1);
    const personal = got.columns.find((c) => c.key === 'customer_no');
    assert.equal(personal.min, null);
    assert.equal(personal.max, null);
    assert.equal('top' in personal, false);
    assert.equal(await focusProfile(draft, { tableId: 'tbl_inv', stepIndex: 2, recipeOn: true }, deps), got, 'kept while nothing changed');
    assert.equal(reads, 1);
    await focusProfile(clientDeskDraft({ tbl_inv: 9000 }), { tableId: 'tbl_inv', stepIndex: 2, recipeOn: true }, deps);
    assert.equal(reads, 2, 'new rows: read again');
    // A column marked personal since: its range of before is not kept.
    const marked = clientDeskDraft();
    marked.dataModel.tables.find((t) => t.id === 'tbl_raw').subjectFields = ['invoice_date'];
    await focusProfile(marked, { tableId: 'tbl_inv', stepIndex: 2, recipeOn: true }, deps);
    assert.equal(reads, 3, 'a personal mark: read again');
    assert.equal(await focusProfile(draft, { tableId: 'tbl_inv', stepIndex: 2, recipeOn: false }, deps), null, 'assistant in the query editor off');
    assert.equal(await focusProfile({ ...draft, buildRole: 'builder' }, { tableId: 'tbl_inv', stepIndex: 2, recipeOn: true }, deps), null, 'a builder of the app');
    assert.equal(await focusProfile(draft, { tableId: 'tbl_cus', recipeOn: true }, deps), null, 'an app table has no steps');
    const failing = { now: () => 1_000, read: async () => { throw new Error('down'); } };
    clearFocusProfiles();
    assert.equal(await focusProfile(draft, { tableId: 'tbl_inv', recipeOn: true }, failing), null, 'best effort');
});
