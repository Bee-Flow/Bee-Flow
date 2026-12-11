'use strict';

// The budgets per screen (appBudgets.mts): settings of the installation, 0 = unlimited, and every
// refusal names the setting.

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { appBudgets, budgetProblems, assertWithinBudgets, definitionByteCeiling, BUDGET_DEFAULTS } = require('./appBudgets.mts');
const { LIMITS } = require('./componentSpecs');

const KEYS = ['STUDIO_APP_SCREEN_MAX_NODES', 'STUDIO_APP_SCREEN_MAX_BYTES', 'STUDIO_APP_MAX_SCREENS', 'STUDIO_APP_MAX_DEFINITION_BYTES'];
afterEach(() => { for (const k of KEYS) delete process.env[k]; });

/** An app of `screens` screens with `nodes` components each (one section holds them). */
function app(screens, nodes) {
    return {
        meta: { name: 'Budget' },
        screens: Array.from({ length: screens }, (_, i) => ({
            id: `scr_b${i}`, name: `Screen ${i}`,
            sections: [{ id: `sec_b${i}`, children: Array.from({ length: Math.max(0, nodes - 1) }, (_, j) => ({ id: `cmp_b${i}x${j}`, type: 'text', props: { text: 'x' } })) }],
        })),
    };
}

test('the defaults are the catalogue numbers; the whole document keeps its own ceiling, below the JSON parser limit', () => {
    assert.deepEqual(appBudgets(), { screenNodes: LIMITS.MAX_SCREEN_NODES, screenBytes: LIMITS.MAX_SCREEN_BYTES, screens: LIMITS.MAX_SCREENS, documentBytes: 8 * 1024 * 1024 });
    assert.equal(BUDGET_DEFAULTS.screenNodes, 500);
    assert.equal(BUDGET_DEFAULTS.screenBytes, 512 * 1024);
    assert.equal(LIMITS.MAX_DEFINITION_BYTES, definitionByteCeiling());
    const { APP_JSON_LIMIT_BYTES } = require('./runBodyLimit.mts');
    assert.ok(definitionByteCeiling() < APP_JSON_LIMIT_BYTES / 2, 'the editor\'s whole-app save stays under the parser limit');
    process.env.STUDIO_APP_MAX_DEFINITION_BYTES = '4096';
    const { validateAppDefinition } = require('./validate');
    const big = validateAppDefinition({ ...app(1, 1), homeScreenId: 'scr_b0', meta: { name: 'x'.repeat(4000), description: 'y'.repeat(1000) } });
    assert.ok(big.errors.some((e) => e.code === 'shape.too_large' && e.message.includes('STUDIO_APP_MAX_DEFINITION_BYTES')), JSON.stringify(big.errors.map((e) => e.code)));
});

test('a screen above STUDIO_APP_SCREEN_MAX_NODES is refused with a sentence that names the setting', () => {
    process.env.STUDIO_APP_SCREEN_MAX_NODES = '20';
    const [problem] = budgetProblems(app(1, 21));
    assert.equal(problem.code, 'screen.too_many_nodes');
    assert.match(problem.message, /Screen "Screen 0" has 21 sections and components, which exceeds this installation's limit of 20 per screen \(STUDIO_APP_SCREEN_MAX_NODES\)\./);
    assert.deepEqual(budgetProblems(app(3, 20)), [], 'every screen at the budget fits, whatever the app holds together');
});

test('a screen above STUDIO_APP_SCREEN_MAX_BYTES, and an app above STUDIO_APP_MAX_SCREENS, are refused by name', () => {
    process.env.STUDIO_APP_SCREEN_MAX_BYTES = '2048';
    process.env.STUDIO_APP_MAX_SCREENS = '2';
    const codes = budgetProblems(app(3, 40)).map((p) => `${p.code} ${p.message}`);
    assert.ok(codes.some((c) => c.startsWith('shape.too_many_screens') && c.includes('(STUDIO_APP_MAX_SCREENS)')), codes.join('\n'));
    assert.ok(codes.some((c) => c.startsWith('screen.too_large') && c.includes('(STUDIO_APP_SCREEN_MAX_BYTES)')), codes.join('\n'));
});

test('0 means unlimited', () => {
    for (const k of KEYS) process.env[k] = '0';
    assert.deepEqual(budgetProblems(app(2, 900)), []);
    assert.equal(definitionByteCeiling(), Infinity);
});

test('an app of 300 screens fits the default budgets', () => {
    assert.deepEqual(budgetProblems(app(300, 30)), []);
});

test('a save is validated per screen: the error names the setting, and the old whole-app count is gone', () => {
    const { validateAppDefinition } = require('./validate');
    process.env.STUDIO_APP_SCREEN_MAX_NODES = '30';
    const errorsOf = (def) => validateAppDefinition({ ...def, homeScreenId: 'scr_b0' }).errors;
    const over = errorsOf(app(1, 31)).find((e) => e.code === 'screen.too_many_nodes');
    assert.ok(over && over.message.includes('(STUDIO_APP_SCREEN_MAX_NODES)'), JSON.stringify(over));
    assert.ok(!errorsOf(app(4, 30)).some((e) => /too_many_nodes/.test(e.code)), 'four full screens: 120 together, each inside');
});

test('the store refuses a definition over a budget with a 422 whose sentence an import passes on', () => {
    process.env.STUDIO_APP_SCREEN_MAX_NODES = '5';
    assert.throws(() => assertWithinBudgets(app(1, 6)), (e) => e.status === 422 && e.code === 'app_over_budget'
        && /exceeds/.test(e.message) && e.message.includes('STUDIO_APP_SCREEN_MAX_NODES'));
    assert.doesNotThrow(() => assertWithinBudgets(app(1, 5)));
});
