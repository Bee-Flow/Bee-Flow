// @typecheck strict
'use strict';
// Write a test of the app (appTests/runTests.mts upsertTest, as the AI).
module.exports = {
    name: 'app_upsert_test',
    since: 3,
    description: 'Write a test of this app, or extend one (same kind, target and name). kind "action": target { actionId }, spec { scope?, mock?, expect } as in app_save_test. kind "component": target { component }, spec { values, mocks?, journey?, viewport?, expect: [{ path: text|calls|errors|layout, op, value? }] }: the code component drawn on its own with those values and the fake broker (as app_code_render); write one for every code component you make. Use {path:"layout",op:"fits"} to check the component width after the journey. In the builder check verification.status after saving a component test. Fix failures and rerun with app_run_tests. kind "load": target { source }, spec { input: [source rows], expect: { inserted?, rejected?, rows?: { rows, columns?, ordered? }, rejects? } }: the rows are test data, no source is contacted. kind "recipe": target { table } (a model table), spec { given: { <raw table>: [rows] }, expect: { rows?, count?, totals?: [{ column, by?, is }] } }. kind "measure": target { measure }, spec { as?: "persona:<key>", given?, query?: { by?, filters?, params?, sort?, limit?, range?, topN? }, expect: { rows?, hidden? } } with the numbers worked out by hand: you write the test and may propose expectations from a run, you never loosen one. Only the owner of the app writes load and recipe tests. intent: one sentence of what the test guards, in business words; a person confirms it in the Tests tab, and only a confirmed test counts as coverage. characterise: true pins the CURRENT behaviour of something you are about to change ("current behaviour, not confirmed"). A saved test only grows: you cannot remove it or drop or change one of its expectations; propose a change with app_propose_expectation.',
    schema: {
        type: 'object',
        properties: {
            kind: { type: 'string', enum: ['action', 'component', 'load', 'recipe', 'measure'], description: 'The kind of test.' },
            target: { type: 'object', description: 'What the test is about: { actionId } for an action test, { component } for a component test, { source } for a load test, { table } for a recipe test, { measure } for a measure test.', properties: { actionId: { type: 'string' }, component: { type: 'string' }, source: { type: 'string' }, table: { type: 'string' }, measure: { type: 'string' } } },
            name: { type: 'string', description: 'The test name, unique per target (1-80 characters).' },
            spec: {
                type: 'object',
                description: 'action: { scope?, mock?, expect: [{ path, op, value }] }. component: { values, mocks?, journey?, viewport?, expect }.',
                properties: {
                    scope: { type: 'object' },
                    values: { type: 'object' },
                    mocks: { type: 'object' },
                    ...require('../componentJourneySchema.mts').componentJourneyFields,
                    mock: { type: 'object' },
                    input: { type: 'array', items: { type: 'object' } },
                    given: { type: 'object' },
                    as: { type: 'string' },
                    query: { type: 'object' },
                    expect: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, op: { type: 'string' }, value: {} }, required: ['path', 'op'] } },
                },
            },
            intent: { type: 'string', description: 'One sentence: what this test guards, in the words of the business (at most 300 characters).' },
            characterise: { type: 'boolean', description: 'true: this test pins the current behaviour before a change.' },
        },
        required: ['kind', 'target', 'name', 'spec'],
    },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderUpsertTest(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_upsert_test', en: 'Wrote a test' },
};
