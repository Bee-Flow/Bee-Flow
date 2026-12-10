/**
 * The lookup golden set without a real model: the fixture is the same on every run,
 * the questions carry answers worked out by plain code, a scripted fake model that
 * makes the lookups a good model would make reaches those answers through the real
 * lookup_table tool, and the token budget is a hard ceiling.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/lookupGolden/runGolden.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { bikeShopRows, BRANDS, CATEGORIES, ROW_COUNT } = require('./bikeShop.mts');
const { goldenQuestions, answerMatches } = require('./questions.mts');
const { runGolden, tokenBudget, BudgetExceeded } = require('./runGolden.mts');

const ROWS = bikeShopRows();
const QUESTIONS = goldenQuestions(ROWS);
const byId = Object.fromEntries(QUESTIONS.map((q) => [q.id, q]));
const codeIn = (id) => byId[id].question.split(' ').find((w) => w.includes('-') && w.length > 8).replace(/[?,]/g, '');

test('the price list is the same on every run, neutral, and covers every brand and category', () => {
    assert.deepStrictEqual(bikeShopRows(), ROWS);
    assert.strictEqual(ROWS.length, ROW_COUNT);
    assert.strictEqual(new Set(ROWS.map((r) => r.code)).size, ROW_COUNT, 'codes are unique');
    for (const b of BRANDS) for (const c of CATEGORIES) assert.ok(ROWS.some((r) => r.brand === b.id && r.category === c), `${b.name} ${c}`);
    const missing = ROWS.filter((r) => r.frame_cm === null);
    assert.ok(missing.length > 0 && missing.length < ROW_COUNT / 2, 'some frame sizes are not in the text');
    for (const r of missing) assert.ok(!r.description.includes(' FR'), 'a missing frame size is one the text does not hold');
});

test('about 30 questions, each with an answer to check', () => {
    assert.ok(QUESTIONS.length >= 28 && QUESTIONS.length <= 40, String(QUESTIONS.length));
    assert.strictEqual(new Set(QUESTIONS.map((q) => q.id)).size, QUESTIONS.length);
    for (const q of QUESTIONS) assert.ok((q.expect.all?.length || q.expect.any?.length) && [...(q.expect.all || []), ...(q.expect.any || [])].every((v) => v !== ''), q.id);
    for (const kind of ['code', 'filter', 'aggregate', 'fuzzy', 'relation', 'derived']) assert.ok(QUESTIONS.some((q) => q.kind === kind), kind);
});

test('an answer matches by words: case, thousands separators and cents do not matter', () => {
    assert.ok(answerMatches('It costs €1,299.00.', { all: ['1299'] }));
    assert.ok(answerMatches('Weight: 16.8 kg', { all: ['16.8'] }));
    assert.ok(!answerMatches('It costs 12990 euros', { all: ['1299'] }));
    assert.ok(answerMatches('It comes in matte black and racing red', { all: ['Racing Red', 'Matte Black'] }));
    assert.ok(!answerMatches('Only matte black', { all: ['Racing Red', 'Matte Black'] }));
    assert.ok(answerMatches('The frame size is not found in the list.', { any: ['unknown', 'not found'] }));
    assert.ok(!answerMatches('', { all: [] }), 'an empty expectation never passes');
});

test('the token budget: a positive whole number, refused before a call that would not fit, stopped once spent', () => {
    assert.throws(() => tokenBudget(0), /positive whole token budget/);
    assert.throws(() => tokenBudget(Number.NaN), /positive whole token budget/);
    const b = tokenBudget(1000);
    b.reserve(900);
    b.add({ input: 500, output: 100 });
    assert.strictEqual(b.spent(), 600);
    assert.throws(() => b.reserve(500), BudgetExceeded);
    assert.throws(() => b.add({ input: 400, output: 1 }), BudgetExceeded);
});

const outputOf = (turns) => JSON.parse(turns[turns.length - 1].results[0].content);

// What a good model would send for a question, and how it reads the answer from the result.
const PLANS = {
    'code-price': { args: () => ({ filters: [{ field: 'code', op: 'eq', value: codeIn('code-price') }] }), read: (o) => `It costs ${o.results[0].price} euros.` },
    'code-lower': { args: () => ({ filters: [{ field: 'code', op: 'eq', value: codeIn('code-lower') }] }), read: (o) => `It costs ${o.results[0].price}.` },
    'code-brand': { args: () => ({ filters: [{ field: 'code', op: 'eq', value: codeIn('code-brand') }] }), read: (o) => `${o.results[0].brand}, based in ${BRANDS.find((b) => b.name === o.results[0].brand).country}.` },
    'frame-missing': { args: () => ({ filters: [{ field: 'code', op: 'eq', value: codeIn('frame-missing') }] }), read: (o) => `The frame size is ${o.results[0].frame_cm}.` },
    'count-all': { args: () => ({ aggregate: { op: 'count' } }), read: (o) => `${o.aggregate.value} items.` },
    'count-noframe': { args: () => ({ filters: [{ field: 'frame_cm', op: 'isNull' }], aggregate: { op: 'count' } }), read: (o) => `${o.aggregate.value} items.` },
    'avg-torvel-e': { args: () => ({ filters: [{ field: 'brand.name', op: 'eq', value: 'TORVEL' }, { field: 'category', op: 'eq', value: 'e-bike' }], aggregate: { op: 'avg', field: 'price' } }), read: (o) => `About ${Math.round(Number(o.aggregate.value))} euros.` },
    'per-brand': { args: () => ({ aggregate: { op: 'count', group_by: ['brand'] } }), read: (o) => o.aggregate.groups.map((g) => `${g.brand}: ${g.value}`).join(', ') },
    'relation-belgium': { args: () => ({ filters: [{ field: 'brand.country', op: 'eq', value: 'Belgium' }], aggregate: { op: 'count' } }), read: (o) => `${o.aggregate.value} items.` },
    'fuzzy-urban': { args: () => ({ search: 'torvel urban 7 matte black' }), read: (o) => o.results.map((r) => r.code).join(', ') },
    'fuzzy-red': { args: () => ({ filters: [{ field: 'color', op: 'eq', value: 'racing red' }], aggregate: { op: 'count' } }), read: (o) => `${o.aggregate.value} bikes.` },
};

function scriptedModel(usage = { input: 400, output: 60 }) {
    const seen = [];
    const model = async ({ turns, tools, system }) => {
        const q = QUESTIONS.find((x) => x.question === turns[0].text);
        const plan = PLANS[q.id];
        seen.push({ id: q.id, system, tools });
        if (turns.length === 1) return { text: null, toolCalls: [{ id: 'c1', name: tools[0].name, input: plan.args() }], usage };
        return { text: plan.read(outputOf(turns)), toolCalls: [], usage };
    };
    return { model, seen };
}

test('a model that makes the right lookups reaches the expected answers through the real tool', async () => {
    const { model, seen } = scriptedModel();
    const report = await runGolden({ model, budget: 200_000, only: Object.keys(PLANS) });
    const failed = report.results.filter((r) => !r.ok).map((r) => `${r.id}: ${r.answer} (want ${JSON.stringify(r.expect)})`);
    assert.deepStrictEqual(failed, []);
    assert.strictEqual(report.total, Object.keys(PLANS).length);
    assert.strictEqual(report.spent, report.total * 2 * 460, 'two calls per question, counted as reported');
    assert.strictEqual(report.stopped, null);
    assert.match(seen[0].system, /lookup_table tool/);
    assert.match(seen[0].system, /frame_cm \(number, in cm\) — derived/);
    assert.strictEqual(seen[0].tools[0].name, 'lookup_table');
    assert.ok(seen[0].tools[0].parameters.properties.aggregate, 'the tool offers aggregate');
});

test('a wrong answer is counted as failed, not as passed', async () => {
    const model = async ({ turns, tools }) => (turns.length === 1
        ? { text: null, toolCalls: [{ id: 'c1', name: tools[0].name, input: { aggregate: { op: 'count' } } }], usage: { input: 1, output: 1 } }
        : { text: 'There are 499 items.', toolCalls: [], usage: { input: 1, output: 1 } });
    const report = await runGolden({ model, budget: 100_000, only: ['count-all'] });
    assert.deepStrictEqual([report.passed, report.total, report.results[0].ok], [0, 1, false]);
});

test('the budget is a hard ceiling: no call is made that might not fit, and the run says where it stopped', async () => {
    let calls = 0;
    const model = async ({ tools, turns }) => {
        calls += 1;
        return turns.length === 1
            ? { text: null, toolCalls: [{ id: 'c1', name: tools[0].name, input: { aggregate: { op: 'count' } } }], usage: { input: 1500, output: 100 } }
            : { text: '500 items', toolCalls: [], usage: { input: 1500, output: 100 } };
    };
    const budget = 8000;
    const report = await runGolden({ model, budget });
    assert.ok(report.stopped, 'stopped for the budget');
    assert.ok(report.spent <= budget, `${report.spent} <= ${budget}`);
    assert.ok(report.results.length < report.total);
    assert.strictEqual(calls * 1600, report.spent, 'every call made was counted');
});

test('a model that never stops looking is cut off after the turns, without an answer', async () => {
    let calls = 0;
    const model = async ({ tools }) => {
        calls += 1;
        return { text: null, toolCalls: tools.length ? [{ id: `c${calls}`, name: tools[0].name, input: { aggregate: { op: 'count' } } }] : [], usage: { input: 1, output: 1 } };
    };
    const report = await runGolden({ model, budget: 100_000, only: ['count-all'], maxTurns: 2 });
    assert.strictEqual(calls, 3, 'two turns with the tool, then one without it');
    assert.strictEqual(report.results[0].ok, false);
});
