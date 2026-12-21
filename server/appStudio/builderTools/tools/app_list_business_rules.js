// @typecheck strict
'use strict';
module.exports = {
    name: 'app_list_business_rules',
    since: 9,
    description: 'List the proposed rules (or active rules if no draft exists), and run their saved examples without reading or writing app data. Ask for one ruleId to inspect all of its examples.',
    schema: {
        type: 'object', properties: {
            ruleId: { type: 'string' }, active: { type: 'boolean', description: 'Inspect the active version even if there is a draft.' },
        },
    },
    apply: (/** @type {Parameters<typeof import('../businessRules.mts').inspectBusinessRules>[0]} */ draft, /** @type {unknown} */ args) => require('../businessRules.mts').inspectBusinessRules(draft, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_rule_governance.act_review_rules', en: 'Checked the business rules' },
};
