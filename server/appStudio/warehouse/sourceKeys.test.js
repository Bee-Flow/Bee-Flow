'use strict';

/**
 * A REST or integration source whose properties are not lower_snake_case ("orderId", "Order Date")
 * is read under the keys a raw table takes, so what an inspection proposes is what the tool saves,
 * a trial maps and a load writes.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/sourceKeys.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { keyOfName, uniqueKeys, rowKeyRenamer } = require('./sourceKeys.mts');
const { connectorReader } = require('./sourceReaders.mts');
const { inspectRead } = require('./inspectSource.mts');
const { planUpsert, modelErrors } = require('./sourceTools.mts');
const { trialRead } = require('./trialRun.mts');

const ROWS = [
    { orderId: 'A1', 'Order Date': '2026-01-02', totalAmount: 5, customer: { name: 'x' } },
    { orderId: 'A2', 'Order Date': '2026-01-03', totalAmount: 7, customer: { name: 'y' } },
];

test('names become keys: camelCase split, accents and other characters gone, never a clash', () => {
    assert.deepEqual(['orderId', 'Order Date', 'Unit price (€)', '2024', '', 'Café', 'orderID'].map((n, i) => keyOfName(n, i + 1)), ['order_id', 'order_date', 'unit_price', 'col_2024', 'col_5', 'cafe', 'order_id']);
    assert.deepEqual(uniqueKeys(['orderId', 'order_id']), ['order_id', 'order_id_2']);
    const rename = rowKeyRenamer();
    assert.deepEqual(rename({ orderId: 1, _bf_row: 3 }), { order_id: 1, _bf_row: 3 });
    assert.deepEqual(Object.keys(rename({ order_id: 2, orderId: 1 })), ['order_id_2', 'order_id'], 'a name keeps the key it got first');
});

test('camelCase rows: the inspection proposes keys the tool accepts, and the trial maps every row', async () => {
    const read = connectorReader({ id: 'conn_x', kind: 'rest', url: 'https://api.example.test/orders' }, { id: 'app', userId: 'u' }, {}, async () => ({ rows: ROWS }));
    const insp = await inspectRead(read, async () => ({ entities: [] }));
    assert.deepEqual(insp.columns.map((c) => c.key), ['order_id', 'order_date', 'total_amount', 'customer']);
    assert.deepEqual(insp.keyCandidates[0], ['order_id']);

    const fields = insp.columns.map((c) => ({ key: c.key, type: c.type }));
    const plan = planUpsert({ tables: [], connectors: [] }, {
        kind: 'rest', name: 'Orders', connection: { url: 'https://api.example.test/orders' },
        table: { key: 'orders_raw', fields }, load: { strategy: 'full', key: insp.keyCandidates[0] },
    }, { source: 'conn_abc123' });
    assert.equal(plan.error, undefined, JSON.stringify(plan));
    assert.deepEqual(modelErrors(plan.model), []);

    const trial = await trialRead(read, fields, plan.source.load, 0);
    assert.deepEqual([trial.rows, trial.rejected, trial.missingKey], [2, 0, []]);
    assert.equal(trial.sample[0].total_amount, 5);
    assert.equal(trial.sample[0].order_date, '2026-01-02');
});

test('a column named like a column the table keeps for itself ("id") is kept as "source_id", and the inspection says so', async () => {
    assert.deepEqual(['id', 'Created At', 'pg_class', 'identifier'].map((n, i) => keyOfName(n, i + 1)), ['source_id', 'source_created_at', 'source_pg_class', 'identifier']);
    const users = [{ id: 1, name: 'A', email: 'a@example.test' }, { id: 2, name: 'B', email: 'b@example.test' }];
    const read = connectorReader({ id: 'conn_x', kind: 'rest', url: 'https://api.example.test/users' }, { id: 'app', userId: 'u' }, {}, async () => ({ rows: users }));
    const insp = await inspectRead(read, async () => ({ entities: [] }));
    assert.deepEqual(insp.columns.map((c) => c.key), ['source_id', 'name', 'email']);
    assert.deepEqual(insp.renamed, [{ from: 'id', to: 'source_id' }]);
    assert.deepEqual(insp.keyCandidates[0], ['source_id']);
    const fields = insp.columns.map((c) => ({ key: c.key, type: c.type }));
    const plan = planUpsert({ tables: [], connectors: [] }, {
        kind: 'rest', connection: { url: 'https://api.example.test/users' }, table: { key: 'users_raw', fields }, load: { strategy: 'full', key: ['source_id'] },
    }, { source: 'conn_abc124' });
    assert.deepEqual(modelErrors(plan.model), [], 'the model validates: no column collides with a system column');
    const trial = await trialRead(read, fields, plan.source.load, 0);
    assert.deepEqual([trial.rows, trial.sample[1].source_id], [2, 2]);
});
