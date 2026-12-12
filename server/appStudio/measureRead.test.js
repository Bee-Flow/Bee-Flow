'use strict';

/**
 * A measure read on Postgres (PGlite): the answer, the cache per viewer scope and per data
 * version, the byte budget, and the engine gate.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openCachedMeasureWorld, MANAGER, MEMBER } = require('../testUtils/measureWorld.testkit');
const { runMeasureRead } = require('./measureRead.mts');
const { usePglitePool } = require('../testUtils/pglitePool');

const cachePg = usePglitePool();

/** @type {any} */
let world;
/** @type {any} */
let cache;
const versions = { orders: 1, staff: 1, customers: 1, countries: 1 };
const statements = [];

before(async () => { ({ world, cache } = await openCachedMeasureWorld(cachePg.pg)); });
after(async () => { await world.close(); await cachePg.close(); });

const deps = (over = {}) => ({
    assertEngine: async () => {},
    query: async (_scope, _app, sql, params, opts) => { statements.push(opts.kind); return world.engine.query(sql, params); },
    dataVersions: async () => ({ ...versions }),
    cache,
    now: () => new Date('2026-12-10T12:00:00Z'),
    timeZone: async () => 'Europe/Amsterdam',
    ...over,
});
const ctxFor = (who) => ({ model: world.model, role: who.role, viewer: who.viewer, app: { id: 'app-1', userId: 'u1' }, ownerScope: 'u1' });
const read = (who, query, opts = {}) => runMeasureRead(ctxFor(who), { kind: 'measures', ...query }, { deps: deps(), ...opts });

test('the answer: rows, columns with their format, when it was computed; the statement runs as a measure', async () => {
    const out = await read(MANAGER, { measures: ['revenue', 'margin'], by: [{ date: 'ordered_on', level: 'month' }] });
    assert.deepEqual(out.rows, [{ ordered_on_month: '2026-01', revenue: 150, margin: 0.6 }, { ordered_on_month: '2026-02', revenue: 230, margin: 0.43478260869565216 }]);
    assert.deepEqual(out.columns.map((c) => c.key), ['ordered_on_month', 'revenue', 'margin']);
    assert.deepEqual(out.columns[1].format, { style: 'currency', currency: 'EUR' });
    assert.equal(out.asOf, '2026-12-10T12:00:00.000Z');
    assert.equal(out.cached, false);
    assert.equal(statements.at(-1), 'measure');
    assert.equal((await read(MANAGER, { measures: ['revenue', 'margin'], by: [{ date: 'ordered_on', level: 'month' }] })).cached, true);
});

test('two viewer scopes never share an answer; one scope does', async () => {
    const q = { measures: ['revenue', 'staff_count', 'salary_total'].slice(0, 1) };
    await read(MANAGER, q);
    assert.equal((await read(MANAGER, q)).cached, true);
    assert.equal((await read(MEMBER, q)).cached, false, 'the member reads under another predicate');
    assert.equal((await read({ role: 'member', viewer: { id: 'u4' } }, q)).cached, true, 'another member with the same predicate shares it');
    const staff = await read(MEMBER, { measures: ['salary_total', 'staff_count'] });
    assert.deepEqual([staff.rows, staff.omitted], [[{ staff_count: 2 }], ['salary_total']]);
});

test('the zone the read runs in is part of the key: after the zone of the app changes, no answer of the old days is served', async () => {
    // Without a calendar the zone is the app's format zone; it changed and the cache answered the
    // day buckets of the old zone until its entry ran out.
    const q = { measures: ['order_count'], by: [{ date: 'ordered_on', level: 'day' }] };
    await read(MANAGER, q);
    assert.equal((await read(MANAGER, q)).cached, true);
    const inTokyo = await runMeasureRead(ctxFor(MANAGER), { kind: 'measures', ...q }, { deps: deps({ timeZone: async () => 'Asia/Tokyo' }) });
    assert.equal(inTokyo.cached, false, 'another zone, another entry');
    assert.equal((await runMeasureRead(ctxFor(MANAGER), { kind: 'measures', ...q }, { deps: deps({ timeZone: async () => 'Asia/Tokyo' }) })).cached, true);
});

test('a write to a table it reads makes the answer stale; refresh computes it again', async () => {
    const q = { measures: ['order_count'] };
    await read(MANAGER, q);
    assert.equal((await read(MANAGER, q)).cached, true);
    versions.orders += 1;
    assert.equal((await read(MANAGER, q)).cached, false);
    assert.equal((await read(MANAGER, q, { refresh: true })).cached, false);
});

test('the limit cuts the answer and says so; an answer over the byte budget is not kept', async () => {
    const cut = await read(MANAGER, { measures: ['revenue'], by: [{ field: 'status' }], limit: 1 });
    assert.deepEqual([cut.rows.length, cut.truncated], [1, true]);
    process.env.STUDIO_MEASURE_CACHE_MAX_BYTES_PER_APP = '10';
    try {
        await read(MANAGER, { measures: ['net'] });
        assert.equal((await read(MANAGER, { measures: ['net'] })).cached, false);
        assert.ok(await cache.bytesOf('app-1') <= 10);
    } finally { delete process.env.STUDIO_MEASURE_CACHE_MAX_BYTES_PER_APP; }
});

test('a write drops the app\'s expired answers; under the budget no other answer goes', async () => {
    const key = (hash) => ({ appId: 'app-1', queryHash: hash, viewerScopeKey: 'scope' });
    await cache.put(key('expired'), 'v', { rows: [] }, { maxBytes: Infinity });
    await cache.put(key('fresh'), 'v', { rows: [] }, { maxBytes: Infinity });
    await cachePg.pg.query("UPDATE studio_app_measure_cache SET computed_at = NOW() - interval '1 hour' WHERE query_hash = 'expired'");
    await cache.put(key('new'), 'v', { rows: [] }, { maxBytes: 1e6, maxAgeSeconds: 60 });
    const { rows } = await cachePg.pg.query("SELECT query_hash FROM studio_app_measure_cache WHERE viewer_scope_key = 'scope' ORDER BY query_hash");
    assert.deepEqual(rows.map((r) => r.query_hash), ['fresh', 'new']);
});

test('a value the database cannot compute with is a 422 with a fixed sentence, never the database\'s text', async () => {
    const dbError = Object.assign(new Error('invalid input syntax for type numeric: "secret"'), { code: '22P02' });
    const err = await runMeasureRead(ctxFor(MANAGER), { measures: ['revenue'] }, { deps: deps({ cache: null, query: async () => { throw dbError; } }) }).catch((e) => e);
    assert.equal(err.status, 422);
    assert.doesNotMatch(err.message, /secret/);
});

test('an app whose data is not on Postgres is refused before anything is compiled', async () => {
    const refusal = Object.assign(new Error('move the data'), { status: 409, code: 'engine_pg_required' });
    await assert.rejects(runMeasureRead(ctxFor(MANAGER), { measures: ['nope'] }, { deps: deps({ assertEngine: async () => { throw refusal; } }) }), refusal);
});

test('a chart or stat binding, the AI step\'s lookup and the builder\'s query give the same numbers', async () => {
    const { lookup } = require('../core/dataEngine/tableLookup.mts');
    const { applyQueryMeasures } = require('./builderTools/measureTools.mts');
    const query = { measures: ['revenue', 'margin'], by: [{ date: 'ordered_on', level: 'month' }] };
    const binding = await read(MANAGER, query);
    const target = { measures: { keys: ['revenue', 'margin'], read: (q) => runMeasureRead(ctxFor(MANAGER), q, { deps: deps() }) } };
    const ai = await lookup(target, { table: 'orders', measures: query }, {});
    const owner = await applyQueryMeasures({ appId: 'app-1', userId: 'u1', dataModel: world.model }, query,
        { read: (ctx, q) => runMeasureRead(ctx, q, { deps: deps() }), persist: null, audit: null });
    assert.deepEqual(ai.output.rows, binding.rows);
    assert.deepEqual(owner.rows, binding.rows);
    const refused = await lookup(target, { measures: { measures: ['nope'] } }, {});
    assert.match(refused.output.error, /unknown measure: nope/);
    assert.match((await lookup({}, { measures: { measures: ['revenue'] } }, {})).output.error, /no measures/);
});

test('erasing a person drops every cached answer of the app (the erase register names the cache)', async () => {
    const { eraseKeysIn, registeredCopies } = require('./warehouse/erase.mts');
    const entry = registeredCopies().find((c) => c.name === 'measure_cache');
    assert.deepEqual([entry.where, entry.personal], ['core', true]);
    await cache.put({ appId: 'app-1', queryHash: 'erase', viewerScopeKey: 'scope' }, 'v', { rows: [{ n: 1 }] }, { maxBytes: Infinity });
    const run = async () => ({ rows: [], changes: 0 });
    await eraseKeysIn(run, { id: 'tbl_raw001', key: 'orders_raw' }, ['k1']);
    assert.ok(await cache.bytesOf('app-1') > 0, 'without the app named, nothing of the core database is touched');
    await eraseKeysIn(run, { id: 'tbl_raw001', key: 'orders_raw', appId: 'app-1' }, ['k1']);
    assert.equal(await cache.bytesOf('app-1'), 0);

    // The erase the owner asks for (a key, or a person by subject) names the app.
    const { eraseFromTable } = require('./warehouse/warehouseService.mts');
    await cache.put({ appId: 'app-1', queryHash: 'erase-table', viewerScopeKey: 'scope' }, 'v', { rows: [{ n: 2 }] }, { maxBytes: Infinity });
    const model = { tables: [{ id: 'tbl_raw001', key: 'orders_raw', layer: 'raw', fields: [] }] };
    await eraseFromTable({ id: 'app-1', userId: 'u1', organizationId: 'o1' }, 'tbl_raw001', { keys: ['k1'] }, 'u1', {
        getModel: async () => model, transaction: async (_app, fn) => fn(run), afterErase: async () => {}, audit: async () => {},
    });
    assert.equal(await cache.bytesOf('app-1'), 0, 'eraseFromTable drops the app\'s cached answers');
});

test('a calendar whose table is not built yet: the read queues its build and answers 409 calendar_building', async () => {
    const queued = [];
    const model = { ...world.model, calendar: { timeZone: 'UTC', firstYear: 2025, lastYear: 2027 } };
    const ctx = { ...ctxFor(MANAGER), model, orgId: 'o1' };
    const err = await runMeasureRead(ctx, { kind: 'measures', measures: ['revenue'], by: [{ date: 'ordered_on', level: 'month' }] },
        { deps: deps({ cache: null, queueCalendar: async (input) => { queued.push(input); } }) }).catch((e) => e);
    assert.equal(err.status, 409);
    assert.equal(err.code, 'calendar_building');
    assert.equal(err.safe, true);
    assert.deepEqual(queued, [{ appId: 'app-1', orgId: 'o1', trigger: 'measure_read' }]);
});

test('a calendar table built from other settings: the read queues a build and answers 409, never the old table\'s keys', async () => {
    const queued = [];
    const cal = { timeZone: 'UTC', firstYear: 2025, lastYear: 2027 };
    const built = { ...world.model, calendar: cal };
    const changed = { ...world.model, calendar: { ...cal, fiscalYearStartMonth: 4 } };
    const query = { kind: 'measures', measures: ['revenue'], by: [{ date: 'ordered_on', level: 'fiscalYear', as: 'fy' }] };
    // No orgId on the read: the job counts against the app's organisation.
    const readAs = (model) => runMeasureRead({ ...ctxFor(MANAGER), model, app: { id: 'app-1', userId: 'u1', organizationId: 'o9' } }, query,
        { deps: deps({ queueCalendar: async (input) => { queued.push(input); } }) });
    await world.buildCalendar(built);
    try {
        assert.deepEqual((await readAs(built)).rows, [{ fy: 'FY2026', revenue: 380 }]);
        const err = await readAs(changed).catch((e) => e);
        assert.deepEqual([err.status, err.code], [409, 'calendar_building']);
        assert.deepEqual(queued, [{ appId: 'app-1', orgId: 'o9', trigger: 'measure_read' }]);
        await world.buildCalendar(changed);
        assert.deepEqual((await readAs(changed)).rows, [{ fy: 'FY2025', revenue: 380 }]);
        assert.equal((await readAs(changed)).cached, true);
    } finally { await world.engine.exec('DROP TABLE IF EXISTS "_bf_calendar"'); }
});

test('every read of a model table goes in the question log by its shape, with its time; a cached answer is counted apart', async () => {
    const logged = [];
    const asModel = (table) => (table.key === 'orders' ? { ...table, layer: 'model' } : table);
    const model = { ...world.model, tables: world.model.tables.map(asModel) };
    const ctx = { ...ctxFor(MANAGER), model, orgId: 'o1' };
    const q = { kind: 'measures', measures: ['order_count'], by: [{ field: 'status' }], filters: [{ field: 'status', op: 'eq', value: 'paid' }] };
    const d = deps({ logQuestion: (rec) => logged.push(rec) });
    await runMeasureRead(ctx, q, { deps: d });
    await runMeasureRead(ctx, q, { deps: d });
    assert.equal(logged.length, 2);
    assert.deepEqual(logged.map((r) => r.cached), [false, true]);
    assert.ok(logged[0].ms >= 0 && logged[1].ms === 0);
    assert.deepEqual([logged[0].appId, logged[0].orgId], ['app-1', 'o1']);
    assert.equal(logged[0].shape.kind, 'measure');
    assert.deepEqual(logged[0].shape.filters, [{ col: 'status', op: 'eq' }]);
    assert.deepEqual(logged[0].shape.group, ['status']);
    assert.equal(JSON.stringify(logged).includes('paid'), false, 'no value of a condition is kept');
});
