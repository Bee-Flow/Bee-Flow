/**
 * The scan functions (scan.mjs) through the engine, as a formula writes them, and their edges:
 * nothing in, a unit glued to a longer word or number, separators given, case ignored.
 * Run: node --test server/shared/expr/scan.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate, exprSince, EXPR_FUNCTIONS, EXPR_FUNCTION_NAMES } from './engine.mjs';
import { MAX_SCAN_ITEMS, SCAN_FUNCTIONS } from './scan.mjs';

const value = 'TORVEL 310.04 SWITCH 2P 16A WHITE';
const ev = (src, scope = { value }) => evaluate(src, scope);

test('every scan function is callable, documented, and new vocabulary (since 3)', () => {
    for (const name of Object.keys(SCAN_FUNCTIONS)) {
        assert.ok(EXPR_FUNCTION_NAMES.includes(name), `${name} is callable`);
        const doc = EXPR_FUNCTIONS.find((d) => d.name === name);
        assert.ok(doc && doc.signature.startsWith(`${name}(`), `${name} is documented`);
        assert.equal(doc.since, 3);
        assert.equal(exprSince(`${name}(value, 1)`), 3);
    }
});

test('words and word: spaces by default, the given characters otherwise, 1-based and from the end', () => {
    assert.deepEqual(ev('words(value)'), ['TORVEL', '310.04', 'SWITCH', '2P', '16A', 'WHITE']);
    assert.deepEqual(ev('words("  a   b\tc ")'), ['a', 'b', 'c']);
    assert.deepEqual(ev('words("A/B-C D", "/-")'), ['A', 'B', 'C D']);
    assert.equal(ev('word(value, 1)'), 'TORVEL');
    assert.equal(ev('word(value, 2)'), '310.04');
    assert.equal(ev('word(value, -1)'), 'WHITE');
    assert.equal(ev('word(value, 0)'), null);
    assert.equal(ev('word(value, 7)'), null);
    assert.equal(ev('word("x;y", 2, ";")'), 'y');
    assert.deepEqual(ev('words(null)'), []);
    assert.equal(ev('word(null, 1)'), null);
});

test('before, after and between: the first occurrence, case ignored, trimmed; nothing when missing', () => {
    assert.equal(ev('before(value, " switch")'), 'TORVEL 310.04');
    assert.equal(ev('after(value, "switch")'), '2P 16A WHITE');
    assert.equal(ev('between("VANTRO cable (3x2,5) grey", "(", ")")'), '3x2,5');
    assert.equal(ev('before(value, "#")'), null);
    assert.equal(ev('after(value, "")'), null);
    assert.equal(ev('between(value, "(", ")")'), null);
    assert.equal(ev('between("a ( b", "(", ")")'), null);
    assert.equal(ev('after(null, "x")'), null);
});

test('unit: the number right before a unit, with or without a space, decimals with a comma or a dot', () => {
    assert.equal(ev('unit(value, "A")'), 16);
    assert.equal(ev('unit(value, "P")'), 2);
    assert.equal(ev('unit("MERLOK cable 3x2,5mm2 100M", "mm2")'), 2.5);
    assert.equal(ev('unit("MERLOK cable 3x2,5mm2 100M", ["MTR", "M"])'), 100);
    assert.equal(ev('unit("lamp 230 V 1.5 W", "w")'), 1.5);
    assert.equal(ev('unit("lamp 230 V", "V")'), 230);
});

test('unit: not inside a longer word or number', () => {
    assert.equal(ev('unit("type 16AX", "A")'), null, 'the unit runs on into a letter');
    assert.equal(ev('unit("code M16A", "A")'), null, 'the number is glued to a letter');
    assert.equal(ev('unit("2,5mm2", "mm")'), null, 'mm runs on into a digit');
    assert.equal(ev('unit("1.2.16A", "A")'), null, 'part of a longer number');
    assert.equal(ev('unit(value, "V")'), null);
    assert.equal(ev('unit(value, "")'), null);
    assert.equal(ev('unit(null, "A")'), null);
    assert.equal(ev('unit("16A then 4P", ["P", "A"])'), 16, 'the spelling that comes first in the text wins');
});

test('numbers: every number in order, decimals kept, no minus sign, at most MAX_SCAN_ITEMS', () => {
    assert.deepEqual(ev('numbers(value)'), [310.04, 2, 16]);
    assert.deepEqual(ev('numbers("220-240V 2,5")'), [220, 240, 2.5]);
    assert.deepEqual(ev('numbers("no digits")'), []);
    assert.deepEqual(ev('numbers(null)'), []);
    assert.equal(ev('numbers(t)', { t: '1 '.repeat(500) }).length, MAX_SCAN_ITEMS);
    assert.deepEqual(ev('numbers(42)'), [42]);
});

test('pick and pickAll: whole words, case ignored, the table order decides', () => {
    assert.equal(ev('pick(value, { WHITE: "white", WIT: "white", BLACK: "black" })'), 'white');
    assert.equal(ev('pick("VANTRO socket wit", { WHITE: "white", WIT: "white" })'), 'white');
    assert.equal(ev('pick(value, ["switch", "socket"])'), 'switch');
    assert.equal(ev('pick("WHITENESS", { WHITE: "white" })'), null, 'not a word of its own');
    assert.equal(ev('pick(value, { "2P": "two" })'), 'two');
    assert.equal(ev('pick(value, {})'), null);
    assert.equal(ev('pick(null, { A: "a" })'), null);
    assert.deepEqual(ev('pickAll("red and blue and red", { BLUE: "blue", RED: "red", ROOD: "red" })'), ['blue', 'red']);
    assert.deepEqual(ev('pickAll(value, ["GREEN"])'), []);
});

test('hasDigit: a code holds a digit, a plain word does not', () => {
    assert.equal(ev('hasDigit("310.04")'), true);
    assert.equal(ev('hasDigit("SWITCH")'), false);
    assert.equal(ev('hasDigit(null)'), false);
    assert.equal(ev('hasDigit(word(value, 2)) ? word(value, 2) : null'), '310.04');
});

test('a split formula: one object with a field per piece', () => {
    const out = ev('{ maker: word(value, 1), code: hasDigit(word(value, 2)) ? word(value, 2) : null, current: unit(value, "A"), poles: unit(value, "P"), colour: pick(value, { WHITE: "white", BLACK: "black" }) }');
    assert.deepEqual(out, { maker: 'TORVEL', code: '310.04', current: 16, poles: 2, colour: 'white' });
});
