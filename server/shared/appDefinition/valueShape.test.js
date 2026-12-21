const { test } = require('node:test');
const assert = require('node:assert/strict');
const { jsonValueBytes, acceptsValue } = require('./valueShape.mts');

test('JSON size matches the encoded value including escaped keys, Unicode and repeated records', () => {
    const row = { 'a"b': '❄️', amount: 0.00001, enabled: true };
    for (const value of [null, false, 1, '', 'Line\n2', [row, row, { row }], {}, []]) {
        assert.equal(jsonValueBytes(value), Buffer.byteLength(JSON.stringify(value)));
        assert.equal(acceptsValue('json', value), true);
    }
});

test('JSON contracts reject values whose wire representation changes their shape', () => {
    const cycle = {};
    cycle.self = cycle;
    for (const item of [cycle, new Date(0), new Uint8Array(2), new Array(2), new Map(), NaN, 1n, undefined]) {
        assert.equal(jsonValueBytes({ item }), null);
        assert.equal(acceptsValue('json', [item]), false);
    }
    assert.equal(jsonValueBytes({ optional: undefined, kept: 'yes' }, true), Buffer.byteLength('{"kept":"yes"}'));
    assert.equal(jsonValueBytes([undefined], true), null);
});
