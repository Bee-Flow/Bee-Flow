'use strict';

/**
 * The rules of learned indexes (speedLearn.mts decideShape): an index for a slow, frequent, selective
 * question in the right composite order (equality first, the most selective first, then one range),
 * partial when the question asks for empty rows; and none, each with its reason, for a small table, a
 * column with few values, a rare question, a question that reads most of the table, one an index
 * already serves; a proposal past the per-table limit or on a very large table.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/speedLearn.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { decideShape, learnedIndexName, isSticky } = require('./speedLearn.mts');

const LIMITS = { minMisses: 3, minRows: 50_000, minDistinct: 20, maxPerTable: 5, autoMaxRows: 10_000_000, unusedDays: 30 };
const ROWS = 2_000_000;
const STATS = new Map([
    ['customer', { distinct: 5000, nullShare: 0 }],
    ['product', { distinct: 800, nullShare: 0 }],
    ['status', { distinct: 3, nullShare: 0 }],
    ['ordered_on', { distinct: 1500, nullShare: 0 }],
    ['returned_at', { distinct: 300, nullShare: 0.98 }],
    ['country', { distinct: 40, nullShare: 0 }],
]);

const shape = (s, counts = {}) => ({
    shapeHash: 'h', appId: 'a', orgId: null, tableId: 'tbl_lines', asked: 40, cached: 0, slow: 12, stopped: 0, timed: 28, p50Ms: 2100, p95Ms: 4800,
    firstSeen: null, lastSeen: null, ...counts,
    shape: { v: 1, kind: 'measure', table: 'tbl_lines', filters: [], group: [], sort: [], join: [], ...s },
});
const decide = (s, o = {}) => decideShape({ shape: s, tableRows: ROWS, stats: STATS, existing: [], learnedOnTable: 0, limits: LIMITS, ...o });

test('a slow, frequent, selective question gets an index: equality first, most selective first, then the range', () => {
    const v = decide(shape({ filters: [{ col: 'ordered_on', op: 'range' }, { col: 'product', op: 'eq' }], join: ['customer'] }));
    assert.equal(v.decision, 'learned');
    assert.equal(v.reason, 'slow_frequent');
    assert.deepEqual(v.index, { columns: ['customer', 'product', 'ordered_on'] });
    assert.deepEqual(v.detail, { asked: 40, slow: 12, p50Ms: 2100 });
});

test('a question that always asks for the filled rows gets a partial index over those rows', () => {
    const v = decide(shape({ filters: [{ col: 'returned_at', op: 'notnull' }, { col: 'customer', op: 'eq' }] }));
    assert.equal(v.decision, 'learned');
    assert.deepEqual(v.index, { columns: ['customer'], where: { col: 'returned_at', op: 'notnull' } });
    assert.match(learnedIndexName('tbl_lines', v.index), /^ixl_tbl_lines_[0-9a-f]{10}$/);
});

test('left alone, each with its reason: a small table, few values, a rare question, most of the table, already served', () => {
    const selective = shape({ filters: [{ col: 'customer', op: 'eq' }] });
    assert.deepEqual(decide(selective, { tableRows: 2310 }), { decision: 'left', reason: 'small_table', index: null, detail: { rows: 2310 } });

    const status = decide(shape({ filters: [{ col: 'status', op: 'eq' }] }));
    assert.deepEqual([status.decision, status.reason, status.detail], ['left', 'few_values', { column: 'status', distinct: 3 }]);

    const rare = decide(shape({ filters: [{ col: 'customer', op: 'eq' }] }, { asked: 2, slow: 2 }));
    assert.deepEqual([rare.decision, rare.reason, rare.detail.asked], ['left', 'rare', 2]);

    assert.equal(decide(shape({ group: ['product'] })).reason, 'reads_most', 'no condition an index serves');
    assert.equal(decide(shape({ filters: [{ col: 'status', op: 'other' }] })).reason, 'reads_most');
    assert.equal(decide(shape({ filters: [{ col: 'ordered_on', op: 'range' }] })).reason, 'reads_most', 'a range alone keeps too much');

    const served = decide(selective, { existing: [{ columns: ['customer', 'ordered_on'] }] });
    assert.deepEqual([served.decision, served.reason], ['left', 'covered']);

    const unknown = decide(shape({ filters: [{ col: 'region', op: 'eq' }] }));
    assert.deepEqual([unknown.decision, unknown.reason], ['left', 'no_statistics']);
});

test('a larger change becomes a proposal: past the per-table limit, or on a very large table', () => {
    const s = shape({ filters: [{ col: 'customer', op: 'eq' }] });
    const full = decide(s, { learnedOnTable: 5 });
    assert.deepEqual([full.decision, full.reason, full.index], ['proposed', 'over_limit', { columns: ['customer'] }]);
    const huge = decide(s, { tableRows: 40_000_000 });
    assert.deepEqual([huge.decision, huge.reason], ['proposed', 'large_table']);
});

test('what a person decided, and an index that did not help, is never decided again', () => {
    const base = { appId: 'a', orgId: null, tableId: 't', shapeHash: 'h', detail: null, index: null, decidedBy: 'person', p50Before: null, p50After: null, builtAt: null, decidedAt: null };
    assert.equal(isSticky({ ...base, decision: 'removed', reason: 'slow_frequent' }), true);
    assert.equal(isSticky({ ...base, decision: 'dismissed', reason: 'over_limit' }), true);
    assert.equal(isSticky({ ...base, decision: 'left', reason: 'no_gain' }), true);
    assert.equal(isSticky({ ...base, decision: 'left', reason: 'rare' }), false, 'a rare question may become frequent');
});
