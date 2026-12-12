// @typecheck strict
'use strict';
// The older name of app_upsert_test for action tests (builderTools/runTools.mts); a later change removes it.
module.exports = {
    name: 'app_save_test',
    since: 3,
    description: 'Older name of app_upsert_test for an action test: save (or extend, by actionId + name) a repeatable TEST of one action: a scope, mocks and expectations, kept with the app but outside its definition. A saved test only grows: you cannot remove it or drop or change one of its expectations (propose that with app_propose_expectation). Run tests with app_run_tests. expect is a list of { path, op, value }: path is ok, stopped, vars.<name>, result.…, sent.count, effects.count, wouldWrite.items[0].values.<field>, or a step path with .status, .result…, .error, .count, .mocked; op is one of is, isNot, eq, neq, contains, notContains, startsWith, endsWith, gt, gte, lt, lte, isEmpty, isNotEmpty. mock and scope are as in app_run_action.',
    schema: {
        type: 'object',
        properties: {
            actionId: { type: 'string', description: 'The act_… id of the action the test runs.' },
            name: { type: 'string', description: 'The test name, unique per action (1-80 characters).' },
            scope: { type: 'object', description: 'As app_run_action scope: { vars?, form?, item?, params?, trigger?, value? }.', properties: { vars: { type: 'object' }, form: { type: 'object' }, item: {}, params: { type: 'object' }, trigger: { type: 'object' }, value: {} } },
            mock: { type: 'object', description: 'As app_run_action mock: { "<step path>": <answer> }. Every AI step, knowledge or dataset read, web request, browse, screening and approval the test reaches needs one.' },
            expect: {
                type: 'array',
                description: '1-50 expectations; each must hold.',
                items: { type: 'object', properties: { path: { type: 'string' }, op: { type: 'string' }, value: {} }, required: ['path', 'op'] },
            },
        },
        required: ['actionId', 'name'],
    },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../runTools.mts').builderSaveTest(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_apps_tab.act_save_test', en: 'Saved a test' },
};
