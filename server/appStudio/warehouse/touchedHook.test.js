'use strict';

/**
 * The hook "touched values" of the bulk write guard (bulkWriteGuard.mts setTouchedHook): the call
 * signature a later part fills it against. It is called after the commit of a chunk that changed
 * something, with the app, the raw table, the keys of the chunk and the run; never for a chunk that
 * changed nothing, and a hook that fails does not undo the rows.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/touchedHook.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, sourceRow } = require('./warehouseApp.testkit');
const { writeChunk, setTouchedHook } = require('./bulkWriteGuard.mts');

const wh = useWarehouseApp(test);
test.afterEach(() => setTouchedHook(null));

const asRow = (n, bump = 0) => { const v = sourceRow(n, bump); return { key: v.ext_id, values: v }; };

test('the hook is called after a chunk that changed rows, with the app, the table, the keys and the run', async () => {
    await wh.open();
    const calls = [];
    setTouchedHook(async (c) => { calls.push(c); });
    const table = { id: wh.raw.id, key: wh.raw['key'], fields: wh.raw.fields.map((f) => ({ key: f['key'], type: f.type })) };
    const guard = wh.guard();
    await writeChunk(wh.app, table, [asRow(1), asRow(2)], { run: '1', ensure: true }, guard);
    assert.equal(calls.length, 1);
    assert.deepEqual(Object.keys(calls[0]).sort(), ['app', 'keys', 'run', 'table']);
    assert.deepEqual([calls[0].app.id, calls[0].table.id, calls[0].run], [wh.app.id, wh.raw.id, '1']);
    assert.deepEqual([...calls[0].keys].sort(), ['k00001', 'k00002']);
    await writeChunk(wh.app, table, [asRow(1), asRow(2)], { run: '2' }, guard);
    assert.equal(calls.length, 1, 'a chunk that changed nothing calls nothing');
    await writeChunk(wh.app, table, [asRow(1, 5)], { run: '3' }, guard);
    assert.deepEqual([calls.length, calls[1].run, [...calls[1].keys]], [2, '3', ['k00001']]);
});

test('a hook that fails is the hook\'s failure to report: the rows of the chunk stay written', async () => {
    await wh.open();
    setTouchedHook(async () => { throw new Error('hook failed'); });
    const table = { id: wh.raw.id, key: wh.raw['key'], fields: wh.raw.fields.map((f) => ({ key: f['key'], type: f.type })) };
    await assert.rejects(() => writeChunk(wh.app, table, [asRow(1)], { run: '1', ensure: true }, wh.guard()), /hook failed/);
    assert.equal((await wh.rows()).length, 1, 'committed before the hook ran');
});
