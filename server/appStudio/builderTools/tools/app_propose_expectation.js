// @typecheck strict
'use strict';
// Propose a change of what saved tests expect; a person confirms it (appTests/proposals.mts).
module.exports = {
    name: 'app_propose_expectation',
    since: 3,
    description: 'Propose that saved tests expect something else, because you changed the app ON PURPOSE (a regression you repair instead). One call per cause: cause is one sentence (why), changes the expectations it moves: { test (id or name), path, op, value } replaces the expectation on that path, { test, path, remove: true } drops it. Nothing changes now: the user sees one card with every change before and after, and your turn ends there. When they confirm, it is applied for you. To ADD an expectation, use app_upsert_test instead (no confirmation needed).',
    schema: {
        type: 'object',
        properties: {
            cause: { type: 'string', description: 'One sentence: the change you made on purpose that moves these expectations (at most 200 characters).' },
            changes: {
                type: 'array',
                description: '1-20 changes of this one cause.',
                items: {
                    type: 'object',
                    properties: {
                        test: { type: 'string', description: 'The id or name of the saved test (app_list_tests).' },
                        path: { type: 'string', description: 'The path of the expectation to change, as saved.' },
                        op: { type: 'string', description: 'The new operator (is, eq, contains, gt, isNotEmpty, ...).' },
                        value: { description: 'The new value, for an operator that takes one.' },
                        remove: { type: 'boolean', description: 'true: drop this expectation.' },
                    },
                    required: ['test', 'path'],
                },
            },
        },
        required: ['cause', 'changes'],
    },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderProposeExpectation(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_propose_expectation', en: 'Proposed a test change' },
};
