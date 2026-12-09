'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { columnProfile, unitOf, wordsOf } = require('./deriveProfile.mts');

test('a number with a unit right after it gives its unit; a code does not', () => {
    assert.equal(unitOf('16A'), 'A');
    assert.equal(unitOf('2.5mm2'), 'MM2');
    assert.equal(unitOf('230V'), 'V');
    assert.equal(unitOf('50MTR'), 'MTR');
    assert.equal(unitOf('XQ4410'), null);
    assert.equal(unitOf('310.04'), null);
    assert.equal(unitOf('40VA230V'), null);
    assert.deepEqual(wordsOf('TORV  12/24V 1SET=10'), ['TORV', '12', '24V', '1SET', '10']);
});

test('the profile names the frequent first words, the codes after them, recurring words and units', () => {
    const values = [
        'TORVEL 310.04 SWITCH 2POL WHITE', 'TORVEL 520.33 FRAME 1V BLACK', 'VANTRO QX118 CAP 4P RAIL',
        'VANTRO RT205 TRANSFORMER 40VA 12/24V', 'MERLOK 6620417 COLUMN 2H', 'TORVEL 31.880.42 FRAME 1V BLACK',
        'VANTRO RM771 METER 20A-400V 3F', 'MERLOK 902-5V SOCKET 16A 4P', 'TORVEL 266-9V SOCKET 16A 3P 42V',
    ];
    const text = columnProfile(values).join('\n');
    assert.match(text, /Values counted: 9 different/);
    assert.match(text, /First word: 3 different; holds a digit in 0%\. Most frequent: TORVEL 4, VANTRO 3, MERLOK 2/);
    assert.match(text, /Second word: 9 different; holds a digit in 100%/);
    assert.match(text, /Words that recur \(in how many values\): BLACK 2, FRAME 2, SOCKET 2/);
    assert.match(text, /A: 2 \(e\.g\. 16A\)/);
    assert.match(text, /P: 3 \(e\.g\. 4P\)/);
    assert.deepEqual(columnProfile([]), []);
});
