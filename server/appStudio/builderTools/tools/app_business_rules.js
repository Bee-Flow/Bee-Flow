// @typecheck strict
'use strict';
module.exports = {
    name: 'app_business_rules',
    since: 9,
    description: 'Draft one server-enforced business rule on app-owned tables, or draft its removal. Read app_get_data_model and app_list_business_rules first. Supply exactly one of rule or removeId. The owner activates in Data > Business rules after checking the examples and current data. Never claim a draft is live.',
    schema: {
        type: 'object',
        properties: {
            removeId: { type: 'string', description: 'Existing rule_… id to remove in the draft.' },
            rule: {
                type: 'object',
                description: 'Complete replacement by id. Use actual table IDs, field keys and role keys. check compares field with value or otherField. related compares field via relation to relatedField. total sums field, optionally per group. transition allows only listed roles to enter the “to” status from the “from” status. approval protects status using either field or lines, requiring approval above limit.',
                properties: {
                    id: { type: 'string', description: 'Stable rule_… id.' },
                    name: { type: 'string' }, message: { type: 'string', description: 'Fixed, actionable refusal. No row values.' },
                    tableId: { type: 'string' }, kind: { type: 'string', enum: ['check', 'related', 'total', 'transition', 'approval'] },
                    field: { type: 'string' }, op: { type: 'string', enum: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte'] },
                    otherField: { type: 'string' }, value: { anyOf: [{ type: 'string' }, { type: 'number' }] },
                    relation: { type: 'string' }, relatedField: { type: 'string' }, group: { type: 'string' }, limit: { type: 'number' },
                    from: { type: 'string' }, to: { type: 'string' }, roles: { type: 'array', items: { type: 'string' } },
                    status: { type: 'string' }, pending: { type: 'string' }, approved: { type: 'string' }, released: { type: 'string' },
                    lines: { type: 'object', properties: { tableId: { type: 'string' }, relation: { type: 'string' }, field: { type: 'string' } } },
                    examples: {
                        type: 'array', items: { type: 'object', properties: {
                            name: { type: 'string' }, expected: { type: 'boolean' }, role: { type: 'string' },
                            before: { type: 'object' }, rows: { type: 'object' },
                        } },
                        description: 'Include a passing and a refused example. before and rows are complete fictional states shaped {tbl_id:[{id:"r1",field:value}]}. expected is true if allowed. Include a proposed row of the main table in every example. For a passing transition, use the same id in the old and new states. For an approval, demonstrate pending to approved with an allowed role.',
                    },
                },
                required: ['id', 'tableId', 'kind', 'name', 'message'],
            },
        },
    },
    apply: (/** @type {Parameters<typeof import('../businessRules.mts').draftBusinessRule>[0]} */ draft, /** @type {unknown} */ args) => require('../businessRules.mts').draftBusinessRule(draft, args),
    mutating: true,
    dataModel: true,
    rebase: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_rule_governance.act_draft_rule', en: 'Drafted a business rule' },
};
