'use strict';

/** A small, app-neutral data model shared by rule, engine and concurrency tests. */
const { baseModel } = require('../../../testUtils/studioAppDataHarness');
const { createPgAppEngine } = require('../pgAppEngine');
const { compilePolicy } = require('./policy.mts');

const app = { id: 'rules', userId: 'owner', organizationId: 'org-a' };
const model = baseModel();
model.modelVersion = 3;
const [parent] = model.tables;
const child = {
    id: 'tbl_items0', key: 'items', name: 'Items',
    fields: [
        { id: 'fld_ref00', key: 'parent_id', name: 'Parent', type: 'relation', relation: { table: parent.id } },
        { id: 'fld_cost0', key: 'cost', name: 'Cost', type: 'number' },
    ], access: structuredClone(parent.access),
};
model.tables.push(child);
const rule = (kind, extra) => ({ kind, tableId: parent.id, id: 'rule_' + kind,
    name: 'Validate ' + kind, message: 'Refused by ' + kind, ...extra });
const total = rule('total', { field: 'amount', group: 'region', limit: 10 });
const check = rule('check', { field: 'amount', op: 'gte', value: 0 });
const transition = rule('transition', { field: 'title', from: 'pending', to: 'done', roles: ['manager'] });
const related = rule('related', {
    tableId: child.id, relation: 'parent_id', field: 'cost', op: 'lte', relatedField: 'amount',
});
const approval = rule('approval', {
    lines: { tableId: child.id, relation: 'parent_id', field: 'cost' }, limit: 10, status: 'title',
    pending: 'pending', approved: 'approved', released: 'released', roles: ['manager'],
});

function example(before, rows, expected = true, role = 'manager') {
    return { name: expected ? 'Allowed' : 'Blocked', ...(before ? { before } : {}), rows, expected, role };
}

function withTests(rule, ok, blocked) {
    return { ...rule, examples: [example(ok[0], ok[1], true, ok[2]), example(blocked[0], blocked[1], false, blocked[2])] };
}

const totalWithTests = withTests(total, [null, { [parent.id]: [{ id: 'a', amount: 10 }] }],
    [null, { [parent.id]: [{ id: 'a', amount: 5 }, { id: 'b', amount: 6 }] }]);

function active(rules, version = 1) {
    return { ...model, businessRules: { active: rules, activeVersion: version } };
}

function pgRulesEngine(getClient, overrides = {}) {
    return createPgAppEngine({
        getClient, runQuery: async () => { throw Error('A rule read must use the transaction client'); },
        schemaFor: id => 'app_' + id, entityLabel: 'Studio', logPrefix: 'StudioRuleTest',
        businessRules: true, assertAccess: async (_db, owner) => {
            if (owner !== app.userId) throw Error('Wrong owner');
        }, ...overrides,
    });
}

const policy = (rules, version = 1) => compilePolicy(model, rules, version);

module.exports = {
    app, model, parent, child, total, check, transition, related, approval, active, withTests, totalWithTests,
    pgRulesEngine, policy,
};
