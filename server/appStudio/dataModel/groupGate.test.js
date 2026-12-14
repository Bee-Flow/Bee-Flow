'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { groupNearLiveErrors, groupSchedules } = require('./groupGate.mts');

function fixture() {
    const raw = ['sales', 'stock', 'refunds', 'unrelated'].map((key) => ({ id: 'raw_' + key, key, layer: 'raw' }));
    return {
        tables: [
            ...raw,
            { id: 'lines', layer: 'model', recipe: { steps: [{ from: 'sales' }, { union: ['raw_refunds'] }] } },
            { id: 'combined', name: 'Monthly sales', layer: 'model', recipe: {
                refresh: 'after_upstream', steps: [{ from: 'lines' }, { join: { table: 'raw_stock' } }, { group: {} }],
            } },
        ],
        connectors: raw.map(({ id, key }) => ({ id: key, load: { target: id, schedule: { everyMinutes: 5 } } })),
    };
}

test('the schedule shown before saving also accounts for linked model tables, joins and unions', () => {
    const model = fixture();
    const hints = groupSchedules(model, 15);
    assert.deepEqual([...hints.keys()].sort(), ['refunds', 'sales', 'stock']);
    assert.deepEqual(hints.get('stock'), { table: 'Monthly sales', minutes: 15 });
    assert.equal(groupNearLiveErrors(model, 15).length, 1);
    for (const source of model.connectors) {
        if (hints.has(source.id)) source.load.schedule.everyMinutes = 15;
    }
    assert.deepEqual(groupNearLiveErrors(model, 15), []);
    assert.equal(groupSchedules(model, 0).size, 0);
    model.tables.at(-1).recipe.refresh = 'manual';
    assert.equal(groupSchedules(model, 15).size, 0);
});

test('manual sources get a hint before the first schedule and cycles cannot trap the overview', () => {
    const model = fixture();
    delete model.connectors[0].load.schedule;
    model.tables.at(-2).recipe.steps.push({ join: { table: 'combined' } });
    assert.equal(groupSchedules(model, 25).get('sales').minutes, 25);
    assert.equal(groupNearLiveErrors(model, 25).length, 1);
});
