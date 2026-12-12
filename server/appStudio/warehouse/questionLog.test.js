'use strict';

/**
 * The question log: the shape of a question keeps table and column keys and the kind of each
 * condition, never a value (questionShape.mts); questions gather in memory and are written in one
 * batch, counted per app and shape, slow against the budget's target, with the cached ones apart
 * (questionLog.mts); the store adds batches up, keeps the newest durations, caps the shapes of an
 * app and prunes old shapes (stores/studioAppData/questionLog.mts), on Postgres (PGlite).
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/questionLog.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb } = require('../../testUtils/pgliteDb');
const { makeQuestionLogStore, QUESTION_LOG_DDL, percentile } = require('../../stores/studioAppData/questionLog.mts');
const { measureShapes, readShape, shapeHash } = require('./questionShape.mts');
const { recordQuestion, flushQuestionLog, setQuestionLogStore, timedQuestion } = require('./questionLog.mts');

const { pg, db } = pgliteDb();
const store = makeQuestionLogStore(db);

const ORDERS = {
    id: 'tbl_ord001', key: 'orders', name: 'Orders', layer: 'model',
    fields: [
        { id: 'f1', key: 'amount', type: 'number' }, { id: 'f2', key: 'status', type: 'text' },
        { id: 'f3', key: 'ordered_on', type: 'date' }, { id: 'f4', key: 'customer', type: 'relation', relation: { table: 'tbl_cus001' } },
        { id: 'f5', key: 'returned_at', type: 'date' },
    ],
};
const CUSTOMERS = { id: 'tbl_cus001', key: 'customers', layer: 'model', fields: [{ id: 'c1', key: 'region', type: 'text' }] };
const MODEL = {
    tables: [ORDERS, CUSTOMERS],
    measures: [
        { key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on' },
        { key: 'cost', table: 'orders', agg: { fn: 'sum', field: 'amount' } },
        { key: 'margin', calc: 'revenue - cost' },
    ],
};

const SECRET_VALUES = ['De Korenaar', 'north', 'paid', '2026-01-01', '4711', 'SO-7712'];

before(async () => {
    await pg.exec("CREATE TABLE studio_apps (id TEXT PRIMARY KEY); INSERT INTO studio_apps (id) VALUES ('app-1'), ('app-2')");
    for (const sql of QUESTION_LOG_DDL) await pg.exec(sql);
});
after(async () => { setQuestionLogStore(undefined); await pg.close(); });
beforeEach(async () => {
    setQuestionLogStore(store);
    await flushQuestionLog();
    await pg.exec('DELETE FROM studio_app_question_shapes; DELETE FROM studio_app_speed_decisions');
});

test('a measure question keeps its columns and the kind of each condition, never a value', () => {
    const query = {
        kind: 'measures', measures: ['margin'],
        by: [{ path: 'customer.region' }, { field: 'status' }],
        filters: [{ field: 'status', op: 'eq', value: 'paid' }, { path: 'customer.region', op: 'eq', value: 'north' }, { field: 'amount', op: 'gte', value: 4711 }, { field: 'returned_at', op: 'isNull' }],
        range: { from: '2026-01-01', to: 'SO-7712' },
    };
    const [shape, ...more] = measureShapes(MODEL, query);
    assert.equal(more.length, 0, 'one fact table: one shape (a calculation reads its parts)');
    assert.deepEqual(shape, {
        v: 1, kind: 'measure', table: 'tbl_ord001',
        filters: [{ col: 'amount', op: 'range' }, { col: 'ordered_on', op: 'range' }, { col: 'returned_at', op: 'null' }, { col: 'status', op: 'eq' }],
        group: ['status'], sort: [], join: ['customer'],
        // A range is compiled by the pipeline: no summary answers it (speedSummary.mts).
        pipeline: true,
    });
    const text = JSON.stringify(shape);
    for (const v of SECRET_VALUES) assert.equal(text.includes(v), false, `no value in the shape: ${v}`);
    // The same question with other values is the same shape.
    const other = measureShapes(MODEL, { ...query, filters: query.filters.map((f) => ({ ...f, value: 'something else' })) })[0];
    assert.equal(shapeHash(other), shapeHash(shape));
});

test('a read of a model table: filters, an "any" group as other, the sort of a list; other tables have no shape', () => {
    const shape = readShape(ORDERS, 'list', {
        filters: [{ field: 'customer', op: 'eq', value: 'De Korenaar' }, { any: [{ field: 'status', op: 'eq', value: 'paid' }, { field: 'amount', op: 'gt', value: 4711 }] }],
        sort: [{ field: 'ordered_on', dir: 'desc' }],
    });
    assert.deepEqual(shape.filters, [{ col: 'amount', op: 'other' }, { col: 'customer', op: 'eq' }, { col: 'status', op: 'other' }]);
    assert.deepEqual(shape.sort, ['ordered_on']);
    for (const v of SECRET_VALUES) assert.equal(JSON.stringify(shape).includes(v), false);
    assert.equal(readShape({ ...ORDERS, layer: undefined }, 'list', { filters: [] }), null, 'an app table is not logged');
    const agg = readShape(ORDERS, 'aggregate', { filters: [{ field: 'status', op: 'in', value: ['paid'] }], groupBy: [{ field: 'customer' }] });
    assert.deepEqual([agg.filters, agg.group, agg.sort], [[{ col: 'status', op: 'eq' }], ['customer'], []]);
});

test('questions gather per app and shape, the slow ones against the target, the cached apart; one batch writes them', async () => {
    process.env.STUDIO_QUESTION_TARGET_MS = '1000';
    process.env.STUDIO_QUESTION_LOG_FLUSH_MS = '600000';
    try {
        const shape = measureShapes(MODEL, { measures: ['revenue'], filters: [{ field: 'status', op: 'eq', value: 'paid' }] })[0];
        for (const ms of [200, 1500, 2500, 900]) recordQuestion({ appId: 'app-1', orgId: 'org-1', shape, ms, cached: false });
        recordQuestion({ appId: 'app-1', orgId: 'org-1', shape, ms: 0, cached: true });
        recordQuestion({ appId: 'app-1', orgId: 'org-1', shape, ms: 15000, cached: false, stopped: true });
        assert.equal((await store.shapesOf('app-1')).length, 0, 'nothing is written while the question runs');
        assert.equal(await flushQuestionLog(), 1, 'one shape, one row');
        const [row] = await store.shapesOf('app-1');
        assert.deepEqual([row.asked, row.cached, row.slow, row.stopped, row.timed], [6, 1, 3, 1, 5]);
        assert.equal(row.orgId, 'org-1');
        assert.equal(row.p50Ms, 1500);
        assert.equal(row.p95Ms, 15000);
        // A second batch adds up.
        recordQuestion({ appId: 'app-1', shape, ms: 3000, cached: false });
        await flushQuestionLog();
        const [again] = await store.shapesOf('app-1');
        assert.deepEqual([again.asked, again.slow, again.timed], [7, 4, 6]);
        assert.deepEqual([again.fromSummary, again.summaryId, again.behind], [0, null, 0]);
        // Which table answered: a summary, or the table while a summary was behind.
        recordQuestion({ appId: 'app-1', shape, ms: 40, cached: false, summary: 'tbl_sum001' });
        recordQuestion({ appId: 'app-1', shape, ms: 0, cached: true, summary: 'tbl_sum001' });
        recordQuestion({ appId: 'app-1', shape, ms: 2000, cached: false, behind: true });
        await flushQuestionLog();
        const [third] = await store.shapesOf('app-1');
        assert.deepEqual([third.asked, third.fromSummary, third.summaryId, third.behind], [10, 2, 'tbl_sum001', 1]);
        const raw = await pg.query('SELECT * FROM studio_app_question_shapes');
        for (const v of SECRET_VALUES) assert.equal(JSON.stringify(raw.rows).includes(v), false, `no value stored: ${v}`);
    } finally {
        delete process.env.STUDIO_QUESTION_TARGET_MS;
        delete process.env.STUDIO_QUESTION_LOG_FLUSH_MS;
    }
});

test('a target of 0 counts nothing as slow; a timed question that is stopped is counted as stopped', async () => {
    process.env.STUDIO_QUESTION_TARGET_MS = '0';
    try {
        const shape = readShape(ORDERS, 'list', { filters: [{ field: 'status', op: 'eq', value: 'x' }] });
        await timedQuestion({ appId: 'app-1', shapes: () => [shape] }, async () => 'rows');
        await assert.rejects(timedQuestion({ appId: 'app-1', shapes: () => [shape] }, async () => { throw Object.assign(new Error('cancel'), { code: '57014' }); }));
        await flushQuestionLog();
        const [row] = await store.shapesOf('app-1');
        assert.deepEqual([row.asked, row.slow, row.stopped], [2, 1, 1], 'only the stopped one is slow');
    } finally {
        delete process.env.STUDIO_QUESTION_TARGET_MS;
    }
});

test('the durations kept are the newest, a full app keeps no new shape, old shapes are pruned', async () => {
    const shape = readShape(ORDERS, 'list', { filters: [] });
    await store.addShapes([{ appId: 'app-2', orgId: null, shapeHash: 'h1', tableId: 'tbl_ord001', shape, asked: 150, cached: 0, slow: 0, stopped: 0, durations: Array.from({ length: 150 }, (_, i) => i) }]);
    const [row] = await store.shapesOf('app-2');
    assert.equal(row.timed, 100);
    assert.equal(row.p50Ms, 99, 'the oldest 50 went');
    assert.equal(await store.addShapes([{ appId: 'app-2', orgId: null, shapeHash: 'h2', tableId: 'tbl_ord001', shape, asked: 1, cached: 0, slow: 0, stopped: 0, durations: [1] }], { maxShapes: 1 }), 0);
    assert.equal(await store.addShapes([{ appId: 'app-2', orgId: null, shapeHash: 'h1', tableId: 'tbl_ord001', shape, asked: 1, cached: 0, slow: 0, stopped: 0, durations: [1] }], { maxShapes: 1 }), 1, 'a shape it keeps still counts');
    await store.putDecision({ appId: 'app-2', orgId: null, tableId: 'tbl_ord001', shapeHash: 'h1', decision: 'left', reason: 'rare', detail: {}, index: null, decidedBy: 'product', p50Before: null });
    await pg.exec("UPDATE studio_app_question_shapes SET last_seen = NOW() - INTERVAL '100 days'");
    assert.equal(await store.pruneBefore(new Date(Date.now() - 90 * 86_400_000)), 1);
    assert.equal((await store.shapesOf('app-2')).length, 0);
    assert.equal((await store.decisionsOf('app-2')).length, 0, 'what was left alone about it goes too');
    assert.equal(percentile([], 0.5), null);
});
