'use strict';

/**
 * A database source (databaseSource.mts, databaseSourceRules.mts, databaseConnections.mts): the query
 * is built by the server from names chosen in the wizard, every name quoted and every value bound;
 * the connection is the owner's own; a failure is a sentence of ours.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/databaseSource.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { buildSelect, quoteIdentifier, databaseSourceReader, isoOfNaive, sourceRows, columnsOf } = require('./databaseSource.mts');
const { databaseConnectorErrors, isIdentifier, newerVersion } = require('./databaseSourceRules.mts');
const { browseDatabase, checkNewConnection } = require('./databaseConnections.mts');
const { DatabaseReadError } = require('../../core/sourceDatabases/postgresSourceClient.mts');

const OWNER = 'owner-1';
const APP = { id: 'app-1', userId: OWNER, organizationId: 'org-1' };
const CONN = '11111111-2222-3333-4444-555555555555';
const PG = (over = {}) => ({ engine: 'postgres', connection: CONN, schema: 'public', relation: 'orders', columns: ['OrderId', 'email', 'changed_on'], ...over });
const connector = (database) => ({ id: 'conn_a', kind: 'database', name: 'Orders', database, load: { target: 'tbl_a', strategy: 'incremental', key: ['order_id'], cursor: { field: 'changed_on', kind: 'timestamp', timezone: 'Europe/Amsterdam' } } });

const HOSTILE = ['a"b', 'x"; DROP TABLE users; --', "o'brien", 'naam met spatie', 'üñí', '`x`', 'a\\b', '$1', '--', '/*', '"', 'users"."id'];

test('every name is quoted for the dialect: a double quote inside it is doubled, whatever the name says', () => {
    for (const name of HOSTILE) {
        const q = quoteIdentifier(name);
        assert.equal(q[0], '"');
        assert.equal(q[q.length - 1], '"');
        // The quoted text read back (a doubled quote is one) is the name, so nothing ended the identifier early.
        assert.equal(q.slice(1, -1).replace(/""/g, '"'), name);
        assert.equal(q.slice(1, -1).replace(/""/g, '').includes('"'), false, 'no lone quote inside');
    }
});

test('the statement of a page holds the names quoted and no value: the cursor is bound, the numbers are written by the server', () => {
    for (const engine of ['postgres', 'firebird']) {
        for (const name of HOSTILE) {
            const config = { engine, relation: name, columns: [name, `${name}2`], ...(engine === 'postgres' ? { schema: name } : {}) };
            const since = "2026-01-01T00:00:00.000Z'; DROP TABLE x; --";
            const built = buildSelect({ config, keyColumns: [name], cursorColumn: `${name}2`, cursorKind: 'timestamp', since, offset: 10, limit: 101 });
            assert.ok(!built.sql.includes('DROP TABLE x'), 'the cursor value is not part of the statement');
            assert.deepEqual(built.values.length, 1);
            assert.ok(built.sql.includes(engine === 'postgres' ? '$1::timestamptz' : '?'));
            const sqlWithoutQuoted = built.sql.replace(/"(?:[^"]|"")*"/g, '""');
            assert.ok(!/[;']/.test(sqlWithoutQuoted), `nothing outside the quoted names can end or open a statement: ${sqlWithoutQuoted}`);
            assert.match(built.sql, engine === 'postgres' ? /LIMIT 101 OFFSET 10$/ : /^SELECT FIRST 101 SKIP 10 /);
        }
    }
    const full = buildSelect({ config: { engine: 'postgres', relation: 'orders', columns: ['id'] }, keyColumns: ['id'], cursorColumn: null, cursorKind: null, since: null, offset: 0, limit: 5 });
    assert.equal(full.sql, 'SELECT "id" FROM "orders" ORDER BY "id" LIMIT 5 OFFSET 0');
    assert.deepEqual(full.values, []);
    // A limit or an offset that is not a number cannot become text of the statement.
    const odd = buildSelect({ config: { engine: 'postgres', relation: 'o', columns: ['id'] }, keyColumns: [], cursorColumn: null, cursorKind: null, since: null, offset: '1; DROP' , limit: NaN });
    assert.match(odd.sql, /LIMIT 0 OFFSET 0$/);
});

test('the validator takes a database source by its words, refuses a query, a credential and a name that is no name', () => {
    const secrets = () => {};
    const errors = (c) => databaseConnectorErrors(c, 'connectors[0]', 100, secrets);
    assert.deepEqual(errors(connector(PG())), []);
    assert.ok(errors(connector(PG({ sql: 'SELECT * FROM users' }))).some((e) => /unknown keys: sql/.test(e)), 'free SQL is no word of a source');
    assert.ok(errors({ ...connector(PG()), query: 'SELECT 1' }).some((e) => /keys a database source does not take: query/.test(e)));
    assert.ok(errors({ ...connector(PG()), auth: { type: 'bearer' } }).some((e) => /does not take: auth/.test(e)), 'no credential of its own');
    assert.ok(errors(connector(PG({ connection: 'not-an-id' }))).some((e) => /saved database connections/.test(e)));
    assert.ok(errors(connector(PG({ engine: 'mysql' }))).some((e) => /engine must be one of postgres, firebird/.test(e)));
    assert.ok(errors(connector(PG({ relation: 'a\nb' }))).some((e) => /relation/.test(e)));
    assert.ok(errors(connector(PG({ columns: ['a', 'a'] }))).some((e) => /twice/.test(e)));
    assert.ok(errors(connector(PG({ columns: [] }))).some((e) => /1 to 400 column names/.test(e)));
    const firebird = { engine: 'firebird', relation: 'T', columns: ['A'] };
    assert.deepEqual(errors(connector(firebird)), []);
    assert.deepEqual(errors(connector({ ...firebird, connection: CONN })), []);
    assert.ok(errors(connector({ ...firebird, connection: 'invalid' })).some((e) => e.includes('saved database connections')));
    assert.equal(isIdentifier('x'.repeat(129)), false);
    assert.equal(isIdentifier('with\u0000nul'), false);
    for (const name of HOSTILE) assert.equal(isIdentifier(name), true, `${name} is a name: quoting makes it harmless`);
});

test('a read goes through the owner\'s connection only, as a page with the next one told, the cursor bound and the rows under the raw table\'s keys', async () => {
    const asked = [];
    const deps = {
        postgresCreds: async (owner, id) => (owner === OWNER && id === CONN ? { host: 'db.example.test', port: 5432, database: 'd', user: 'u', password: 'p', sslmode: 'require' } : null),
        firebirdCreds: async () => null,
        postgres: async (creds, sql, values, o) => {
            asked.push({ sql, values, o });
            return { rows: [1, 2, 3].map((n) => ({ OrderId: n, email: `p${n}@example.test`, changed_on: new Date(Date.UTC(2026, 11, 11, 10, n)) })), truncated: false };
        },
        firebird: async () => { throw new Error('not used'); },
    };
    process.env.STUDIO_WH_DB_PAGE_ROWS = '2';
    try {
        const read = databaseSourceReader(connector(PG()), APP, connector(PG()).load, deps);
        const first = await read(null, '2026-12-11T09:55:00.000Z');
        assert.equal(first.rows.length, 2, 'a page is the page size; the extra row only says there is more');
        assert.equal(first.next, '2');
        assert.deepEqual(first.rows[0], { order_id: 1, email: 'p1@example.test', changed_on: '2026-12-11T10:01:00.000Z' }, 'OrderId is read as order_id');
        assert.equal(asked[0].values[0], '2026-12-11T09:55:00.000Z');
        assert.match(asked[0].sql, /WHERE "changed_on" >= \$1::timestamptz ORDER BY "changed_on", "OrderId" LIMIT 3 OFFSET 0$/);
        assert.equal(asked[0].o.timeZone, 'Europe/Amsterdam');
        const last = await read('2', null);
        assert.match(asked[1].sql, /OFFSET 2$/);
        assert.equal(last.next, '4', 'three rows read of a page of two at 2: more follows from 4');
        // Someone else's connection id (a connection of another owner) reads nothing.
        const foreign = databaseSourceReader(connector(PG()), { ...APP, userId: 'someone-else' }, connector(PG()).load, deps);
        await assert.rejects(() => foreign(null, null), (e) => e instanceof DatabaseReadError && e.code === 'connection_unavailable');
        // A source that names the host it was set up on stops when the saved connection points elsewhere; the same host reads.
        const pinned = (server) => databaseSourceReader(connector(PG({ server })), APP, connector(PG()).load, deps);
        assert.equal((await pinned('db.example.test')(null, null)).rows.length, 2);
        await assert.rejects(() => pinned('other.example.test')(null, null), (e) => e instanceof DatabaseReadError && e.code === 'connection_moved');
    } finally {
        delete process.env.STUDIO_WH_DB_PAGE_ROWS;
    }
});

test('a key or change column that is not among the columns fails with a sentence, the wizard\'s first look needs none', async () => {
    const cols = columnsOf(PG(), { key: ['nothere'] });
    assert.deepEqual(cols, { missing: ['nothere'] });
    assert.ok(!('missing' in columnsOf(PG(), { key: ['probe'] })));
});

test('times are read in the zone of the source and written as ISO text; a date stays its text', () => {
    assert.equal(isoOfNaive('2026-12-11 10:00:00', 'UTC'), '2026-12-11T10:00:00.000Z');
    assert.equal(isoOfNaive('2026-12-11 10:00:00', 'Europe/Amsterdam'), '2026-12-11T09:00:00.000Z');
    assert.equal(isoOfNaive('2026-07-11 10:00:00.5', 'Europe/Amsterdam'), '2026-07-11T08:00:00.500Z');
    const { NaiveTimestamp } = require('../../core/sourceDatabases/postgresSourceClient.mts');
    const [row] = sourceRows([{ a: new NaiveTimestamp('2026-12-11 10:00:00'), b: '2026-12-11', c: 10n, d: Buffer.from('x') }], ['a', 'b', 'c', 'd'], 'Europe/Amsterdam');
    assert.deepEqual(row, { a: '2026-12-11T09:00:00.000Z', b: '2026-12-11', c: '10', d: null });
});

test('versions compare as numbers, times or text, and an unreadable version is the oldest', () => {
    assert.equal(newerVersion('9', '10', 'number'), 'b');
    assert.equal(newerVersion('9', '10', 'text'), 'a', 'as text "9" sorts after "10"');
    assert.equal(newerVersion('2026-12-11T10:00:00Z', '2026-12-11T09:00:00Z', 'timestamp'), 'a');
    assert.equal(newerVersion('x', '1', 'number'), 'b');
    assert.equal(newerVersion(null, null, 'number'), null);
});

test('the connection a person types is checked, and the answer of a browse is a sentence of ours when it fails', async () => {
    assert.ok('error' in checkNewConnection({ host: 'http://x', database: 'd', user: 'u', password: 'p' }), 'a scheme is not a host');
    assert.ok('error' in checkNewConnection({ host: 'x.example.test', port: 70000, database: 'd', user: 'u', password: 'p' }));
    assert.ok('error' in checkNewConnection({ host: 'x.example.test', database: 'd', user: 'u', password: '' }));
    const ok = checkNewConnection({ host: 'db.example.test', database: 'd', user: 'u', password: 'p' });
    assert.equal(ok.port, 5432);
    assert.equal(ok.sslmode, 'require');
    const deps = { postgresCreds: async () => null, firebirdCreds: async () => null, postgres: async () => { throw new Error('unused'); }, firebird: async () => { throw new Error('unused'); } };
    await assert.rejects(() => browseDatabase(OWNER, { engine: 'postgres', connection: CONN }, deps), (e) => e.code === 'connection_unavailable');
    await assert.rejects(() => browseDatabase(OWNER, { engine: 'firebird' }, deps), (e) => e.code === 'connection_unavailable');
    const rows = { postgresCreds: async () => ({ host: 'h', port: 5432, database: 'd', user: 'u', password: 'p', sslmode: 'require' }), firebirdCreds: async () => null, firebird: async () => ({ rows: [], truncated: false }),
        postgres: async (_c, sql, values) => ({ rows: sql.includes('information_schema.columns') ? [{ name: 'id', type: 'integer' }] : [{ schema: 'public', name: 'orders', kind: 'BASE TABLE' }, { schema: 'public', name: 'v', kind: 'VIEW' }], truncated: false, values }) };
    assert.deepEqual(await browseDatabase(OWNER, { engine: 'postgres', connection: CONN }, rows), { relations: [{ schema: 'public', name: 'orders', view: false }, { schema: 'public', name: 'v', view: true }] });
    assert.deepEqual(await browseDatabase(OWNER, { engine: 'postgres', connection: CONN, relation: 'orders' }, rows), { columns: [{ name: 'id', type: 'integer' }] });
});

test('a statement built from hostile names runs on a real PostgreSQL engine and reads exactly the rows it should: no name ends its identifier early, no value is read as SQL', async (t) => {
    const { usePglitePool } = require('../../testUtils/pglitePool');
    const { pg, close } = usePglitePool();
    t.after(close);
    const relation = 'ord"ers; DROP TABLE victim; --';
    const columns = ['i"d', "na'me", 'x"; DROP TABLE victim; --', 'changed'];
    const q = quoteIdentifier;
    await pg.exec('CREATE TABLE victim (id int)');
    await pg.exec(`CREATE SCHEMA ${q('sch"ema')}`);
    await pg.exec(`CREATE TABLE ${q('sch"ema')}.${q(relation)} (${columns.map((c, i) => `${q(c)} ${i === 3 ? 'timestamptz' : 'text'}`).join(', ')})`);
    await pg.exec(`INSERT INTO ${q('sch"ema')}.${q(relation)} VALUES ('1', 'a', 'x', '2026-01-01T00:00:00Z'), ('2', 'b', 'y', '2026-02-01T00:00:00Z'), ('3', 'c', 'z', '2026-03-01T00:00:00Z')`);
    const config = { engine: 'postgres', schema: 'sch"ema', relation, columns };
    const page = async (offset, limit, since) => {
        const built = buildSelect({ config, keyColumns: ['i"d'], cursorColumn: 'changed', cursorKind: 'timestamp', since, offset, limit });
        return (await pg.query(built.sql, built.values)).rows;
    };
    assert.deepEqual((await page(0, 10, '2026-01-15T00:00:00.000Z')).map((r) => r['i"d']), ['2', '3'], 'the cursor is a value: rows from it on');
    assert.deepEqual((await page(1, 1, null)).map((r) => r['i"d']), ['2'], 'a page by position over the order');
    assert.deepEqual((await pg.query('SELECT count(*)::int AS n FROM victim')).rows, [{ n: 0 }], 'the table named in a name is still there');
    const hostile = await page(0, 10, "2026-01-01T00:00:00Z'; DROP TABLE victim; --").catch((e) => e);
    assert.ok(hostile instanceof Error, 'a cursor that is no time is refused by the engine, not run as SQL');
    assert.deepEqual((await pg.query('SELECT count(*)::int AS n FROM victim')).rows, [{ n: 0 }]);
});
