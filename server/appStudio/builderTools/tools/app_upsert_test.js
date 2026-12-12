// @typecheck strict
'use strict';
// Write a test of the app (appTests/runTests.mts upsertTest, as the AI).
module.exports = {
    name: 'app_upsert_test',
    since: 3,
    description: 'Write a test of this app, or extend one (same kind, target and name). kind "action": target { actionId }, spec { scope?, mock?, expect } as in app_save_test. intent: one sentence of what the test guards, in business words; a person confirms it in the Tests tab, and only a confirmed test counts as coverage. characterise: true pins the CURRENT behaviour of something you are about to change ("current behaviour, not confirmed"). A saved test only grows: you cannot remove it or drop or change one of its expectations; propose a change with app_propose_expectation.',
    schema: {
        type: 'object',
        properties: {
            kind: { type: 'string', enum: ['action'], description: 'The kind of test.' },
            target: { type: 'object', description: 'What the test is about: { actionId } for an action test.', properties: { actionId: { type: 'string' } } },
            name: { type: 'string', description: 'The test name, unique per target (1-80 characters).' },
            spec: {
                type: 'object',
                description: 'action: { scope?, mock?, expect: [{ path, op, value }] }.',
                properties: {
                    scope: { type: 'object' },
                    mock: { type: 'object' },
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
