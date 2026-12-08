/**
 * When the AI table lookup may use an app table's cached profile (tableProfiles.mts):
 * fresh for a reader who sees every row, stale answered and made again, never for a
 * reader with a row rule (who gets one under their own filter, on a small table only).
 * The table lives in a real SQLite engine; the store and the bookkeeping are fakes.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/tableProfiles.test.js
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');

const qc = require('../core/dataEngine/queryCompiler');
const { ddlForTable } = require('../core/dataEngine/dataModel/ddl');
const { sqliteEngine } = require('../testUtils/appEngines');
const P = require('./tableProfiles.mts');

const BIKES = {
    id: 'tbl_bikes', key: 'bikes',
    fields: [{ id: 'f1', key: 'kind', type: 'select', options: ['city', 'race'] }, { id: 'f2', key: 'price', type: 'number' }],
};
const APP = { id: 'app-1', userId: 'owner-1' };
const ALL = { where: '1=1', params: [] };
const MINE = { where: '"created_by" = ?', params: ['u2'] };

async function engineWithRows(n) {
    const engine = sqliteEngine();
    await engine.exec(ddlForTable(BIKES, { dialect: 'sqlite' }));
    for (let i = 0; i < n; i++) {
        const c = qc.compileInsert(BIKES, { kind: i % 3 ? 'city' : 'race', price: 100 + i }, { createdBy: i < 2 ? 'u2' : 'u1', orgId: 'o', dialect: 'sqlite', id: `b${i}` });
        await engine.query(c.sql, c.params);
    }
    return engine;
}

function deps(engine, state) {
    const kept = new Map();
    return {
        kept,
        d: {
            store: () => ({
                get: async (appId, tableId) => kept.get(`${appId}/${tableId}`) || null,
                put: async (appId, tableId, v) => { kept.set(`${appId}/${tableId}`, { ...v, computedAt: 'now' }); },
            }),
            tableState: async () => state,
            ownerQuery: () => (sql, params) => engine.query(sql, params),
            columnsOf: (t) => t.fields.map((f) => f.key),
        },
    };
}

const targetOf = (engine, accessFilter) => ({
    table: { id: 'tbl_bikes', name: 'Bikes' }, tableMeta: BIKES, accessFilter, dialect: 'sqlite',
    columns: ['kind', 'price'], query: (sql, params) => engine.query(sql, params),
});

beforeEach(() => P._resetSchedule());

test('a reader who sees every row: describe computes and keeps the profile of a small table, then reads it back', async () => {
    const engine = await engineWithRows(6);
    const { kept, d } = deps(engine, { dataVersion: 3, rows: 6 });
    const source = P.profileSource(APP, BIKES, targetOf(engine, ALL), d);
    assert.deepStrictEqual(await source('cached'), { profile: null }, 'the description path never reads the table');
    await new Promise((r) => setTimeout(r, 20)); // the background profile it started
    assert.strictEqual(kept.get('app-1/tbl_bikes').dataVersion, 3);
    const again = await source('describe');
    assert.strictEqual(again.profile.rows, 6);
    assert.ok(!again.stale);
    assert.deepStrictEqual(again.profile.columns.kind.top, [{ value: 'city', count: 4 }, { value: 'race', count: 2 }]);
    await engine.close();
});

test('a profile of older data is answered marked stale and made again in the background', async () => {
    const engine = await engineWithRows(6);
    const state = { dataVersion: 3, rows: 6 };
    const { kept, d } = deps(engine, state);
    await P.refreshProfile(APP, BIKES, d);
    state.dataVersion = 4;
    const source = P.profileSource(APP, BIKES, targetOf(engine, ALL), d);
    const answer = await source('cached');
    assert.strictEqual(answer.stale, true);
    assert.strictEqual(answer.profile.rows, 6);
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(kept.get('app-1/tbl_bikes').dataVersion, 4);
    // A changed field list makes it stale too.
    const changed = { ...BIKES, fields: [...BIKES.fields, { id: 'f3', key: 'note', type: 'text' }] };
    assert.strictEqual((await P.profileSource(APP, changed, targetOf(engine, ALL), d)('cached')).stale, true);
    await engine.close();
});

test('a big table without a profile: describe starts one instead of reading every row now', async () => {
    const engine = await engineWithRows(3);
    const { d } = deps(engine, { dataVersion: 1, rows: 10_000_000 });
    const answer = await P.profileSource(APP, BIKES, targetOf(engine, ALL), d)('describe');
    assert.strictEqual(answer.profile, null);
    assert.match(answer.note, /being made/);
    await engine.close();
});

test('TABLE_LOOKUP_PROFILE_LIVE_ROWS: a lower limit refuses a live profile, 0 means no limit', async () => {
    const engine = await engineWithRows(6);
    const { d } = deps(engine, { dataVersion: 1, rows: 6 });
    const prev = process.env.TABLE_LOOKUP_PROFILE_LIVE_ROWS;
    try {
        process.env.TABLE_LOOKUP_PROFILE_LIVE_ROWS = '1';
        const refused = await P.profileSource(APP, BIKES, targetOf(engine, MINE), d)('describe');
        assert.strictEqual(refused.profile, null);
        assert.match(refused.note, /too large to profile/);
        process.env.TABLE_LOOKUP_PROFILE_LIVE_ROWS = '0';
        assert.strictEqual((await P.profileSource(APP, BIKES, targetOf(engine, MINE), d)('describe')).profile.rows, 2);
        P._resetSchedule();
        assert.strictEqual((await P.profileSource(APP, BIKES, targetOf(engine, ALL), d)('describe')).profile.rows, 6, 'a full reader computes it at once too');
    } finally {
        if (prev === undefined) delete process.env.TABLE_LOOKUP_PROFILE_LIVE_ROWS; else process.env.TABLE_LOOKUP_PROFILE_LIVE_ROWS = prev;
    }
    await engine.close();
});

test('a reader with a row rule never gets the cached profile, only one under their own filter', async () => {
    const engine = await engineWithRows(6);
    const { kept, d } = deps(engine, { dataVersion: 1, rows: 6 });
    await P.refreshProfile(APP, BIKES, d);
    assert.strictEqual(kept.size, 1);
    const source = P.profileSource(APP, BIKES, targetOf(engine, MINE), d);
    assert.deepStrictEqual(await source('cached'), { profile: null });
    const live = await source('describe');
    assert.strictEqual(live.profile.rows, 2, 'counted under the reader\'s own filter');
    await engine.close();
});

test('a background profile runs once at a time per table and not again too soon', async () => {
    const engine = await engineWithRows(2);
    const { d } = deps(engine, { dataVersion: 1, rows: 2 });
    const first = P.scheduleRefresh(APP, BIKES, d);
    assert.ok(first);
    assert.strictEqual(P.scheduleRefresh(APP, BIKES, d), null, 'one is running');
    await first;
    assert.strictEqual(P.scheduleRefresh(APP, BIKES, d), null, 'started too recently');
    assert.ok(P.scheduleRefresh(APP, BIKES, { ...d, now: () => Date.now() + 301_000 }), 'after the interval it runs again');
    await engine.close();
});
