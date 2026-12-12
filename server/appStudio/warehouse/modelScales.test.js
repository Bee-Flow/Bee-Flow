/**
 * The fixed decimals a records answer names for a model table's number fields (modelScales.mts).
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelScales.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { scalesOf } = require('./modelScales.mts');

test('only number fields with a whole scale are named, and a table without any adds nothing', () => {
    const meta = { fields: [
        { key: 'totaal', type: 'number', number: { scale: 2 } },
        { key: 'aantal', type: 'number' },
        { key: 'naam', type: 'text', number: { scale: 2 } },
        { key: 'raar', type: 'number', number: { scale: 'x' } },
    ] };
    assert.deepEqual(scalesOf(meta), { scales: { totaal: 2 } });
    assert.deepEqual(scalesOf({ fields: [{ key: 'a', type: 'number' }] }), {});
    assert.deepEqual(scalesOf(null), {});
});
