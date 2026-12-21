// @typecheck strict
'use strict';
// The tests of the app with their status and coverage (appTests/runTests.mts listTests).
module.exports = {
    name: 'app_list_tests',
    since: 3,
    description: require('../testSchemas.mts').listTestsDescription,
    schema: require('../testSchemas.mts').listTestsSchema,
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderListTests(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_list_tests', en: 'Read the tests' },
};
