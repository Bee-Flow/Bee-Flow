// @typecheck strict
'use strict';
// Write a test of the app (appTests/runTests.mts upsertTest, as the AI).
module.exports = {
    name: 'app_upsert_test',
    since: 3,
    description: require('../testSchemas.mts').upsertTestDescription + ' Check verification.status after saving a component test. Use app_propose_expectation to propose a change for human review.',
    schema: require('../testSchemas.mts').upsertTestSchema,
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderUpsertTest(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_upsert_test', en: 'Wrote a test' },
};
