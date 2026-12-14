'use strict';

/**
 * A measure read answered from a summary table (measureRead.mts with summaryChoice.mts), on Postgres
 * (PGlite): the answer says which table answered, the question log records it, and a summary that is
 * behind its table (built from an older data version) is never read: the table answers, and the log
 * says the summary was behind.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { OWNER } = require('../testUtils/measureWorld.testkit');
const { openSummaryWorld } = require('../testUtils/summaryWorld.testkit');
const { runMeasureRead } = require('./measureRead.mts');
const { builtFromKey } = require('./warehouse/summaryFreshness.mts');

/** @type {any} */
let world;
/** @type {any} */
let model;
before(async () => { ({ world, model } = await openSummaryWorld()); });
after(async () => { await world.close(); });

function harness(versions) {
    const logged = [];
    const sql = [];
    const deps = {
        assertEngine: async () => {},
        query: async (_scope, _app, text, params) => { sql.push(text); return world.engine.query(text, params); },
        dataVersions: async () => ({ ...versions }),
        cache: null,
        now: () => new Date('2026-12-10T12:00:00Z'),
        timeZone: async () => null,
        queueCalendar: async () => ({ jobId: 'x' }),
        logQuestion: (rec) => logged.push(rec),
    };
    const read = (query) => runMeasureRead({ model, role: OWNER.role, viewer: OWNER.viewer, app: { id: 'app-1', userId: 'u1' }, ownerScope: 'u1' }, { kind: 'measures', ...query }, { deps });
    return { read, logged, sql };
}

const FRESH = { sales: 4, sales_by_month: 2, sales_by_day: 2, [builtFromKey('sales_by_month')]: 4, [builtFromKey('sales_by_day')]: 4 };
const QUERY = { measures: ['total', 'avg_amount'], by: [{ date: 'sold_on', level: 'quarter' }] };

test('a fresh summary answers, the answer names it, and the question log records it', async () => {
    const { read, logged, sql } = harness(FRESH);
    const out = await read(QUERY);
    assert.match(sql.at(-1), /"sales_by_month"/);
    assert.deepEqual(out.answeredFrom, { tableId: 'tbl_smon01', name: 'Sales · month × Region', level: 'month', by: [{ key: 'region', name: 'Region' }] });
    assert.deepEqual(out.columns.map((c) => c.key), ['sold_on_quarter', 'total', 'avg_amount']);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].summary, 'tbl_smon01');
    assert.equal(logged[0].behind, undefined);
    assert.equal(logged[0].shape.table, 'tbl_sal001', 'the question is counted on the table it asks');

    const fromTable = await harness({ sales: 4 }).read(QUERY);
    assert.deepEqual(fromTable.rows.map((r) => [r.sold_on_quarter, Math.round(Number(r.total) * 100)]), out.rows.map((r) => [r.sold_on_quarter, Math.round(Number(r.total) * 100)]));
});

test('a summary behind its table is never read: the table answers and the log says the summary was behind', async () => {
    const { read, logged, sql } = harness({ ...FRESH, sales: 5 });
    const out = await read(QUERY);
    assert.match(sql.at(-1), /"sales"/);
    assert.doesNotMatch(sql.at(-1), /"sales_by_(month|day)"/);
    assert.equal(out.answeredFrom, undefined);
    assert.deepEqual([logged[0].summary, logged[0].behind], [undefined, true]);
});

test('a summary that never recorded what it was built from is behind too', async () => {
    const { read, sql } = harness({ sales: 4 });
    const out = await read(QUERY);
    assert.doesNotMatch(sql.at(-1), /"sales_by_(month|day)"/);
    assert.equal(out.answeredFrom, undefined);
});
