// @typecheck strict
'use strict';
// The in-product counterpart of the Studio MCP tool of the same name (builderTools/runTools.mts).
module.exports = {
    name: 'app_run_tests',
    since: 3,
    description: 'Run the tests of this app against the saved draft, as the app owner (owner only). Nothing a test runs reaches outside Bee Flow: mails, writes and automations are recorded (sent, wouldWrite, effects), AI and outside reads use the test\'s mocks, and a step without one ends the test in error needs_mock. Answers { verdict, parts, failures[{ test, path, expected, actual, step, explain }], summary, tests }; a test is passed | failed | error | infra (a limit cut it short; never a pass) | not_run. tier "fast" (the default) runs the tests a change since the last publication touches (every test before the first publication) within the fast budget; tier "full" runs every test of the app; only narrows to test ids or names.',
    schema: {
        type: 'object',
        properties: {
            tier: { type: 'string', enum: ['fast', 'full'], description: 'The round: fast (default; the tests a change since the last publication touches, within the fast budget) or full (every test of the app, within the check budget).' },
            only: { type: 'array', items: { type: 'string' }, description: 'Only these tests, by id or name (at most 50).' },
            actionIds: { type: 'array', items: { type: 'string' }, description: 'Only the tests of these actions (at most 50).' },
            names: { type: 'array', items: { type: 'string' }, description: 'Only the tests with these names (at most 50).' },
        },
    },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderRunTests(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_apps_tab.act_run_tests', en: 'Ran the tests' },
};
