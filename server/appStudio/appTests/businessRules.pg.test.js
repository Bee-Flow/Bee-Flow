'use strict';

/** Saved Studio action scenarios, real stores and the production runner. The
 * fixtures and all writes must remain in the test copy across repeated rounds. */
process.env.STUDIO_APP_ENGINE = 'pg';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { close } = require('../../testUtils/pglitePool').usePglitePool();
const { model, parent, child, approval, totalWithTests, withTests } = require('../../stores/lib/businessRules/rules.testkit');

const owner = 'rule-author', org = 'rule-org';
const literal = value => ({ kind: 'static', value });
const expr = value => ({ kind: 'formula', expr: value });
const eq = (path, value) => ({ path, op: 'eq', value });
const create = amount => ({ kind: 'create_record', tableId: parent.id, values: { title: literal('pending'), region: literal('r'), amount } });
const approve = {
    kind: 'update_record', tableId: parent.id, recordId: expr('item.id'), expectedUpdatedAt: expr('item.updated_at'),
    values: { title: literal('approved') },
};
const changeDetail = { kind: 'update_record', tableId: child.id, recordId: expr('vars.detail.id'), values: { cost: literal(19) } };
const sequence = (...steps) => ({ kind: 'sequence', steps });
const actions = {
    act_submit: sequence({ kind: 'transaction', idempotencyKey: expr('vars.request'), steps: [create(literal(2)), create(expr('vars.amount'))] }),
    act_review: sequence(approve),
    act_stale: sequence(changeDetail, approve),
    act_change: sequence(approve, changeDetail),
};
const definition = {
    schemaVersion: 9, meta: { name: 'Test' }, theme: {}, homeScreenId: 'scr_main01',
    roles: [{ id: 'manager', name: 'Manager' }, { id: 'member', name: 'Member' }],
    screens: [{ id: 'scr_main01', name: 'Home', sections: [{
        id: 'sec_main01', children: Object.keys(actions).map((id, i) => ({
            id: 'cmp_action' + i, type: 'button', props: { label: 'Action ' + i }, onClick: id,
        })),
    }] }],
    actions,
};
let appId, runner;

function ruleDraft() {
    const data = title => ({
        [parent.id]: [{ id: 'r', title }], [child.id]: [{ id: 'c', parent_id: 'r', cost: 11 }],
    });
    const pass = [data('pending'), data('approved'), 'manager'];
    const denied = [data('pending'), data('approved'), 'member'];
    return { ...model, businessRules: { active: [], draft: [totalWithTests, withTests(approval, pass, denied)] } };
}

async function setup() {
    await require('../../stores/userStore').initDB();
    const apps = require('../../stores/studioAppStore');
    const data = require('../../stores/studioAppDataStore');
    await apps.initDB();
    await data.initDB();
    runner = require('./runTests.mts');
    const app = await apps.createStudioApp({ userId: owner, organizationId: org, name: 'Rules' });
    appId = app.id;
    assert.ok((await apps.saveDefinition(appId, owner, definition)).ok);
    const goLive = { actorId: owner };
    const draft = await data.saveDataModel(appId, owner, ruleDraft(), { expectedVersion: 0, goLive });
    assert.ok(draft.ok, JSON.stringify(draft));
    const saved = await data.getDataModel(appId, owner);
    const activated = await data.saveDataModel(appId, owner, saved.model, { expectedVersion: draft.version, goLive, activateBusinessRules: true });
    assert.ok(activated.ok, JSON.stringify(activated));
    const store = require('../goLive/twin.mts').fixtureStore();
    const seed = (tableId, row) => store.putPart(appId, { setKey: 'default', part: 'rows', tableId }, [row], owner);
    await seed(parent.id, { $key: 'base', title: 'pending', region: 'r', amount: 1 });
    await seed(child.id, { $key: 'line', parent_id: { $ref: 'tasks.base' }, cost: 11 });
    await store.putPart(appId, { setKey: 'default', part: 'personas', tableId: '' }, [{ key: 'lead', role: 'manager' }], owner);
}
before(setup, { timeout: 180_000 });
after(close);

async function save(name, actionId, spec) {
    const result = await runner.upsertTest({ appId, name, kind: 'action', target: { actionId }, spec, intent: name, confirm: true },
        owner, runner.defaultTestDeps(), 'person');
    assert.ok(result.ok, JSON.stringify(result));
    return result.test.id;
}

async function exercise(only) {
    const out = await runner.runTests({ appId, only }, owner);
    assert.deepEqual(out.tests?.map(r => r.status), only.map(() => 'passed'), JSON.stringify(out).slice(0, 3400));
    const live = await require('../../stores/studioAppDbStore').query(owner, appId, 'SELECT id FROM tasks');
    assert.deepEqual(live.rows, [], 'Studio never touches the original records');
}

test('accepted and rejected transactions produce repeatable test evidence without duplicate suppression across tests', async () => {
    const submit = (amount, ok) => save(ok ? 'At the limit' : 'Over the limit', 'act_submit', {
        scope: { vars: { request: 'stable', amount } },
        expect: [eq('ok', ok), eq('rows.tasks.count', ok ? 3 : 1), ...(ok ? [] : [eq('steps[0].code', 'business_rule')])],
    });
    const ids = [await submit(7, true), await submit(8, false)];
    await exercise(ids);
    await exercise(ids);
});

test('the decision must come from the right role and match the reviewed parent and all detail rows', async () => {
    const scope = { item: { $ref: 'tasks.base' }, vars: { detail: { $ref: 'items.line' } } };
    const as = 'persona:lead', state = 'rows.tasks.base.title';
    const ids = [
        await save('Manager can approve', 'act_review', { as, scope, expect: [eq('ok', true), eq(state, 'approved')] }),
        await save('Owner is not the assigned reviewer', 'act_review', { scope, expect: [eq('ok', false), eq('steps[0].code', 'business_rule'), eq(state, 'pending')] }),
        await save('A later edit invalidates the decision', 'act_change', { as, scope, expect: [eq('ok', true), eq(state, 'pending'), eq('rows.items.line.cost', 19)] }),
        await save('A stale review cannot approve a different total', 'act_stale', { as, scope,
            expect: [eq('ok', false), eq('steps[1].code', 'record_conflict'), eq(state, 'pending'), eq('rows.items.line.cost', 19)] }),
    ];
    await exercise(ids);
});
