/**
 * A connector sync in 'replace' mode against both real engines (SQLite in memory and Postgres
 * through PGlite), through the real create path: the table is emptied and refilled in ONE
 * transaction, so a write that fails leaves the old rows in place, and a full run of rows (the
 * delete included) fits in what one transaction takes. And an owner who may not sync writes
 * nothing and reads nothing. The sync state store is a stand-in; the rows are real.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/connectorSync.replace.engines.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { linkedEnginesFor, onEachEngine } = require('../testUtils/linkedEngines.testkit');
const { writeRecordBatch } = require('./actionExecutor/records');
const { syncConnector } = require('./connectorSync');

const app = { id: 'app-rep', userId: 'owner-1', organizationId: 'org-1' };
const ITEMS = {
    id: 'tbl_rep00001', key: 'items', name: 'Items',
    fields: [
        { id: 'fld_repcode1', key: 'code', name: 'Code', type: 'text', unique: true },
        { id: 'fld_repname1', key: 'name', name: 'Name', type: 'text' },
    ],
};
const MODEL = { modelVersion: 1, tables: [ITEMS] };
const CONNECTOR = { id: 'conn_rep001', kind: 'rest', sync: { tableId: ITEMS.id, mode: 'replace', intervalMinutes: 60 } };

const setup = linkedEnginesFor(MODEL);

/** The seams a run needs besides the real writes: a claim, a beat, a finish, and the source. */
function deps(rows, extra = {}) {
    const calls = { ran: 0, finished: [] };
    return {
        calls,
        deps: {
            ensureLabelColumns: async (_a, model) => model,
            claimSync: async () => ({ claimToken: 'tok-1', consecutiveErrors: 0, watermark: null }),
            touchSync: async () => true,
            finishSync: async (_a, _c, state) => { calls.finished.push(state); return { ok: true }; },
            ownerRefusal: async () => null,
            setRowCount: async () => {},
            runConnector: async () => { calls.ran += 1; return { rows }; },
            writeRecordBatch,
            ...extra,
        },
    };
}

const codes = async (engine) => (await engine.all('SELECT code FROM "items" ORDER BY code', [])).map((r) => r.code);
const seed = () => writeRecordBatch(app, MODEL, ITEMS, [{ code: 'old-1', name: 'A' }, { code: 'old-2', name: 'B' }], { viewer: { id: app.userId, role: 'owner' } });

test('a replace swaps the old rows for the new ones', async () => {
    await onEachEngine(setup.engines, ['items'], async (engine) => {
        await seed();
        const { deps: d } = deps([{ code: 'new-1', name: 'X' }, { code: 'new-2', name: 'Y' }]);
        const res = await syncConnector(app, MODEL, CONNECTOR, { _deps: d });
        assert.equal(res.inserted, 2, engine.dialect);
        assert.deepEqual(await codes(engine), ['new-1', 'new-2'], engine.dialect);
    });
});

test('a replace whose write fails in the database leaves the old rows in place', async () => {
    await onEachEngine(setup.engines, ['items'], async (engine) => {
        await seed();
        // Two rows with the same unique code: the second insert fails inside the transaction.
        const { deps: d, calls } = deps([{ code: 'dup', name: 'X' }, { code: 'dup', name: 'Y' }]);
        await assert.rejects(syncConnector(app, MODEL, CONNECTOR, { _deps: d }));
        assert.deepEqual(await codes(engine), ['old-1', 'old-2'], `${engine.dialect}: the delete went back with the failed insert`);
        assert.equal(calls.finished.at(-1).status, 'error');
        assert.equal(calls.finished.at(-1).claimToken, 'tok-1', 'the failure is recorded by the claim holder only');
    });
});

test('a full run of 500 rows replaces in one transaction, the delete included', async () => {
    await onEachEngine(setup.engines, ['items'], async (engine) => {
        await seed();
        const rows = Array.from({ length: 500 }, (_, i) => ({ code: `c${String(i).padStart(4, '0')}`, name: `n${i}` }));
        const { deps: d } = deps(rows);
        const res = await syncConnector(app, MODEL, CONNECTOR, { _deps: d });
        assert.equal(res.inserted, 500, engine.dialect);
        const n = Number((await engine.all('SELECT COUNT(*) AS n FROM "items"', []))[0].n);
        assert.equal(n, 500, engine.dialect);
    });
});

test('an owner who may not sync reads nothing and writes nothing; the run records why', async () => {
    for (const code of ['owner_inactive', 'capability_off']) {
        await onEachEngine(setup.engines, ['items'], async (engine) => {
            await seed();
            const { deps: d, calls } = deps([{ code: 'new-1' }], { ownerRefusal: async () => ({ code, message: 'no' }) });
            await assert.rejects(syncConnector(app, MODEL, CONNECTOR, { _deps: d }), (e) => e.code === code && e.status === 403);
            assert.equal(calls.ran, 0, `${engine.dialect}: the source was not read`);
            assert.deepEqual(await codes(engine), ['old-1', 'old-2'], engine.dialect);
            assert.equal(calls.finished.at(-1).errorCode, code);
        });
    }
});
