/**
 * Upsert by key (upsertByKey.mts) on both engines (SQLite in memory and Postgres through PGlite),
 * through the real create path for the new rows: one row per key after any number of runs,
 * unchanged rows left exactly as stored, changed rows updated in the fields they carry only, keys
 * compared as text, and no record trigger for any of it.
 *
 * Run: cd server && node --test appStudio/actionExecutor/upsertByKey.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootLinkedEngines, useEngineAsAppStore } = require('../../testUtils/linkedEngines.testkit');
const { standInOutbox } = require('../../testUtils/recordOutboxStandIn.testkit');
const { validateDataModel } = require('../dataModel');
const { upsertRowsByKey, ensureKeyIndex, keyIndexName, foldByKey, keyText, canonical } = require('./upsertByKey.mts');

const app = { id: 'app-upsert', userId: 'owner-1', organizationId: 'org-1' };
const viewer = { id: 'owner-1', role: 'owner' };
const PRICES = {
    id: 'tbl_prc00001', key: 'prices', name: 'Prices',
    fields: [
        { id: 'fld_prccode1', key: 'code', name: 'Code', type: 'text' },
        { id: 'fld_prcsupp1', key: 'supplier', name: 'Supplier', type: 'text' },
        { id: 'fld_prcpric1', key: 'price', name: 'Price', type: 'number' },
        { id: 'fld_prcnote1', key: 'note', name: 'Note', type: 'text' },
    ],
};
const MODEL = { modelVersion: 1, tables: [PRICES] };
const outbox = standInOutbox(() => [{ appId: app.id, triggerId: 'on_prices', config: { tableId: PRICES.id, on: ['create', 'update', 'delete'] } }]);

const closers = [];
let engines;
test.after(async () => { outbox.restore(); for (const close of closers) await close(); });

test('(setup) the model on both engines', async () => {
    assert.deepEqual(validateDataModel(MODEL).errors, []);
    engines = await bootLinkedEngines(MODEL, closers);
});

async function onBoth(fn) {
    for (const engine of Object.values(engines)) {
        await engine.run('DELETE FROM "prices"', []);
        outbox.install();
        const restore = useEngineAsAppStore(engine);
        try { await fn(engine); } finally { restore(); }
    }
}

const upsert = (rows, keyFields = ['code'], extra = {}) => upsertRowsByKey(app, MODEL, PRICES, rows, { keyFields, viewer, ...extra });
const all = (engine) => engine.all('SELECT code, supplier, price, note, updated_at FROM "prices" ORDER BY code, supplier', []);
const counts = (r) => ({ inserted: r.inserted.length, updated: r.updated, unchanged: r.unchanged, folded: r.folded, emptyKeys: r.emptyKeys });

test('the same rows twice leave one row per key, and the second run changes nothing (same updated_at)', async () => {
    await onBoth(async (engine) => {
        const rows = [{ code: 'A1', price: 1.5 }, { code: 'A2', price: 2 }];
        assert.deepEqual(counts(await upsert(rows)), { inserted: 2, updated: 0, unchanged: 0, folded: 0, emptyKeys: 0 });
        const before = await all(engine);
        await new Promise((r) => setTimeout(r, 5));
        assert.deepEqual(counts(await upsert(rows)), { inserted: 0, updated: 0, unchanged: 2, folded: 0, emptyKeys: 0 }, engine.dialect);
        assert.deepEqual(await all(engine), before, `${engine.dialect}: nothing rewritten`);
        assert.equal(outbox.recorded.length, 0, 'no record trigger fires for an upsert');
    });
});

test('a changed row is updated in the fields it carries only; a new key is inserted', async () => {
    await onBoth(async (engine) => {
        await upsert([{ code: 'A1', price: 1, note: 'kept by hand' }]);
        const r = await upsert([{ code: 'A1', price: 3 }, { code: 'B7', price: 4 }]);
        assert.deepEqual(counts(r), { inserted: 1, updated: 1, unchanged: 0, folded: 0, emptyKeys: 0 }, engine.dialect);
        const rows = await all(engine);
        assert.deepEqual(rows.map((x) => [x.code, Number(x.price), x.note]), [['A1', 3, 'kept by hand'], ['B7', 4, null]], engine.dialect);
    });
});

test('the same key twice in one call: the last one wins and the first is counted as folded; empty keys are skipped', async () => {
    await onBoth(async (engine) => {
        const r = await upsert([{ code: 'A1', price: 1 }, { code: '  ', price: 9 }, { price: 8 }, { code: 'A1', price: 2 }]);
        assert.deepEqual(counts(r), { inserted: 1, updated: 0, unchanged: 0, folded: 1, emptyKeys: 2 }, engine.dialect);
        assert.deepEqual((await all(engine)).map((x) => [x.code, Number(x.price)]), [['A1', 2]]);
    });
});

test('keys are compared as text exactly: trimmed, case kept, leading zeros kept', async () => {
    await onBoth(async (engine) => {
        await upsert([{ code: '00000010', price: 1 }, { code: 'abc', price: 1 }]);
        const r = await upsert([{ code: ' 00000010 ', price: 1 }, { code: '10', price: 1 }, { code: 'ABC', price: 1 }]);
        assert.deepEqual(counts(r), { inserted: 2, updated: 0, unchanged: 1, folded: 0, emptyKeys: 0 }, engine.dialect);
        assert.deepEqual((await all(engine)).map((x) => x.code), ['00000010', '10', 'ABC', 'abc']);
    });
});

test('a composite key matches on all its fields', async () => {
    await onBoth(async (engine) => {
        await upsert([{ code: 'A1', supplier: 'North', price: 1 }, { code: 'A1', supplier: 'South', price: 2 }], ['code', 'supplier']);
        const r = await upsert([{ code: 'A1', supplier: 'South', price: 5 }, { code: 'A1', supplier: 'East', price: 6 }], ['code', 'supplier']);
        assert.deepEqual(counts(r), { inserted: 1, updated: 1, unchanged: 0, folded: 0, emptyKeys: 0 }, engine.dialect);
        assert.deepEqual((await all(engine)).map((x) => [x.supplier, Number(x.price)]), [['East', 6], ['North', 1], ['South', 5]]);
    });
});

test('a key met again in a later call of the same run is written (last wins) and counted as folded', async () => {
    await onBoth(async (engine) => {
        const seen = new Set();
        await upsert([{ code: 'A1', price: 1 }], ['code'], { seen });
        const r = await upsert([{ code: 'A1', price: 2 }, { code: 'A2', price: 1 }], ['code'], { seen });
        assert.deepEqual(counts(r), { inserted: 1, updated: 0, unchanged: 0, folded: 1, emptyKeys: 0 }, engine.dialect);
        assert.deepEqual((await all(engine)).map((x) => [x.code, Number(x.price)]), [['A1', 2], ['A2', 1]]);
    });
});

test('a dry run counts and writes nothing', async () => {
    await onBoth(async (engine) => {
        await upsert([{ code: 'A1', price: 1 }]);
        const r = await upsert([{ code: 'A1', price: 2 }, { code: 'A2', price: 1 }, { code: 'A2', price: 3 }], ['code'], { dryRun: true });
        assert.deepEqual({ ...counts(r), wouldInsert: r.wouldInsert }, { inserted: 0, updated: 1, unchanged: 0, folded: 1, emptyKeys: 0, wouldInsert: 1 });
        assert.deepEqual((await all(engine)).map((x) => [x.code, Number(x.price)]), [['A1', 1]], engine.dialect);
    });
});

test('the key index is created for the key, and dropped when the key changes or goes', async () => {
    await onBoth(async (engine) => {
        const names = async () => (engine.dialect === 'pg'
            ? await engine.all("SELECT indexname AS name FROM pg_indexes WHERE tablename = 'prices'", [])
            : await engine.all("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'prices'", []))
            .map((r) => r.name).filter((n) => n.startsWith('bfkey_')).sort();
        const one = keyIndexName(PRICES, ['code']);
        const two = keyIndexName(PRICES, ['code', 'supplier']);
        assert.equal((await ensureKeyIndex(app, PRICES, ['code'])).created, one);
        assert.equal((await ensureKeyIndex(app, PRICES, ['code'])).created, null, 'already there');
        assert.deepEqual(await names(), [one], engine.dialect);
        assert.deepEqual((await ensureKeyIndex(app, PRICES, ['code', 'supplier'])).dropped, [one]);
        assert.deepEqual(await names(), [two]);
        assert.deepEqual((await ensureKeyIndex(app, PRICES, null)).dropped, [two]);
        assert.deepEqual(await names(), []);
    });
});

test('the pure parts: key text, folding, canonical values', () => {
    assert.equal(keyText(' 0010 '), '0010');
    assert.equal(keyText(10), '10');
    assert.equal(keyText(null), '');
    const { byKey, emptyKeys, folded } = foldByKey([{ k: 'a', v: 1 }, { k: '', v: 2 }, { k: 'a', v: 3 }], ['k']);
    assert.deepEqual([[...byKey.values()], emptyKeys, folded], [[{ k: 'a', v: 3 }], 1, 1]);
    assert.equal(canonical('13.50', 'number'), canonical(13.5, 'number'));
    assert.equal(canonical(new Date('2026-01-15T00:00:00Z'), 'date'), '2026-01-15');
    assert.equal(canonical(1, 'bool'), canonical(true, 'bool'));
    assert.equal(canonical('', 'text'), null);
});
