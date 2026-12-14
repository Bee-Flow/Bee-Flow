// @typecheck strict
'use strict';
// Propose the look of a screen as the baseline of a screen test; a person approves it (appTests/baselineApproval.mts).
module.exports = {
    name: 'app_propose_baseline',
    since: 3,
    description: 'Propose how a screen looks now as the baseline of a screen test (a test of kind "screen" or a public page with baseline: true). The test runs once in the app\'s test copy and its drawing waits as a proposal. You never approve a baseline: the user sees one card and your turn ends there; when they confirm, the look becomes the baseline. Use it after you changed a screen on purpose, or for a new screen test, and say in one sentence what you changed.',
    schema: {
        type: 'object',
        properties: {
            testId: { type: 'string', description: 'The id or name of the screen test (app_list_tests).' },
        },
        required: ['testId'],
    },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderProposeBaseline(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_propose_baseline', en: 'Proposed a screen baseline' },
};
