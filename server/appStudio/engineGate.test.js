/**
 * The gate in front of features that need an app's data on Postgres: an app on
 * SQLite is refused with `engine_pg_required` (409), and on a Postgres server the
 * refusal says the data moves when the data model is saved (the notice's button).
 *
 * Run: node --test appStudio/engineGate.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';
require('../testUtils/routeHarness').recordDb();

const { assertPgEngine, pgEngineRefusal, ENGINE_PG_REQUIRED } = require('./engineGate.mts');

const deps = (appEngine, serverEngine = 'pg') => ({ appEngine: async () => appEngine, serverEngine: () => serverEngine });

test('an app on Postgres passes', async () => {
    assert.strictEqual(pgEngineRefusal('pg', 'pg'), null);
    await assertPgEngine({ id: 'a1' }, deps('pg'));
});

test('a SQLite app on a Postgres server gets engine_pg_required with the move', async () => {
    await assert.rejects(assertPgEngine({ id: 'a1' }, deps('sqlite')), (err) => {
        assert.strictEqual(err.status, 409);
        assert.strictEqual(err.code, ENGINE_PG_REQUIRED);
        assert.strictEqual(err.expose, true);
        assert.deepStrictEqual(err.details, { engine: 'sqlite', moveOnSave: true });
        assert.match(err.message, /save the data model to move it/);
        return true;
    });
});

test('a SQLite app on a SQLite server is refused without a move it cannot make', () => {
    const r = pgEngineRefusal('sqlite', 'sqlite');
    assert.deepStrictEqual(r.details, { engine: 'sqlite', moveOnSave: false });
    assert.match(r.message, /administrator/);
});

test('an app without a known engine is treated as not on Postgres', () => {
    assert.strictEqual(pgEngineRefusal(null, 'pg').code, ENGINE_PG_REQUIRED);
});
