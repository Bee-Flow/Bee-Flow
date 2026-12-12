/**
 * Every transaction on an app's schema computes days in the app's zone, for reads
 * and for writes, and runs under the statement time-out of its kind.
 *
 * The database session is put on UTC on purpose: that is the zone the Postgres
 * containers run in (the image sets no TimeZone, so it is UTC), and it is the zone
 * that puts an evening order in Amsterdam on the wrong day.
 *
 *   app with a zone      2026-03-31 23:30 UTC is 1 April 01:30 in Amsterdam: day 2026-04-01
 *   app without a zone   the session's zone, as before: day 2026-03-31
 *
 * Harness: @electric-sql/pglite behind the node-pg shaped adapters the other
 * engine tests use, with the real zone lookup (appTimeZone.mts) over its rows.
 *
 * Run: node --test stores/lib/pgAppEngine.timeZone.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { createPgAppEngine } = require('./pgAppEngine');
const { readAppTimeZone } = require('./appTimeZone.mts');
const { dateBucketSql } = require('../../core/dataEngine/dateBuckets');
const { pgliteQuery } = require('../../testUtils/pglitePool');

const OWNER = 'owner-tz';
const APP_AMS = 'app-11111111-aaaa-4aaa-8aaa-111111111111';
const APP_NONE = 'app-22222222-bbbb-4bbb-8bbb-222222222222';
const APP_DRAFT = 'app-33333333-cccc-4ccc-8ccc-333333333333';
const APP_CAL = 'app-44444444-dddd-4ddd-8ddd-444444444444';
const APP_OFFSET = 'app-55555555-eeee-4eee-8eee-555555555555';
const APP_UNKNOWN = 'app-66666666-ffff-4fff-8fff-666666666666';
const ORDER_AT = '2026-03-31T23:30:00Z';

let pg = null;
let engine = null;
const rawQuery = (sql, params) => pgliteQuery(pg)(sql, params);

test('(setup) the session runs in UTC, six apps, one orders table each', async () => {
    const { newPglite } = require('../../testUtils/pgliteTemplate');
    pg = newPglite();
    await pg.exec("SET TIME ZONE 'UTC'");
    const tz = await rawQuery('SHOW TimeZone');
    assert.strictEqual(tz.rows[0].TimeZone ?? tz.rows[0].timezone, 'UTC');
    await pg.exec(`
        CREATE TABLE studio_apps (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'pg',
            definition JSONB NOT NULL DEFAULT '{}'::jsonb, published_definition JSONB,
            db_size BIGINT DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE studio_app_data_meta (app_id TEXT PRIMARY KEY, model JSONB NOT NULL DEFAULT '{}'::jsonb);
    `);
    const ams = JSON.stringify({ format: { timeZone: 'Europe/Amsterdam' } });
    await rawQuery(
        `INSERT INTO studio_apps (id, user_id, definition, published_definition) VALUES
            ($1, $5, '{}', $6::jsonb),
            ($2, $5, '{}', '{"format":{"currency":"EUR"}}'),
            ($3, $5, $6::jsonb, NULL),
            ($4, $5, '{}', '{"format":{"timeZone":"America/New_York"}}')`,
        [APP_AMS, APP_NONE, APP_DRAFT, APP_CAL, OWNER, ams],
    );
    // A data model calendar wins over the published format.
    await rawQuery(`INSERT INTO studio_app_data_meta (app_id, model) VALUES ($1, '{"calendar":{"timeZone":"Europe/Amsterdam"}}')`, [APP_CAL]);
    // An offset this runtime reads east of Greenwich and Postgres west, and a name only this runtime knows.
    await rawQuery(
        `INSERT INTO studio_apps (id, user_id, definition, published_definition) VALUES
            ($1, $3, '{}', '{"format":{"timeZone":"+01:00"}}'),
            ($2, $3, '{}', '{"format":{"timeZone":"US/Pacific-New"}}')`,
        [APP_OFFSET, APP_UNKNOWN, OWNER],
    );
    engine = createPgAppEngine({
        runQuery: rawQuery,
        getClient: async () => ({ query: rawQuery, release: () => {} }),
        logPrefix: 'StudioAppDB',
        entityLabel: 'Studio App DB',
        schemaFor: (appId) => 'app_' + appId,
        timeZoneFor: (appId) => readAppTimeZone(rawQuery, appId),
    });
    for (const app of [APP_AMS, APP_NONE, APP_DRAFT, APP_CAL, APP_OFFSET, APP_UNKNOWN]) {
        await engine.applyMigration(OWNER, app, ['CREATE TABLE IF NOT EXISTS "orders" (id TEXT PRIMARY KEY, ordered_at TIMESTAMPTZ, order_day DATE)']);
    }
});

test.after(async () => { if (pg) await pg.close(); });

/** Write one order the way a stored date is written, then read its day bucket the way a chart groups. */
async function orderDays(appId) {
    await engine.exec(OWNER, appId,
        'INSERT INTO "orders" (id, ordered_at, order_day) VALUES (?, ?::timestamptz, (?::timestamptz)::date)',
        ['o1', ORDER_AT, ORDER_AT]);
    const { rows } = await engine.query(OWNER, appId,
        `SELECT ${dateBucketSql('ordered_at', 'day', 'pg')} AS day, order_day FROM "orders" WHERE id = ?`, ['o1']);
    return { read: rows[0].day, written: rows[0].order_day };
}

test('an order at 23:30 UTC on 31 March falls on 1 April in an Amsterdam app, read and written', async () => {
    assert.deepStrictEqual(await orderDays(APP_AMS), { read: '2026-04-01', written: '2026-04-01' });
});

test('an app without a zone keeps the session zone, so its charts do not move', async () => {
    assert.deepStrictEqual(await orderDays(APP_NONE), { read: '2026-03-31', written: '2026-03-31' });
});

test('an app that was never published computes in the zone of its draft', async () => {
    assert.deepStrictEqual(await orderDays(APP_DRAFT), { read: '2026-04-01', written: '2026-04-01' });
});

test('the calendar zone of the data model wins over the published format', async () => {
    assert.deepStrictEqual(await orderDays(APP_CAL), { read: '2026-04-01', written: '2026-04-01' });
});

/** The clock time of the order as the app's transactions show it. */
async function orderClock(appId) {
    const { rows } = await engine.query(OWNER, appId, `SELECT to_char(ordered_at, 'HH24:MI') AS clock FROM "orders" WHERE id = ?`, ['o1']);
    return rows[0].clock;
}

test('an offset zone is not applied: Postgres would read "+01:00" as one hour WEST of Greenwich', async () => {
    assert.strictEqual(await readAppTimeZone(rawQuery, APP_OFFSET), null);
    assert.deepStrictEqual(await orderDays(APP_OFFSET), { read: '2026-03-31', written: '2026-03-31' });
    assert.strictEqual(await orderClock(APP_OFFSET), '23:30', 'the session zone, not 22:30');
});

test('a zone Postgres does not know falls back to the session zone, and reads and writes still work', async () => {
    assert.strictEqual(await readAppTimeZone(rawQuery, APP_UNKNOWN), null);
    assert.deepStrictEqual(await orderDays(APP_UNKNOWN), { read: '2026-03-31', written: '2026-03-31' });
});

test('a changed zone is cached until the engine is told to forget it', async () => {
    const zone = async () => (await engine.query(OWNER, APP_AMS, 'SHOW TimeZone')).rows[0].TimeZone;
    assert.strictEqual(await zone(), 'Europe/Amsterdam');
    await rawQuery(`UPDATE studio_apps SET published_definition = '{"format":{"timeZone":"Asia/Tokyo"}}' WHERE id = $1`, [APP_AMS]);
    assert.strictEqual(await zone(), 'Europe/Amsterdam', 'still the cached zone');
    engine.forgetTimeZone(APP_AMS);
    assert.strictEqual(await zone(), 'Asia/Tokyo');
});

test('the zone lasts one transaction: the session is back on UTC afterwards', async () => {
    const tz = await rawQuery('SHOW TimeZone');
    assert.strictEqual(tz.rows[0].TimeZone ?? tz.rows[0].timezone, 'UTC');
});

/** The statement time-out a transaction of this kind runs under. */
async function timeoutOf(kind) {
    const { rows } = await engine.query(OWNER, APP_NONE, 'SHOW statement_timeout', [], kind ? { kind } : {});
    return rows[0].statement_timeout;
}

test('a read, a measure and a preview each get the time-out of their kind', async () => {
    assert.strictEqual(await timeoutOf(undefined), '30s', 'a plain read is a read');
    assert.strictEqual(await timeoutOf('read'), '30s');
    assert.strictEqual(await timeoutOf('measure'), '20s');
    assert.strictEqual(await timeoutOf('preview'), '5s');
    assert.strictEqual(await timeoutOf('load'), '2min');
});

test('a time-out of 0 is unlimited', async () => {
    const old = process.env.STUDIO_MEASURE_STATEMENT_TIMEOUT_MS;
    process.env.STUDIO_MEASURE_STATEMENT_TIMEOUT_MS = '0';
    try {
        assert.strictEqual(await timeoutOf('measure'), '0');
    } finally {
        if (old === undefined) delete process.env.STUDIO_MEASURE_STATEMENT_TIMEOUT_MS; else process.env.STUDIO_MEASURE_STATEMENT_TIMEOUT_MS = old;
    }
});

test('a write keeps the session time-out', async () => {
    const before = (await rawQuery('SHOW statement_timeout')).rows[0].statement_timeout;
    const res = await engine.batch(OWNER, APP_NONE, [{ sql: 'SHOW statement_timeout' }]);
    assert.strictEqual(res[0].rows[0].statement_timeout, before);
});
