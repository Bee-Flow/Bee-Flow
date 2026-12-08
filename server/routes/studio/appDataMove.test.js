/**
 * The data model routes for an app whose data is not on Postgres yet, on a Postgres server
 * (routes/studio/appDataMove.mts through appDataAdmin.js getSchema / putSchema):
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

const stub = (/** @type {string} */ p, /** @type {unknown} */ exports) => {
    const filename = require.resolve(p);
    require.cache[filename] = /** @type {any} */ ({ id: filename, filename, loaded: true, exports });
};

const OWNER = 'owner-1';
const APP = { id: 'app-1', userId: OWNER, name: 'Bikes' };
/** @type {Array<{ appId: string, model: unknown }>} */
const ordinarySaves = [];

stub('../../stores/studioAppStore', {
    getStudioApp: async (/** @type {string} */ id) => (id === APP.id ? APP : null),
    canWriteStudioApp: (/** @type {{ userId: string }} */ app, /** @type {string} */ userId) => app.userId === userId,
    canReadStudioApp: () => false,
});
stub('../../stores/studioAppDataStore', {
    getDataModel: async () => ({ model: { tables: [] }, modelVersion: 5 }),
    saveDataModel: async (/** @type {string} */ appId, /** @type {string} */ _owner, /** @type {unknown} */ model) => { ordinarySaves.push({ appId, model }); return { ok: true, version: 6, report: null }; },
    reconcileSyncStates: async () => undefined,
});

const { getSchema, putSchema } = require('./appDataAdmin');
const { _setMoveDepsForTests } = require('./appDataMove.mts');
const { handleErr } = require('./appDataContext');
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

const req = (/** @type {unknown} */ body) => /** @type {any} */ ({ params: { id: APP.id }, session: { user: { id: OWNER } }, body });
const MODEL = { tables: [{ id: 'tbl_bikes01', key: 'bikes', fields: [{ id: 'fld_brand1', key: 'brand', type: 'text' }] }] };

test.afterEach(() => { _setMoveDepsForTests(null); ordinarySaves.length = 0; });

test('GET /schema tells the owner the data is not on Postgres yet, and per field why', async () => {
    useDeps();
    const res = mockRes();
    await getSchema(req(undefined), /** @type {any} */ (res));
    assert.deepEqual(res.body, {
        model: { tables: [] }, modelVersion: 5,
        engine: 'sqlite', engineMoveOnSave: true, engineMigrationError: 'refused', engineMigrationProblems: PROBLEMS,
    });
});

test('GET /schema of an app on Postgres says so and nothing more', async () => {
    useDeps({ engine: 'pg' });
    const res = mockRes();
    await getSchema(req(undefined), /** @type {any} */ (res));
    assert.deepEqual([res.body.engine, res.body.engineMoveOnSave, res.body.engineMigrationError, res.body.engineMigrationProblems], ['pg', false, null, []]);
});

test('PUT /schema of an app not on Postgres saves by moving and answers like any save', async () => {
    useDeps();
    const res = mockRes();
    await putSchema(req({ model: MODEL, expectedVersion: 5 }), /** @type {any} */ (res));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.version, 6);
    assert.equal(res.body.moved, true);
    assert.deepEqual(moveCalls.map((c) => [c.appId, c.ownerId, c.expectedVersion, c.dryRun]), [[APP.id, OWNER, 5, false]]);
    assert.equal(ordinarySaves.length, 0, 'the SQLite file is not saved to');
});

test('PUT /schema whose move Postgres still refuses answers 422 migration_failed with every field', async () => {
    useDeps({ out: { ok: false, problems: PROBLEMS, message: 'refused' } });
    const res = mockRes();
    await putSchema(req({ model: MODEL }), /** @type {any} */ (res));
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.code, 'migration_failed');
    assert.deepEqual(res.body.problems, PROBLEMS);
    assert.deepEqual(res.body.failure, { tableId: 'tbl_bikes01', table: 'bikes', fieldId: 'fld_odd001', field: 'size_code', kind: 'move', reason: 'unknown_function', message: PROBLEMS[0].reason, code: '' });
});

test('PUT /schema with a change the move cannot carry answers 422 with what to do', async () => {
    useDeps({ out: { ok: false, unmovable: [{ kind: 'field_key', table: 'bikes', field: 'brand', from: 'brand', to: 'make' }] } });
    const res = mockRes();
    await putSchema(req({ model: MODEL }), /** @type {any} */ (res));
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.code, 'move_unmovable');
    assert.match(res.body.errors[0], /"bikes\.brand" cannot be renamed to "make".*Save the other changes first/);
});

test('PUT /schema of an app on Postgres, or on a SQLite server, or while a pass runs, saves the ordinary way', async () => {
    for (const o of [{ engine: 'pg' }, { server: 'sqlite' }, { migrating: true }]) {
        useDeps(o);
        await putSchema(req({ model: MODEL }), /** @type {any} */ (mockRes()));
        assert.equal(moveCalls.length, 0, JSON.stringify(o));
    }
    assert.equal(ordinarySaves.length, 3);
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
