// @typecheck strict
'use strict';
// The in-product counterpart of the Studio MCP tool of the same name (builderTools/runTools.mts).
module.exports = {
    name: 'app_run_tests',
    since: 3,
    description: require('../testSchemas.mts').runTestsDescription,
    schema: require('../testSchemas.mts').runTestsSchema,
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderRunTests(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_apps_tab.act_run_tests', en: 'Ran the tests' },
};
