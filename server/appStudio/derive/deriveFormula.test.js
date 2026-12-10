/**
 * The `formula` derive rule: one formula of the expression language that splits a field into
 * several (deriveShape.mts, deriveValidate.mts formulaProblem, deriveKinds.mts formulaFn,
 * deriveCompile.mts runMulti). What it may read and write, the object it gives cast per target,
 * a failure counted per row, and the answer remembered per different source value.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveFormula.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compileDerive, ruleReads } = require('./deriveCompile.mts');
const { deriveRuleErrors, formulaProblem } = require('./deriveValidate.mts');
const { targetsOf, ruleTargetKeys } = require('./deriveShape.mts');
const { formulaFn, FORMULA_MEMO_VALUES } = require('./deriveKinds.mts');

const FIELDS = [
    { key: 'description', type: 'text' },
    { key: 'note', type: 'text' },
    { key: 'maker', type: 'text' },
    { key: 'code', type: 'text' },
    { key: 'current', type: 'number' },
    { key: 'poles', type: 'number', subtype: 'integer' },
    { key: 'colour', type: 'select', options: ['white', 'black'] },
    { key: 'calc', type: 'computed', computed: { expr: 'current * 2', type: 'number' } },
    { key: 'needed', type: 'text', required: true },
];
const TABLE = { id: 'tbl_art00001', key: 'articles', fields: FIELDS };
const SPLIT = '{ maker: word(value, 1), code: hasDigit(word(value, 2)) ? word(value, 2) : null, current: unit(value, "A"), poles: unit(value, "P"), colour: pick(value, { WHITE: "white", ZWART: "black" }) }';
const rule = (extra = {}) => ({ id: 'dr_split001', kind: 'formula', from: 'description', formula: SPLIT, targets: ['maker', 'code', 'current', 'poles', 'colour'], ...extra });
const errs = (rules) => deriveRuleErrors({ ...TABLE, derive: rules }, 't');
const run = async (rules, rows, opts) => compileDerive(TABLE, { rules }).run(rows, {}, opts);

test('a formula rule writes every target from one object, cast per field', async () => {
    const { rows, errors } = await run([rule()], [
        { description: 'TORVEL 310.04 SWITCH 2P 16A WHITE' },
        { description: 'VANTRO socket zwart' },
        { description: null },
    ]);
    assert.equal(errors, 0);
    assert.deepEqual(rows[0], { description: 'TORVEL 310.04 SWITCH 2P 16A WHITE', maker: 'TORVEL', code: '310.04', current: 16, poles: 2, colour: 'white' });
    assert.deepEqual(rows[1], { description: 'VANTRO socket zwart', maker: 'VANTRO', code: null, current: null, poles: null, colour: 'black' });
    assert.deepEqual(rows[2], { description: null, maker: null, code: null, current: null, poles: null, colour: null }, 'an empty source: value is null, the functions give nothing');
});

test('a key the formula does not give stays empty, a key that is not a target is not written', async () => {
    const { rows } = await run([rule({ formula: '{ maker: word(value, 1), other: 1 }', targets: ['maker', 'current'] })], [{ description: 'MERLOK 5A' }]);
    assert.equal(rows[0].maker, 'MERLOK');
    assert.equal(rows[0].current, null);
    assert.equal(Object.hasOwn(rows[0], 'other'), false);
});

test('a value that does not fit its field, or an answer that is no object, is counted', async () => {
    const out = await run([rule({ formula: '{ colour: "green", maker: word(value, 1) }', targets: ['colour', 'maker'] })], [{ description: 'TORVEL x' }], { explain: true });
    assert.equal(out.rows[0].colour, null);
    assert.equal(out.rows[0].maker, 'TORVEL');
    assert.equal(out.errors, 1);
    const ternary = rule({ formula: 'value == "x" ? { maker: "X" } : "no object"', targets: ['maker'] });
    const two = await run([ternary], [{ description: 'x' }, { description: 'y' }], { explain: true });
    assert.equal(two.rows[0].maker, 'X');
    assert.equal(two.rows[1].maker, null);
    assert.equal(two.errors, 1);
    assert.match(two.rowErrors[1][0], /dr_split001: the formula did not give an object/);
    const none = await run([rule({ formula: 'value == "x" ? { maker: "X" } : null', targets: ['maker'] })], [{ description: 'y' }]);
    assert.equal(none.errors, 0, 'null is nothing found, not a failure');
});

test('a formula that fails on a row leaves its targets empty and counts it; the next row goes on', async () => {
    // dateAdd throws on a unit it does not know: a failure at run time, on every row.
    const thrower = rule({ formula: '{ maker: dateAdd(value, 1, unit) }', targets: ['maker'] });
    const bad = await run([thrower], [{ description: '2026-01-01' }, { description: '2026-01-02' }], { explain: true });
    assert.equal(bad.errors, 2);
    assert.deepEqual(bad.rows.map((r) => r.maker), [null, null]);
    assert.match(bad.rowErrors[0][0], /could not be worked out/);
});

test('row: the formula may read other fields as row.<key>, and then reads the whole row', async () => {
    const r = rule({ formula: '{ maker: coalesce(word(value, 1), row.note) }', targets: ['maker'] });
    const { rows } = await run([r], [{ description: null, note: 'FALLBACK' }, { description: 'VANTRO x', note: 'N' }]);
    assert.deepEqual(rows.map((x) => x.maker), ['FALLBACK', 'VANTRO']);
    assert.ok(ruleReads(r, TABLE).includes('note'), 'a formula over row reads every stored field');
    assert.deepEqual(ruleReads(rule(), TABLE), ['description'], 'a formula over value reads its source alone');
});

test('a formula over value alone is worked out once per different value', () => {
    let calls = 0;
    const { fn, readsRow } = formulaFn(rule({ formula: '{ maker: word(value, 1) }', targets: ['maker'] }));
    assert.equal(readsRow, false);
    const counting = (row) => { calls += 1; return fn(row); };
    const a = counting({ description: 'TORVEL a' });
    const b = counting({ description: 'TORVEL a' });
    assert.equal(a, b, 'the same answer object for the same value');
    assert.equal(calls, 2);
    assert.ok(FORMULA_MEMO_VALUES >= 10_000);
});

test('targetsOf and ruleTargetKeys read the targets of a formula rule', () => {
    assert.deepEqual(targetsOf(rule()), ['maker', 'code', 'current', 'poles', 'colour']);
    assert.deepEqual(ruleTargetKeys({ kind: 'formula', target: 'x', targets: ['a', 1] }), ['a']);
    assert.deepEqual(ruleTargetKeys(null), []);
});

test('the validator: a well-formed formula rule says nothing', () => {
    assert.deepEqual(errs([rule()]), []);
    assert.deepEqual(errs([rule({ when: { field: 'description', op: 'isNotNull' } })]), []);
});

test('the validator: targets, source and unknown keys', () => {
    assert.match(errs([rule({ targets: [] })])[0], /targets must list 1 to 20 different fields/);
    assert.match(errs([rule({ targets: ['maker', 'maker'] })])[0], /different fields/);
    assert.match(errs([rule({ targets: ['nope'] })]).join('\n'), /target "nope" is not a field of the table/);
    assert.match(errs([rule({ targets: ['needed'] })]).join('\n'), /required or unique/);
    assert.match(errs([rule({ targets: ['description', 'maker'] })]).join('\n'), /does not fill the field it reads/);
    assert.match(errs([rule({ target: 'maker' })]).join('\n'), /a formula rule names its fields in targets, not target/);
    assert.match(errs([rule({ from: undefined })]).join('\n'), /needs from/);
    assert.match(errs([rule({ from: 'calc' })]).join('\n'), /no stored value a rule can read/);
    assert.match(errs([rule({ expr: 'x' })]).join('\n'), /unknown keys for a formula rule: expr/);
});

test('formulaProblem: parse errors, stray names and a result that cannot be an object, as sentences', () => {
    assert.equal(formulaProblem(SPLIT), null);
    assert.match(formulaProblem(''), /formula must be a formula/);
    assert.match(formulaProblem('{ maker: nope(value) }'), /^the formula cannot be read: Unknown function: nope \(at character \d+\)$/);
    assert.match(formulaProblem('{ maker: word(value, 1) '), /^the formula cannot be read: /);
    assert.match(formulaProblem('{ maker: description }'), /reads "description"; it reads value .* and row\.<field>/);
    assert.equal(formulaProblem('merge({ maker: word(value, 1) }, {})'), null, 'a call may give an object');
    assert.match(formulaProblem('"text"'), /must give an object/);
    assert.match(formulaProblem('[1]'), /must give an object/);
    assert.match(formulaProblem('x'.repeat(9000)), /characters; the most a rule holds is 8000/);
});
