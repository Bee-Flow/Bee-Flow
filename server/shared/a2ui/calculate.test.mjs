import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateFormula, formulaProblem, isFormulaName } from './calculate.mjs';
import { evaluateDynamic, validateA2uiMessages, BASIC_CATALOG_ID } from './index.mjs';

test('arithmetic with precedence, parentheses, powers and the engine\'s maths functions', () => {
    assert.equal(calculateFormula('price * qty + fee', { price: 12.5, qty: 4, fee: 3 }), 53);
    assert.equal(calculateFormula('(a + b) * c', { a: 1, b: 2, c: 3 }), 9);
    assert.equal(calculateFormula('a + b * c', { a: 1, b: 2, c: 3 }), 7);
    assert.equal(calculateFormula('2 ^ n', { n: 10 }), 1024);
    assert.equal(calculateFormula('-a + 1', { a: 5 }), -4);
    assert.equal(calculateFormula('round(amount * rate / 12, 2)', { amount: 1000, rate: 0.037 }), 3.08);
    assert.equal(calculateFormula('max(a, b) - min(a, b)', { a: 3, b: 8 }), 5);
    assert.equal(calculateFormula('pow(1 + r, n)', { r: 0.5, n: 2 }), 2.25);
    // A loan's monthly payment, written out: principal * r / (1 - (1 + r) ^ -months)
    const pay = calculateFormula('principal * r / (1 - (1 + r) ^ -months)', { principal: 10000, r: 0.005, months: 12 });
    assert.ok(pay !== undefined && Math.abs(pay - 860.66) < 0.01, String(pay));
});

test('inputs as a text field or a choice writes them: numeric strings and a single chosen value', () => {
    assert.equal(calculateFormula('a * b', { a: '2.5', b: ['4'] }), 10);
    assert.equal(calculateFormula('a + 1', { a: ' 3 ' }), 4);
});

test('no outcome instead of an exception, NaN or Infinity', () => {
    assert.equal(calculateFormula('a / b', { a: 1, b: 0 }), undefined, 'division by zero');
    assert.equal(calculateFormula('a / b', { a: 0, b: 0 }), undefined, '0 / 0');
    assert.equal(calculateFormula('a + nope', { a: 1 }), undefined, 'an unknown name');
    assert.equal(calculateFormula('a * 2', { a: 'ten' }), undefined, 'not a number');
    assert.equal(calculateFormula('a * 2', { a: '' }), undefined, 'an emptied field');
    assert.equal(calculateFormula('a * 2', { a: ['1', '2'] }), undefined, 'more than one choice');
    assert.equal(calculateFormula('a +', { a: 1 }), undefined, 'does not parse');
    assert.equal(calculateFormula('evil(a)', { a: 1 }), undefined, 'an unknown function');
    assert.equal(calculateFormula('"x" + a', { a: 1 }), undefined, 'text is no outcome');
    assert.equal(calculateFormula('a > 1', { a: 2 }), undefined, 'a yes or no is no outcome');
    assert.equal(calculateFormula('sqrt(a)', { a: -1 }), undefined);
    assert.equal(calculateFormula('a.constructor', { a: 1 }), undefined, 'no walking into the prototype');
    assert.equal(calculateFormula('', {}), undefined);
    assert.equal(calculateFormula(42, {}), undefined);
    assert.equal(calculateFormula('a', null), undefined);
    assert.equal(calculateFormula('1'.repeat(501), {}), undefined, 'too long');
});

test('formulaProblem: a sentence the AI can act on, null for a usable formula', () => {
    assert.equal(formulaProblem('price * qty', ['price', 'qty']), null);
    assert.equal(formulaProblem('round(price, 2)', ['price']), null);
    assert.match(String(formulaProblem('price *', ['price'])), /cannot be read .*input keys/);
    assert.match(String(formulaProblem('price * tax', ['price'])), /names "tax", which is not an input key; the keys are: price/);
    assert.match(String(formulaProblem('evil(price)', ['price'])), /cannot be read/);
    assert.match(String(formulaProblem('', ['price'])), /empty/);
});

test('formula names are plain identifiers, not the engine\'s literals', () => {
    assert.ok(isFormulaName('price') && isFormulaName('loan_2'));
    assert.ok(!isFormulaName('2x') && !isFormulaName('a-b') && !isFormulaName('true') && !isFormulaName('') && !isFormulaName(null));
});

test('calculate in a surface: bound values, re-evaluated against the data model it is given', () => {
    const value = { '@call': 'formatNumber', args: { value: { '@call': 'calculate', args: { formula: 'a * b', values: { a: { '@path': '/in/a' }, b: { '@path': '/in/b' } } } }, decimals: 2 } };
    const ctx = (/** @type {Record<string, unknown>} */ dataModel) => ({ dataModel, scope: '', locale: 'en-US' });
    assert.equal(evaluateDynamic(value, ctx({ in: { a: 3, b: 4 } })), '12.00');
    assert.equal(evaluateDynamic(value, ctx({ in: { a: '5', b: ['2'] } })), '10.00');
    assert.equal(evaluateDynamic(value, ctx({ in: { a: 1, b: 'x' } })), '', 'no outcome is an empty text');
});

test('the validator accepts calculate and rejects a formula that cannot be read or names an unknown value', () => {
    const surface = (/** @type {unknown} */ formula) => [
        { version: '1.0', createSurface: { surfaceId: 's1', catalogId: BASIC_CATALOG_ID } },
        { version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: { '@call': 'formatNumber', args: { value: { '@call': 'calculate', args: { formula, values: { a: { '@path': '/a' } } } } } } }] } },
    ];
    assert.equal(validateA2uiMessages(surface('a * 2')).ok, true);
    const bad = validateA2uiMessages(surface('a *'));
    assert.equal(bad.ok, false);
    assert.match(JSON.stringify(bad.errors), /cannot be read/);
    assert.match(JSON.stringify(validateA2uiMessages(surface('a * b')).errors), /names \\"b\\"/);
});
