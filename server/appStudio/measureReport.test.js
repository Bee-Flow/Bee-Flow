'use strict';

/**
 * A screen as a report (PGlite): the filters of the screen's context follow into a measure query
 * where the query can follow them and are reported where it cannot; the values a dimension filter
 * lists and the rows behind a number are read under the viewer's access; nothing a viewer may not
 * read comes back, and a filter value is never SQL.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openCachedMeasureWorld, openMeasureWorld, measureModel, MANAGER, MEMBER, OWNER, ROWS } = require('../testUtils/measureWorld.testkit');
const { runMeasureRead } = require('./measureRead.mts');
const { runMeasureValues, runMeasureRows } = require('./measureReport.mts');
const { usePglitePool } = require('../testUtils/pglitePool');

const cachePg = usePglitePool();

/** @type {any} */
let world;
/** @type {any} */
let cache;

before(async () => { ({ world, cache } = await openCachedMeasureWorld(cachePg.pg)); });
after(async () => { await world.close(); await cachePg.close(); });

const depsFor = (w, over = {}) => ({
    assertEngine: async () => {},
    query: async (_scope, _app, sql, params) => w.engine.query(sql, params),
    dataVersions: async () => ({ orders: 1, staff: 1, customers: 1, countries: 1 }),
    cache: null,
    now: () => new Date('2026-12-10T12:00:00Z'),
    timeZone: async () => 'Europe/Amsterdam',
    ...over,
});
const ctxFor = (w, who) => ({ model: w.model, role: who.role, viewer: who.viewer, app: { id: 'app-1', userId: 'u1' }, ownerScope: 'u1' });
const read = (who, query, over = {}, w = world) => runMeasureRead(ctxFor(w, who), { kind: 'measures', ...query }, { deps: depsFor(w, over) });
const rowsOf = (who, request, w = world) => runMeasureRows(ctxFor(w, who), request, { deps: depsFor(w) });
const valuesOf = (who, request, w = world) => runMeasureValues(ctxFor(w, who), request, { deps: depsFor(w) });

test('a filter of the context narrows the query; one of the query\'s own filters stays', async () => {
    const all = await read(MANAGER, { measures: ['revenue'] });
    assert.equal(all.rows[0].revenue, 380);
    const north = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'Region', path: 'customer.region', op: 'eq', value: 'north' }] });
    assert.equal(north.rows[0].revenue, 150);
    assert.deepEqual(north.contextSkipped, []);
    const both = await read(MANAGER, {
        measures: ['revenue'], filters: [{ field: 'status', op: 'eq', value: 'paid' }],
        context: [{ name: 'Region', path: 'customer.region', op: 'in', value: ['north'] }],
    });
    assert.equal(both.rows[0].revenue, 100);
});

test('a query that cannot follow a filter says so by its name and is not narrowed by it', async () => {
    const answer = await read(MANAGER, { measures: ['staff_count'], context: [{ name: 'Region', path: 'customer.region', op: 'eq', value: 'north' }] });
    assert.equal(answer.rows[0].staff_count, 2);
    assert.deepEqual(answer.contextSkipped, ['Region']);
    // Without a context the answer says nothing about it.
    assert.equal('contextSkipped' in await read(MANAGER, { measures: ['staff_count'] }), false);
});

test('a field hidden from the viewer\'s role is not followed and its name is all that is said', async () => {
    const ctx = [{ name: 'Salary', path: 'salary', op: 'gte', value: 3500 }];
    const manager = await read(MANAGER, { measures: ['staff_count'], context: ctx });
    assert.deepEqual([manager.rows[0].staff_count, manager.contextSkipped], [1, []]);
    const member = await read(MEMBER, { measures: ['staff_count'], context: ctx });
    assert.deepEqual([member.rows[0].staff_count, member.contextSkipped], [2, ['Salary']]);
});

test('a filter value is data: text that looks like SQL is a value, and a value the field cannot hold is skipped', async () => {
    const odd = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'Region', path: 'customer.region', op: 'eq', value: "x' OR 1=1 --" }] });
    assert.deepEqual([odd.rows[0].revenue, odd.contextSkipped], [null, []]);
    const bad = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'Amount', path: 'amount', op: 'gt', value: 'many' }] });
    assert.deepEqual([bad.rows[0].revenue, bad.contextSkipped], [380, ['Amount']]);
    const op = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'x', path: 'status', op: 'drop table', value: 1 }] });
    assert.deepEqual([op.rows[0].revenue, op.contextSkipped], [380, ['x']], 'an op outside the closed list is not followed');
    await assert.rejects(read(MANAGER, { measures: ['revenue'], context: ['status = 1'] }), /each filter of the context is an object/);
    const named = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'x', path: 'customer; DROP TABLE orders', op: 'eq', value: 1 }] });
    assert.deepEqual([named.rows[0].revenue, named.contextSkipped], [380, ['x']], 'a name is looked up in the model, never put in a statement');
    assert.equal((await read(MANAGER, { measures: ['order_count'] })).rows[0].order_count, 4, 'the table is untouched');
});

test('a range of days, a relative range and a period filter the date field; the day after the range is out', async () => {
    const january = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'Period', path: 'ordered_on', op: 'between', from: '2026-01-01', to: '2026-01-20' }] });
    assert.equal(january.rows[0].revenue, 150, 'the last day counts');
    const feb = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'Month', date: 'ordered_on', level: 'month', value: '2026-02' }] });
    assert.equal(feb.rows[0].revenue, 230);
    const open = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'Since', path: 'ordered_on', op: 'between', from: '2026-02-01' }] });
    assert.equal(open.rows[0].revenue, 230);
    const lastYear = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'Relative', path: 'ordered_on', relative: 'lastYear' }] }, { now: () => new Date('2027-03-01T12:00:00Z') });
    assert.equal(lastYear.rows[0].revenue, 380);
    const thisYear = await read(MANAGER, { measures: ['revenue'], context: [{ name: 'Relative', path: 'ordered_on', relative: 'thisYear' }] }, { now: () => new Date('2027-03-01T12:00:00Z') });
    assert.equal(thisYear.rows[0].revenue, null, 'a relative range reads the app\'s today');
});

test('the cache key holds the filter values and the viewer scope', async () => {
    const q = (value) => ({ measures: ['revenue'], context: [{ name: 'Region', path: 'customer.region', op: 'eq', value }] });
    const d = { cache };
    const a = await read(MANAGER, q('north'), d);
    assert.equal(a.cached, false);
    assert.equal((await read(MANAGER, q('north'), d)).cached, true);
    const b = await read(MANAGER, q('south'), d);
    assert.deepEqual([b.cached, b.rows[0].revenue], [false, 230], 'another value is another question');
    assert.equal((await read(MEMBER, q('north'), d)).cached, false, 'another viewer scope never shares it');
    assert.equal((await read(MANAGER, { measures: ['revenue'] }, d)).cached, false, 'no filter is another question than a filter');
});

test('a dimension filter lists the values the viewer may read, sorted, each once', async () => {
    assert.deepEqual((await valuesOf(MANAGER, { measure: 'revenue', path: 'customer.region' })).values, ['north', 'south']);
    assert.deepEqual((await valuesOf(MEMBER, { measure: 'revenue', path: 'customer.region' })).values, [], 'the member reads no customer');
    assert.deepEqual((await valuesOf(MEMBER, { measure: 'revenue', path: 'status' })).values, ['open', 'paid']);
    assert.deepEqual((await valuesOf(MANAGER, { measure: 'revenue', path: 'status', search: 'PA' })).values, ['paid']);
    assert.deepEqual((await valuesOf(MANAGER, { measure: 'revenue', path: 'customer.region', context: [{ name: 'Status', path: 'status', op: 'eq', value: 'open' }] })).values, ['north']);
    assert.deepEqual((await valuesOf(MEMBER, { measure: 'salary_total', path: 'name' })).values, [], 'a measure the viewer may not see lists nothing');
    await assert.rejects(valuesOf(MEMBER, { measure: 'staff_count', path: 'salary' }), /salary/, 'a field hidden from the role is refused like any split');
});

test('the number of values listed is a setting; 0 lifts it', async () => {
    const was = process.env.STUDIO_REPORT_MAX_FILTER_VALUES;
    try {
        process.env.STUDIO_REPORT_MAX_FILTER_VALUES = '1';
        const out = await valuesOf(MANAGER, { measure: 'revenue', path: 'status' });
        assert.deepEqual([out.values, out.truncated], [['open'], true]);
        const search = (text) => valuesOf(MANAGER, { measure: 'revenue', path: 'status', search: text });
        assert.deepEqual((await search('Ai')).values, ['paid']);
        assert.deepEqual((await search('%')).values, []);
        assert.deepEqual((await search('_')).values, []);
        assert.deepEqual((await valuesOf(MEMBER, { measure: 'revenue', path: 'customer.region', search: 'south' })).values, []);
        await assert.rejects(search('x'.repeat(1001)), /1000/);
        process.env.STUDIO_REPORT_MAX_FILTER_VALUES = '0';
        assert.equal((await valuesOf(MANAGER, { measure: 'revenue', path: 'status' })).truncated, false);
    } finally { if (was === undefined) delete process.env.STUDIO_REPORT_MAX_FILTER_VALUES; else process.env.STUDIO_REPORT_MAX_FILTER_VALUES = was; }
});

test('the rows behind a number are exactly the rows it counted', async () => {
    const total = await rowsOf(MANAGER, { measure: 'revenue' });
    assert.equal(total.total, 4);
    assert.equal(total.rows.reduce((s, r) => s + r.amount, 0), (await read(MANAGER, { measures: ['revenue'] })).rows[0].revenue);
    const paid = await rowsOf(MANAGER, { measure: 'paid_revenue' });
    assert.deepEqual(paid.rows.map((r) => r.status), ['paid', 'paid', 'paid']);
    assert.equal(paid.rows.reduce((s, r) => s + r.amount, 0), (await read(MANAGER, { measures: ['paid_revenue'] })).rows[0].paid_revenue);
    // The group of a bar: by month, one month; by a related field, one region; with the screen's filters.
    const request = { measure: 'revenue', by: [{ date: 'ordered_on', level: 'month' }, { path: 'customer.region' }], at: { ordered_on_month: '2026-02', customer_region: 'south' }, context: [{ name: 'Status', path: 'status', op: 'eq', value: 'paid' }] };
    const cell = await rowsOf(MANAGER, request);
    assert.deepEqual(cell.rows.map((r) => r.amount).sort((a, b) => a - b), [30, 200]);
    const answer = await read(MANAGER, { measures: ['revenue'], by: request.by, context: request.context });
    assert.equal(answer.rows.find((r) => r.ordered_on_month === '2026-02' && r.customer_region === 'south').revenue, 230);
    assert.equal(cell.total, 2);
});

test('a calculation lists the rows of any of its measures; a number on several tables or a last value lists none', async () => {
    const margin = await rowsOf(MANAGER, { measure: 'margin' });
    assert.equal(margin.total, 4);
    await assert.rejects(rowsOf(MANAGER, { measure: 'latest_amount' }), /last or first/);
    await assert.rejects(rowsOf(MANAGER, { measure: 'nothing' }), /unknown measure/);
});

test('rows behind a number show the readable columns only, and the related row by its name', async () => {
    const manager = await rowsOf(MANAGER, { measure: 'salary_total' });
    assert.deepEqual(manager.columns.map((c) => c.key), ['name', 'salary']);
    await assert.rejects(rowsOf(MEMBER, { measure: 'salary_total' }), /unknown measure/);
    const staff = await rowsOf(MEMBER, { measure: 'staff_count' });
    assert.deepEqual(staff.columns.map((c) => c.key), ['name'], 'the salary column is not there');
    assert.equal(JSON.stringify(staff.rows).includes('4000'), false);
    const orders = await rowsOf(MANAGER, { measure: 'revenue' });
    assert.deepEqual(orders.rows.map((r) => r.customer).sort(), ['Alpha', 'Alpha', 'Bravo', 'Bravo']);
});

test('interactive pages retain the same order, count and app time zone', async () => {
    const read = { measure: 'revenue', pageSize: 3 };
    const first = await rowsOf(MANAGER, read);
    const second = await rowsOf(MANAGER, { ...read, offset: first.rows.length });
    assert.deepEqual([first.total, first.rows.length, first.truncated], [4, 3, true]);
    assert.deepEqual([second.total, second.rows.length, second.truncated], [4, 1, false]);
    assert.equal(first.timeZone, 'Europe/Amsterdam');
    assert.deepEqual([...first.rows, ...second.rows], (await rowsOf(MANAGER, { measure: 'revenue' })).rows);
    await assert.rejects(rowsOf(MANAGER, { ...read, pageSize: -1 }), /pageSize/);
});

test('a viewer with row rules gets only the rows the rules allow, in the list and in the total', async () => {
    const model = measureModel();
    model.tables.find((t) => t.key === 'orders').access.roles.member = { read: 'own', create: true, update: 'own', delete: 'own' };
    const rows = { ...ROWS, orders: ROWS.orders.map((o, i) => ({ ...o, created_by: i < 2 ? 'u3' : 'u1' })) };
    const w = await openMeasureWorld({ model, rows });
    try {
        const own = await rowsOf(MEMBER, { measure: 'revenue' }, w);
        assert.deepEqual([own.total, own.rows.map((r) => r.amount).sort((a, b) => a - b)], [2, [50, 100]]);
        assert.equal((await rowsOf(MANAGER, { measure: 'revenue' }, w)).total, 4);
        assert.equal((await rowsOf(OWNER, { measure: 'revenue' }, w)).total, 4);
    } finally { await w.close(); }
});

test('a table the role may not read lists nothing; a public page lists only what its role may read', async () => {
    const model = measureModel();
    model.tables.find((t) => t.key === 'orders').access.roles.public = { read: 'all' };
    const w = await openMeasureWorld({ model });
    try {
        const visitor = { role: 'public', viewer: {} };
        assert.equal((await rowsOf(visitor, { measure: 'revenue' }, w)).total, 4);
        await assert.rejects(rowsOf(visitor, { measure: 'staff_count' }, w), /unknown measure/, 'staff is not for the public');
        assert.deepEqual((await valuesOf(visitor, { measure: 'revenue', path: 'customer.region' }, w)).values, [], 'neither is the table behind a related field');
    } finally { await w.close(); }
});

test('the rows listed are a setting; the total still says how many there are', async () => {
    const was = process.env.STUDIO_REPORT_DRILL_MAX_ROWS;
    try {
        process.env.STUDIO_REPORT_DRILL_MAX_ROWS = '2';
        const out = await rowsOf(MANAGER, { measure: 'revenue' });
        assert.deepEqual([out.rows.length, out.total, out.truncated], [2, 4, true]);
        process.env.STUDIO_REPORT_DRILL_MAX_ROWS = '0';
        assert.deepEqual([(await rowsOf(MANAGER, { measure: 'revenue' })).rows.length, (await rowsOf(MANAGER, { measure: 'revenue' })).truncated], [4, false]);
    } finally { if (was === undefined) delete process.env.STUDIO_REPORT_DRILL_MAX_ROWS; else process.env.STUDIO_REPORT_DRILL_MAX_ROWS = was; }
});

test('rows behind a number come in pages of the setting\'s size, under the role\'s row rule and without its hidden columns', async () => {
    const model = measureModel();
    model.tables.find((t) => t.key === 'staff').access.roles.member = { read: 'own', create: true, update: 'own', delete: 'own' };
    const staff = [
        { id: 'stf_1', name: 'Ann', salary: 4000, created_by: 'u3' },
        { id: 'stf_2', name: 'Bob', salary: 3000, created_by: 'u1' },
        { id: 'stf_3', name: 'Cas', salary: 3500, created_by: 'u3' },
    ];
    const w = await openMeasureWorld({ model, rows: { ...ROWS, staff } });
    const was = process.env.STUDIO_REPORT_DRILL_MAX_ROWS;
    try {
        process.env.STUDIO_REPORT_DRILL_MAX_ROWS = '1';
        const first = await rowsOf(MEMBER, { measure: 'staff_count' }, w);
        const second = await rowsOf(MEMBER, { measure: 'staff_count', offset: 1, pageSize: 500 }, w);
        const past = await rowsOf(MEMBER, { measure: 'staff_count', offset: 2 }, w);
        assert.deepEqual([first.rows, first.total, first.truncated], [[{ name: 'Ann' }], 2, true]);
        assert.deepEqual([second.rows, second.total, second.truncated, second.offset], [[{ name: 'Cas' }], 2, false, 1]);
        assert.deepEqual(past.rows, [], 'Bob is not the member\'s row');
        assert.deepEqual(first.columns.map((c) => c.key), ['name'], 'the salary is hidden from the member');
        await assert.rejects(rowsOf(MEMBER, { measure: 'staff_count', offset: -1 }, w), /offset is a whole number/);
    } finally {
        if (was === undefined) delete process.env.STUDIO_REPORT_DRILL_MAX_ROWS; else process.env.STUDIO_REPORT_DRILL_MAX_ROWS = was;
        await w.close();
    }
});

test('a group that cannot be turned into rows is refused with a sentence', async () => {
    await assert.rejects(rowsOf(MANAGER, { measure: 'revenue', by: [{ date: 'ordered_on', level: 'week' }], at: { ordered_on_week: '2026-W02' } }), /not listed/);
    await assert.rejects(rowsOf(MANAGER, { measure: 'revenue', by: [{ path: 'status' }] }), /no value/);
});
