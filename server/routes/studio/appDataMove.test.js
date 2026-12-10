/**
 * The data model's side of an app whose data is not on Postgres yet, on a Postgres server
 * (routes/studio/appDataMove.mts, called by appDataAdmin.js getSchema / putSchema):
 *   - GET /schema tells the owner where the data is and, per field, why the move failed;
 *   - PUT /schema saves by moving: a moved app answers like any save, a refused move answers 422
 *     migration_failed with every field, a change the move cannot carry answers 422 with a sentence;
 *   - an app that is on Postgres (or a server on SQLite) saves the ordinary way;
 *   - a data request for an app that was not moved answers 503 engine_not_moved with its sentence.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studio/appDataMove.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const OWNER = 'owner-1';
const APP = { id: 'app-1', userId: OWNER, name: 'Bikes' };
const { _setMoveDepsForTests, engineFieldsOf, saveByMoving, ANSWERED } = require('./appDataMove.mts');
const { handleErr } = require('./appDataContext');
const { refusedMessage } = require('../../core/dataEngine/studioPgMoveProblems.mts');
const { createPgAppEngine } = require('../../stores/lib/pgAppEngine');

/** @type {import('../../core/dataEngine/studioPgMoveProblems.mts').MoveProblem[]} */
const PROBLEMS = [{ table: 'bikes', tableId: 'tbl_bikes01', field: 'size_code', fieldId: 'fld_odd001', reasonId: 'unknown_function', reason: 'The expression calls a function this database does not have.' }];

/** @type {any[]} */
let moveCalls = [];

/** @param {{ server?: string, engine?: string, migrating?: boolean, out?: any }} o */
function useDeps({ server = 'pg', engine = 'sqlite', migrating = false, out = { ok: true, version: 6, result: {} } } = {}) {
    moveCalls = [];
    _setMoveDepsForTests({
        serverEngine: () => server,
        migrating: () => migrating,
        engineState: async () => ({ engine, error: engine === 'pg' ? null : 'refused', problems: engine === 'pg' ? [] : PROBLEMS, migratedAt: null }),
        saveAndMove: async (input) => { moveCalls.push(input); return out; },
        invalidate: () => undefined,
    });
}

function mockRes() {
    return {
        statusCode: 200,
        /** @type {any} */ body: undefined,
        status(/** @type {number} */ code) { this.statusCode = code; return this; },
        json(/** @type {unknown} */ payload) { this.body = payload; return this; },
    };
}

const MODEL = { tables: [{ id: 'tbl_bikes01', key: 'bikes', fields: [{ id: 'fld_brand1', key: 'brand', type: 'text' }] }] };

test.afterEach(() => { _setMoveDepsForTests(null); });

/** PUT /schema's call: what it answered here, and the response. */
async function put(/** @type {Record<string, unknown>} */ body) {
    const res = mockRes();
    const out = await saveByMoving(/** @type {any} */ (res), /** @type {any} */ (APP), /** @type {any} */ (body.model), body);
    return { out, res };
}

test('GET /schema tells the owner the data is not on Postgres yet, and per field why', async () => {
    useDeps();
    assert.deepEqual(await engineFieldsOf(/** @type {any} */ (APP)), {
        engine: 'sqlite', engineMoveOnSave: true, engineMigrationError: refusedMessage(PROBLEMS), engineMigrationProblems: PROBLEMS,
    });
});

test('GET /schema never hands the stored error itself to the client: it can name hosts, paths or a row value', async () => {
    useDeps();
    _setMoveDepsForTests({
        serverEngine: () => 'pg', migrating: () => false, saveAndMove: async () => ({}), invalidate: () => undefined,
        engineState: async () => ({ engine: 'sqlite', error: 'connect ECONNREFUSED 10.1.2.3:9000 bucket internal-bucket', problems: [], migratedAt: null }),
    });
    const body = await engineFieldsOf(/** @type {any} */ (APP));
    assert.ok(body.engineMigrationError, 'it still says the move failed');
    assert.doesNotMatch(body.engineMigrationError, /ECONNREFUSED|10\.1\.2\.3|bucket/);
});

test('GET /schema of an app on Postgres says so and nothing more', async () => {
    useDeps({ engine: 'pg' });
    const body = await engineFieldsOf(/** @type {any} */ (APP));
    assert.deepEqual([body.engine, body.engineMoveOnSave, body.engineMigrationError, body.engineMigrationProblems], ['pg', false, null, []]);
});

test('PUT /schema of an app not on Postgres saves by moving and answers like any save', async () => {
    useDeps();
    const { out, res } = await put({ model: MODEL, expectedVersion: 5 });
    assert.equal(res.body, undefined, 'putSchema answers it, as it answers any save');
    assert.deepEqual({ ...out, report: undefined }, { ok: true, version: 6, report: undefined, moved: true });
    assert.deepEqual(out.report.converted, [], 'a move converts nothing');
    assert.deepEqual(moveCalls.map((c) => [c.appId, c.ownerId, c.expectedVersion, c.dryRun]), [[APP.id, OWNER, 5, false]]);
});

test('PUT /schema that moved values stored as empty says how many, in the log and in the answer (counts only, no values)', async (t) => {
    const result = {
        coercionCount: 3, coercionFallbacks: [{ table: 'bikes', rowId: 'b1', column: 'frame_size', reason: 'not a number, stored as empty' }],
        danglingRelations: [{ table: 'bikes', column: 'brand_ref', rows: 2, sampleRowIds: ['b1', 'b2'] }],
    };
    useDeps({ out: { ok: true, version: 6, result } });
    const warn = t.mock.method(console, 'warn', () => {});
    const { out } = await put({ model: MODEL, expectedVersion: 5 });
    assert.deepEqual(out.report.emptied, { values: 3, relations: 2 });
    const lines = warn.mock.calls.map((c) => c.arguments.map(String).join(' '));
    assert.deepEqual(lines, [`[StudioAppData] app ${APP.id}: 3 values did not fit their field type and 2 relation values pointed at a missing row; they were stored as empty`]);

    const dry = await put({ model: MODEL, expectedVersion: 5, dryRun: true });
    assert.equal(dry.out, ANSWERED);
    assert.deepEqual(dry.res.body.report.emptied, { values: 3, relations: 2 }, 'a dry run says it before anything is written');
});

test('PUT /schema that moved every value as it was logs nothing about values', async (t) => {
    useDeps({ out: { ok: true, version: 6, result: { coercionCount: 0, coercionFallbacks: [], danglingRelations: [] } } });
    const warn = t.mock.method(console, 'warn', () => {});
    const { out } = await put({ model: MODEL, expectedVersion: 5 });
    assert.deepEqual(out.report.emptied, { values: 0, relations: 0 });
    assert.equal(warn.mock.calls.length, 0);
});

test('PUT /schema whose move Postgres still refuses answers 422 migration_failed with every field', async () => {
    useDeps({ out: { ok: false, problems: PROBLEMS, message: 'refused' } });
    const { out, res } = await put({ model: MODEL });
    assert.equal(out, ANSWERED);
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.code, 'migration_failed');
    assert.deepEqual(res.body.problems, PROBLEMS);
    assert.deepEqual(res.body.failure, { tableId: 'tbl_bikes01', table: 'bikes', fieldId: 'fld_odd001', field: 'size_code', kind: 'move', reason: 'unknown_function', message: PROBLEMS[0].reason, code: '' });
});

test('PUT /schema with a change the move cannot carry answers 422 with what to do', async () => {
    useDeps({ out: { ok: false, unmovable: [{ kind: 'field_key', table: 'bikes', field: 'brand', from: 'brand', to: 'make' }] } });
    const { out, res } = await put({ model: MODEL });
    assert.equal(out, ANSWERED);
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.code, 'move_unmovable');
    assert.match(res.body.errors[0], /"bikes\.brand" cannot be renamed to "make".*Save the other changes first/);
});

test('PUT /schema of an app on Postgres, or on a SQLite server, or while a pass runs, saves the ordinary way', async () => {
    for (const o of [{ engine: 'pg' }, { server: 'sqlite' }, { migrating: true }]) {
        useDeps(o);
        const { out } = await put({ model: MODEL });
        assert.equal(out, null, 'null: putSchema saves the ordinary way');
        assert.equal(moveCalls.length, 0, JSON.stringify(o));
    }
});

test('a data request for an app that was not moved answers 503 engine_not_moved with its sentence', async () => {
    const engine = createPgAppEngine({
        runQuery: async () => ({ rows: [] }),
        getClient: async () => ({
            query: async (/** @type {string} */ sql) => (sql.includes('FROM studio_apps') ? { rows: [{ user_id: OWNER, engine: 'sqlite' }] } : { rows: [] }),
            release() {},
        }),
        logPrefix: 'StudioAppDB', entityLabel: 'Studio App DB', schemaFor: (/** @type {string} */ id) => `app_${id}`,
    });
    /** @type {any} */
    let refused = null;
    try { await engine.query(OWNER, APP.id, 'SELECT 1'); } catch (e) { refused = e; }
    assert.throws(() => handleErr(/** @type {any} */ (mockRes()), refused, 'x'), (/** @type {any} */ thrown) => {
        assert.deepEqual([thrown.status, thrown.code], [503, 'engine_not_moved']);
        assert.equal(thrown.message, 'The data of this app could not be moved to the new database yet. The owner can open the data model to see why.');
        return true;
    });
});
