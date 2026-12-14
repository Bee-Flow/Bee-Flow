// @typecheck strict
'use strict';
// The tests of the app with their status and coverage (appTests/runTests.mts listTests).
module.exports = {
    name: 'app_list_tests',
    since: 3,
    description: 'List the tests of this app: per test its kind, target, name, last status (passed | failed | error | infra | not_run), revision, intent and coverage (confirmed; "current behaviour, not confirmed" for a characterisation; a smoke test that only checks ok never counts), plus the actions without a confirmed test. Read it before you change an action, to know which tests guard it.',
    schema: {
        type: 'object',
        properties: {
            kind: { type: 'string', enum: ['action', 'component', 'load', 'recipe', 'measure'], description: 'Only tests of this kind.' },
            status: { type: 'string', enum: ['passed', 'failed', 'error', 'infra', 'not_run'], description: 'Only tests with this last status.' },
        },
    },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderListTests(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_list_tests', en: 'Read the tests' },
};
