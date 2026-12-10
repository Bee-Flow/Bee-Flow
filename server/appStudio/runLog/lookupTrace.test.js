'use strict';

/**
 * The lookup_table calls of an AI step in its run-log trace (lookupTrace.mts): the arguments and
 * the answer in short (no rows), the call count against the budget, the cap, and the bounds.
 *
 * Run: cd server && node --test appStudio/runLog/lookupTrace.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { askOf, gotOf, traceLookup, traceLookupRefused } = require('./lookupTrace.mts');
const { captureStep, MAX_TRACE_LOOKUPS } = require('./runTrace.mts');

test('the arguments in short: search, filters, sort, batch, aggregate, distinct', () => {
    assert.deepEqual(askOf({
        table: 'tbl_parts', search: 'VANTRO cable', filters: [{ field: 'brand', op: 'eq', value: 'VANTRO' }], match: 'any',
        sort: { field: 'price', dir: 'asc' }, fields: ['name', 'price'], limit: 5,
    }), {
        search: 'VANTRO cable', filters: ['brand eq "VANTRO"'], match: 'any', sort: 'price asc', fields: ['name', 'price'], limit: 5,
    });
    assert.deepEqual(askOf({ lookups: [{ search: 'TORVEL 16A' }, { filters: [{ field: 'code', op: 'isNull' }] }] }),
        { lookups: [{ search: 'TORVEL 16A' }, { filters: ['code isNull'] }] });
    assert.deepEqual(askOf({ aggregate: { op: 'sum', field: 'qty', group_by: ['brand'] }, distinct: 'brand' }),
        { distinct: 'brand', aggregate: 'sum(qty) by brand' });
    assert.equal(askOf({ search: 'x'.repeat(500) }).search.length, 121, 'long text is cut');
});

test('the answer in counts and notes, never its rows', () => {
    const got = gotOf({
        query: 'Parts', results: [{ name: 'VANTRO cable 3G2.5', price: 12 }], returned: 1, total: 40, total_capped: true, has_more: true,
        notes: ['Only part of the rows: 1 of 40.'],
    });
    assert.deepEqual(got, { returned: 1, total: 40, totalCapped: true, hasMore: true, notes: ['Only part of the rows: 1 of 40.'] });
    assert.ok(!JSON.stringify(got).includes('3G2.5'));
    assert.deepEqual(gotOf({ aggregate: { op: 'count', group_by: ['brand'], groups: [{ brand: 'TORVEL', value: 3 }], more: false } }), { groups: 1 });
    assert.deepEqual(gotOf({ aggregate: { op: 'count', value: 7 } }), { count: 7 });
    assert.deepEqual(gotOf({ error: 'lookup budget used', code: 'lookup_budget' }), { error: 'lookup budget used', code: 'lookup_budget' });
});

test('inside a step: calls are counted against the budget, the cap is kept, the events are bounded', async () => {
    const { trace } = await captureStep(async () => {
        for (let i = 0; i < MAX_TRACE_LOOKUPS + 3; i += 1) {
            traceLookup({ table: 'tbl_parts', args: { search: `TORVEL ${i}` }, output: { returned: 0, total: 0 }, ms: 4, maxCalls: 30, counted: true });
        }
        traceLookup({ table: 'tbl_other', args: {}, output: { error: 'not a table' }, ms: 1, maxCalls: 30, counted: false });
        traceLookupRefused(30);
    });
    assert.equal(trace.lookupCalls, MAX_TRACE_LOOKUPS + 3);
    assert.equal(trace.maxLookupCalls, 30);
    assert.equal(trace.lookupCapHit, true);
    assert.equal(trace.refusedLookups, 1);
    assert.equal(trace.events.filter((e) => e.type === 'lookup').length, MAX_TRACE_LOOKUPS);
    assert.equal(trace.omitted, 4, 'three counted calls and the uncounted one past the bound');
    assert.equal(trace.events.at(-1).type, 'lookup_refused');
    assert.ok(trace.stepMs >= 0);
});

test('outside a step nothing is recorded, and a step that looked nothing up has no trace', async () => {
    traceLookup({ table: 't', args: {}, output: {}, ms: 1, maxCalls: 8, counted: true });
    const { trace } = await captureStep(async () => 1);
    assert.equal(trace, null);
});
