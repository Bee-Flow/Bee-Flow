/**
 * Guarded updates of many rows (guardedUpdates.mts) on both engines (SQLite in memory and Postgres
 * through PGlite, each refusing a batch of more than MAX_BATCH_STATEMENTS statements as the real
 * engines do).
 *
 * What it pins: more changed rows than one batch takes are written; on Postgres set-based (one
 * statement per SET_ROWS rows, one batch); the guard holds per row (a row whose values are stored
 * already keeps its updated_at and is not counted); every field type lands as the per-row form
 * stores it; rows that carry different fields and a row id twice in one set are written right.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/actionExecutor/guardedUpdates.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootLinkedEngines, onEachEngine } = require('../../testUtils/linkedEngines.testkit');
const { validateDataModel } = require('../dataModel');
const { runGuardedUpdates, compileGuardedUpdate, SET_ROWS } = require('./guardedUpdates.mts');
const { MAX_BATCH_STATEMENTS } = require('../../stores/lib/appEngineLimits.mts');

const ITEMS = {
    id: 'tbl_gup00001', key: 'items', name: 'Items',
    fields: [
        { id: 'fld_gupname1', key: 'name', name: 'Name', type: 'text' },
        { id: 'fld_gupqty01', key: 'qty', name: 'Qty', type: 'number', subtype: 'integer' },
        { id: 'fld_guppric1', key: 'price', name: 'Price', type: 'number' },
        { id: 'fld_gupact01', key: 'active', name: 'Active', type: 'bool' },
        { id: 'fld_gupday01', key: 'day', name: 'Day', type: 'date' },
        { id: 'fld_gupat001', key: 'at', name: 'At', type: 'datetime' },
        { id: 'fld_guptags1', key: 'tags', name: 'Tags', type: 'multiselect', options: ['red', 'blue'] },
        { id: 'fld_gupjson1', key: 'meta', name: 'Meta', type: 'json' },
    ],
};
const MODEL = { modelVersion: 1, tables: [ITEMS] };
const OLD_STAMP = '2001-01-01T00:00:00.000Z';

const closers = [];
let engines;
test.after(async () => { for (const end of closers.reverse()) await end(); });

test('(setup) the model on both engines', async () => {
    assert.deepEqual(validateDataModel(MODEL).errors, []);
    engines = await bootLinkedEngines(MODEL, closers);
});

const idOf = (i) => `row_${String(i).padStart(6, '0')}`;

/** `n` stored rows with a name and an old updated_at. */
async function seed(engine, n) {
    for (let i = 0; i < n; i += 1) await engine.run('INSERT INTO "items" (id, name, qty, updated_at) VALUES (?, ?, ?, ?)', [idOf(i), `item ${i}`, i, OLD_STAMP]);
}

function counting(engine) {
    const calls = [];
    return { calls, deps: { dialect: engine.dialect, batch: (statements) => { calls.push(statements.length); return engine.batch(statements); } } };
}

test('more changed rows than one batch takes are all written, and counted', async () => {
    await onEachEngine(engines, ['items'], async (engine) => {
        const n = MAX_BATCH_STATEMENTS * 2 + 50;
        await seed(engine, n);
        const rows = Array.from({ length: n }, (_, i) => ({ id: idOf(i), values: { name: `renamed ${i}` } }));
        const { calls, deps } = counting(engine);
        assert.deepEqual(await runGuardedUpdates(ITEMS, [rows], deps), [n], engine.dialect);
        if (engine.dialect === 'pg') assert.deepEqual(calls, [Math.ceil(n / SET_ROWS)], 'set-based: one statement per SET_ROWS rows, one batch');
        else assert.deepEqual(calls, [MAX_BATCH_STATEMENTS, MAX_BATCH_STATEMENTS, 50]);
        const renamed = await engine.all('SELECT COUNT(*) AS n FROM "items" WHERE name LIKE ?', ['renamed %']);
        assert.equal(Number(renamed[0].n), n);
    });
});

test('the guard holds per row: a row whose values are stored is not written, and the counts are per set', async () => {
    await onEachEngine(engines, ['items'], async (engine) => {
        await seed(engine, 4);
        const sets = [
            [{ id: idOf(0), values: { name: 'item 0', qty: 0 } }, { id: idOf(1), values: { name: 'new 1', qty: 1 } }],
            [{ id: idOf(2), values: { qty: 2 } }, { id: idOf(3), values: { qty: 30 } }, { id: 'row_missing', values: { qty: 5 } }],
        ];
        assert.deepEqual(await runGuardedUpdates(ITEMS, sets, { dialect: engine.dialect, batch: (st) => engine.batch(st) }), [1, 1], engine.dialect);
        const stored = await engine.all('SELECT id, name, qty, updated_at FROM "items" ORDER BY id', []);
        const stamp = (v) => (v instanceof Date ? v.toISOString() : String(v));
        assert.equal(stamp(stored[0].updated_at).slice(0, 4), '2001', 'unchanged row keeps its updated_at');
        assert.equal(stamp(stored[2].updated_at).slice(0, 4), '2001');
        assert.notEqual(stamp(stored[1].updated_at).slice(0, 4), '2001', 'a changed row gets a new updated_at');
        assert.deepEqual(stored.map((r) => [r.name, Number(r.qty)]), [['item 0', 0], ['new 1', 1], ['item 2', 2], ['item 3', 30]]);
    });
});

test('every field type lands as the per-row update stores it', async () => {
    await onEachEngine(engines, ['items'], async (engine) => {
        await seed(engine, 3);
        const values = { name: 'Ünïcode "quoted" \'x\'', qty: 12, price: 0.1 + 0.2, active: true, day: '2026-03-04', at: '2026-03-04T05:06:07.000Z', tags: ['red', 'blue'], meta: '{"a":[1,2]}' };
        const empty = { name: null, qty: null, price: null, active: false, day: null, at: null, tags: null, meta: null };
        const deps = { dialect: engine.dialect, batch: (st) => engine.batch(st) };
        await runGuardedUpdates(ITEMS, [[{ id: idOf(0), values }, { id: idOf(1), values: empty }]], deps);
        // The reference: the same values through the per-row statement.
        const one = compileGuardedUpdate(ITEMS, idOf(2), values, engine.dialect);
        await engine.batch([one]);
        const read = await engine.all('SELECT name, qty, price, active, day, at, tags, meta FROM "items" WHERE id IN (?, ?) ORDER BY id', [idOf(0), idOf(2)]);
        assert.deepEqual(read[0], read[1], `${engine.dialect}: set-based equals per row`);
        const blank = (await engine.all('SELECT name, qty, active, tags FROM "items" WHERE id = ?', [idOf(1)]))[0];
        assert.deepEqual([blank.name, blank.qty, blank.tags], [null, null, null]);
        // Written again with the same values: nothing changes.
        assert.deepEqual(await runGuardedUpdates(ITEMS, [[{ id: idOf(0), values }, { id: idOf(1), values: empty }]], deps), [0]);
    });
});

test('rows carrying different fields, and one row id twice in a set, are written right', async () => {
    await onEachEngine(engines, ['items'], async (engine) => {
        await seed(engine, 3);
        const rows = [
            { id: idOf(0), values: { name: 'a' } },
            { id: idOf(1), values: { qty: 9 } },
            { id: idOf(0), values: { name: 'b' } },
            { id: idOf(2), values: { name: 'c', qty: 7 } },
        ];
        await runGuardedUpdates(ITEMS, [rows], { dialect: engine.dialect, batch: (st) => engine.batch(st) });
        const stored = await engine.all('SELECT name, qty FROM "items" ORDER BY id', []);
        assert.deepEqual(stored.map((r) => [r.name, Number(r.qty)]), [['b', 0], ['item 1', 9], ['c', 7]], engine.dialect);
    });
});

test('a batch that fails after another committed says what that one changed', async () => {
    await onEachEngine(engines, ['items'], async (engine) => {
        await seed(engine, MAX_BATCH_STATEMENTS + 10);
        // Two sets: on Postgres one statement each, on SQLite more statements than one batch.
        const rows = Array.from({ length: MAX_BATCH_STATEMENTS + 10 }, (_, i) => ({ id: idOf(i), values: { name: `x ${i}` } }));
        let calls = 0;
        const batch = (st) => { calls += 1; if (calls === 2) throw new Error('away'); return engine.batch(st); };
        if (engine.dialect === 'pg') {
            assert.deepEqual(await runGuardedUpdates(ITEMS, [rows], { dialect: 'pg', batch }), [rows.length], 'one batch: nothing to fail part-way');
            return;
        }
        await assert.rejects(runGuardedUpdates(ITEMS, [rows], { dialect: engine.dialect, batch }), (e) => e.message === 'away' && e.changed[0] === MAX_BATCH_STATEMENTS);
    });
});
