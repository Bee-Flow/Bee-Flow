'use strict';

/**
 * stores/lib/pgSchemaCopy.mts on two real Postgres databases (two PGlites): every value arrives as
 * it was stored, constraints, indexes, triggers and sequences come along, and what an app schema
 * never holds is refused before anything is written.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { copySchema } = require('./pgSchemaCopy.mts');

const h = { source: null, target: null, src: null, dst: null };
before(async () => {
    h.source = newPglite();
    h.target = newPglite();
    h.src = { query: pgliteQuery(h.source) };
    h.dst = { query: pgliteQuery(h.target) };
    await h.source.exec(`
        CREATE SCHEMA "app_one";
        SET search_path = "app_one";
        CREATE SEQUENCE counter START 10;
        CREATE FUNCTION stamp() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.note := coalesce(NEW.note, '') || '!'; RETURN NEW; END $$;
        CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE, seq INT DEFAULT nextval('counter'));
        CREATE TABLE orders (
            id TEXT PRIMARY KEY, customer_id TEXT REFERENCES customers(id), amount NUMERIC(14, 4), day DATE, at TIMESTAMPTZ,
            raw BYTEA, tags TEXT[], extra JSONB, note TEXT, doubled NUMERIC GENERATED ALWAYS AS (amount * 2) STORED,
            CHECK (amount >= 0));
        CREATE INDEX orders_day ON orders (day);
        CREATE TRIGGER orders_stamp BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION stamp();
        CREATE TABLE "_meta" (key TEXT PRIMARY KEY, value TEXT);
        INSERT INTO "_meta" VALUES ('schema_stamp', '3');
        INSERT INTO customers (id, name, email) VALUES ('c1', 'Ada', 'a@x.test'), ('c2', 'Bo', NULL);
        INSERT INTO orders (id, customer_id, amount, day, at, raw, tags, extra, note) VALUES
          ('o1', 'c1', 12.3456, '2026-01-31', '2026-01-31T23:59:59.123456Z', '\\x00ff', ARRAY['a', 'b,c'], '{"k": [1, 2]}', 'first'),
          ('o2', 'c2', 0, NULL, NULL, NULL, NULL, NULL, NULL);
        RESET search_path;`);
    for (let i = 0; i < 25; i++) await h.source.query(`INSERT INTO "app_one".customers (id, name) VALUES ($1, 'n')`, [`k${i}`]);
});
after(async () => { await h.source?.close(); await h.target?.close(); });

const rowsOf = async (pg, sql) => (await pg.query(sql)).rows;

test('a schema arrives with every row and value as stored, its constraints, index, trigger and sequence', async () => {
    await h.source.exec('BEGIN');
    await h.target.exec('BEGIN');
    const report = await copySchema(h.src, h.dst, 'app_one', { chunkRows: 7 });
    await h.target.exec('COMMIT');
    await h.source.exec('COMMIT');
    assert.deepEqual(report.tables.map((t) => [t.name, t.rows]).sort(), [['_meta', 1], ['customers', 27], ['orders', 2]]);

    const q = `SELECT id, customer_id, amount::text, day::text, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS at,
                      encode(raw, 'hex') AS raw, tags, extra, note, doubled::text FROM "app_one".orders ORDER BY id`;
    assert.deepEqual(await rowsOf(h.target, q), await rowsOf(h.source, q), 'the stored note keeps its value: no trigger fired on the way');
    assert.deepEqual(await rowsOf(h.target, 'SELECT * FROM "app_one".customers ORDER BY id'), await rowsOf(h.source, 'SELECT * FROM "app_one".customers ORDER BY id'));
    assert.deepEqual(await rowsOf(h.target, 'SELECT value FROM "app_one"."_meta"'), [{ value: '3' }]);

    await assert.rejects(h.target.query(`INSERT INTO "app_one".orders (id, customer_id) VALUES ('o3', 'nobody')`), /foreign key/);
    await assert.rejects(h.target.query(`INSERT INTO "app_one".orders (id, amount) VALUES ('o3', -1)`), /check constraint/);
    await assert.rejects(h.target.query(`INSERT INTO "app_one".customers (id, name, email) VALUES ('c3', 'x', 'a@x.test')`), /unique/);
    await h.target.query(`INSERT INTO "app_one".orders (id, amount, note) VALUES ('o3', 5, 'new')`);
    assert.deepEqual(await rowsOf(h.target, `SELECT note, doubled::text FROM "app_one".orders WHERE id = 'o3'`), [{ note: 'new!', doubled: '10.0000' }], 'the trigger and the stored column work on the copy');
    await h.target.query(`INSERT INTO "app_one".customers (id, name) VALUES ('c4', 'x')`);
    const seq = await rowsOf(h.target, `SELECT seq FROM "app_one".customers WHERE id = 'c4'`);
    assert.equal(seq[0].seq, 38, 'the sequence goes on where the source was (36), past the value the refused insert took');
    assert.equal((await rowsOf(h.target, `SELECT 1 FROM pg_indexes WHERE schemaname = 'app_one' AND indexname = 'orders_day'`)).length, 1);
});

test('a table with a column named like the row alias, or like a one-letter alias, copies whole', async () => {
    await h.source.exec(`CREATE SCHEMA "app_alias"; CREATE TABLE "app_alias".t (r TEXT, "_bf_row" TEXT, n INT);
        INSERT INTO "app_alias".t VALUES ('a', 'b', 1), (NULL, 'c', 2);`);
    await h.source.exec('BEGIN');
    await h.target.exec('BEGIN');
    const report = await copySchema(h.src, h.dst, 'app_alias', { chunkRows: 1 });
    await h.target.exec('COMMIT');
    await h.source.exec('COMMIT');
    assert.deepEqual(report.tables.map((t) => [t.name, t.rows]), [['t', 2]]);
    const q = 'SELECT r, "_bf_row", n FROM "app_alias".t ORDER BY n';
    assert.deepEqual(await rowsOf(h.target, q), await rowsOf(h.source, q));
});

test('a table partitioned by month arrives as one plain table with the rows of every part and its indexes', async () => {
    await h.source.exec(`CREATE SCHEMA "app_parts"; SET search_path = "app_parts";
        CREATE TABLE sales (id TEXT NOT NULL, sold DATE, amount NUMERIC) PARTITION BY RANGE (sold);
        CREATE TABLE "_bf_m_tbl_s_none" PARTITION OF sales DEFAULT;
        CREATE TABLE "_bf_m_tbl_s_202603" PARTITION OF sales FOR VALUES FROM ('2026-03-01') TO ('2026-04-01');
        CREATE INDEX "pk_tbl_s" ON sales (id);
        INSERT INTO sales VALUES ('a', '2026-03-05', 1), ('b', NULL, 2);
        RESET search_path;`);
    await h.source.exec('BEGIN');
    await h.target.exec('BEGIN');
    const report = await copySchema(h.src, h.dst, 'app_parts');
    await h.target.exec('COMMIT');
    await h.source.exec('COMMIT');
    assert.deepEqual(report.tables.map((t) => [t.name, t.rows]), [['sales', 2]], 'the parts are no tables of their own');
    assert.deepEqual(await rowsOf(h.target, `SELECT c.relname, c.relkind::text AS k FROM pg_class c WHERE c.relnamespace = 'app_parts'::regnamespace ORDER BY 1`),
        [{ relname: 'pk_tbl_s', k: 'i' }, { relname: 'sales', k: 'r' }]);
    assert.deepEqual(await rowsOf(h.target, `SELECT id, sold::text, amount::text FROM "app_parts".sales ORDER BY id`), [{ id: 'a', sold: '2026-03-05', amount: '1' }, { id: 'b', sold: null, amount: '2' }]);
});

test('a schema that does not exist copies nothing', async () => {
    assert.equal(await copySchema(h.src, h.dst, 'app_none'), null);
    assert.equal((await rowsOf(h.target, `SELECT 1 FROM pg_namespace WHERE nspname = 'app_none'`)).length, 0);
});

test('a view is refused before anything is written', async () => {
    await h.source.exec(`CREATE SCHEMA "app_view"; CREATE TABLE "app_view".t (x INT); CREATE VIEW "app_view".v AS SELECT x FROM "app_view".t;`);
    await h.source.exec('BEGIN');
    await h.target.exec('BEGIN');
    await assert.rejects(copySchema(h.src, h.dst, 'app_view'), (e) => e.code === 'schema_copy_unsupported' && /relation v of kind v/.test(e.message));
    await h.target.exec('ROLLBACK');
    await h.source.exec('ROLLBACK');
    assert.equal((await rowsOf(h.target, `SELECT 1 FROM pg_namespace WHERE nspname = 'app_view'`)).length, 0);
});
