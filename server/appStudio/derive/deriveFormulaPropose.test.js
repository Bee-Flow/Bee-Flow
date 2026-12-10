/**
 * A split formula proposed by the model (deriveFormulaPropose.mts), without a model: the tool, the
 * prompt with the function reference, and the check that turns an answer into one formula rule.
 * (usecases/studioDerivePropose.test.js has the whole request, mode `formula`.)
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveFormulaPropose.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { PROPOSE_FORMULA_TOOL, buildFormulaMessages, parseFormulaProposal, formulaKeys } = require('./deriveFormulaPropose.mts');
const { SCAN_FUNCTION_DOCS } = require('../../shared/expr/scan.mjs');
const { TABLE, VALUES } = require('./proposeSample.fixture.js');

const parse = (answer) => parseFormulaProposal(answer, { table: TABLE, from: 'description' });

test('the tool asks for the fields and one formula', () => {
    const { parameters } = PROPOSE_FORMULA_TOOL.function;
    assert.deepEqual(parameters.required, ['fields', 'formula']);
    assert.deepEqual(parameters.properties.fields.items.properties.type.enum, ['text', 'number', 'bool']);
});

test('the prompt documents every scan function, shows invented examples and quotes the values', () => {
    const [system, user] = buildFormulaMessages({ table: TABLE, from: 'description', values: VALUES, goal: 'speeds' });
    for (const doc of SCAN_FUNCTION_DOCS) assert.ok(system.content.includes(doc.signature), doc.name);
    assert.match(system.content, /regexExtract\(/);
    assert.match(system.content, /TORVEL 310\.04 SWITCH 2P 16A WHITE/);
    assert.match(system.content, /QUOTED MATERIAL/);
    assert.match(user.content, /<sample_values>\nBIKE 11SPD 2L EBIKE\n/);
    assert.match(user.content, /What the person wants: speeds/);
});

test('formulaKeys: the keys of the object the formula gives, also through ?: and ??', () => {
    assert.deepEqual(formulaKeys('{ maker: word(value, 1), "Size Mm": unit(value, "mm") }'), ['maker', 'size_mm']);
    assert.deepEqual(formulaKeys('value == null ? { a: 1 } : { b: 2 }'), ['a', 'b']);
    assert.deepEqual(formulaKeys('word(value, 1)'), []);
    assert.deepEqual(formulaKeys('{ a: '), []);
});

test('an answer becomes one formula rule with the new fields it needs; a field the table has is reused', () => {
    const out = parse({
        fields: [{ key: 'speeds', name: 'Speeds', type: 'number' }, { key: 'lights', name: 'Lights', type: 'number' }],
        formula: '{ speeds: unit(value, "SPD"), lights: unit(value, "L"), kind: word(value, 1) }',
    });
    assert.equal(out.rules.length, 1);
    const [rule] = out.rules;
    assert.equal(rule.kind, 'formula');
    assert.equal(rule.from, 'description');
    assert.match(rule.id, /^dr_[a-f0-9]{8}$/);
    assert.deepEqual(rule.targets, ['speeds', 'lights', 'kind']);
    assert.deepEqual(out.fields, [{ key: 'lights', name: 'Lights', type: 'number' }, { key: 'kind', name: 'Kind', type: 'text' }]);
    assert.deepEqual(out.dropped, []);
});

test('a choice type is not given to a field a formula fills, and the source field is never a target', () => {
    const out = parse({ fields: [{ key: 'kind', name: 'Kind', type: 'select' }, { key: 'description', name: 'D', type: 'text' }], formula: '{ kind: word(value, 1) }' });
    assert.deepEqual(out.fields, [{ key: 'kind', name: 'Kind', type: 'text' }]);
    assert.deepEqual(out.rules[0].targets, ['kind']);
});

test('an answer the validator refuses is a proposal without rules, with the reason', () => {
    const bad = parse({ fields: [{ key: 'kind', name: 'Kind', type: 'text' }], formula: '{ kind: nope(value) }' });
    assert.deepEqual(bad.rules, []);
    assert.equal(bad.dropped.length, 1);
    assert.match(bad.dropped[0].reason, /^the formula cannot be read: Unknown function: nope/);
    assert.match(parse({ fields: [], formula: '' }).dropped[0].reason, /no formula/);
    assert.match(parse({ fields: [], formula: 'word(value, 1)' }).dropped[0].reason, /no field to fill/);
    assert.equal(parse(null), null);
});
