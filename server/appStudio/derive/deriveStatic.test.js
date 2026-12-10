'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { staticAnswer } = require('./deriveStatic.mts');

const VALUES = [
    'TORVEL 310.04 SWITCH 2P WHITE', 'TORVEL 520.33 FRAME 1V BLACK', 'VANTRO QX118 CAP 4P',
    'VANTRO RT205 TRANSFORMER 40VA 12/24V', 'MERLOK 6620417 FRAME 2H', 'TORVEL 31.880.42 FRAME BLACK',
    'VANTRO RM771 METER 20A 400V', 'MERLOK 902-5V SOCKET 16A 4P', 'TORVEL 266-9V SOCKET 16A 3P',
    'VANTRO QX120 SWITCH 1P WHITE', 'MERLOK 7710 SWITCH 2P', 'TORVEL 412.10 SOCKET 16A',
];

test('the first word becomes the maker and the word with a digit after it the code', () => {
    const { fields, rules } = staticAnswer(VALUES);
    const keys = fields.map((f) => f.key);
    assert.ok(keys.includes('maker') && keys.includes('code'), keys.join());
    const maker = rules.find((r) => r.target === 'maker');
    assert.equal(new RegExp(maker.patterns[0]).exec('TORVEL 310.04 SWITCH')[1], 'TORVEL');
    const code = rules.find((r) => r.target === 'code');
    assert.equal(new RegExp(code.patterns[0]).exec('VANTRO QX118 CAP')[1], 'QX118');
});

test('units become number fields, recurring words a kind, colour words a colour', () => {
    const { fields, rules } = staticAnswer(VALUES);
    const keys = fields.map((f) => f.key);
    assert.ok(keys.includes('current_a') && keys.includes('poles') && keys.includes('kind') && keys.includes('colour'), keys.join());
    const kind = rules.find((r) => r.target === 'kind');
    const labels = kind.cases.map((c) => c.value);
    assert.ok(labels.includes('Frame') && labels.includes('Socket'), labels.join());
    assert.ok(!labels.includes('Black'), 'a colour word is not a kind');
    assert.ok(fields.length <= 12);
});

test('values without anything that recurs give no rules', () => {
    assert.deepEqual(staticAnswer(['alpha', 'beta gamma', 'delta']).rules, []);
});
