'use strict';
/**
 * A team plan that waits for the person's start (./planApproval.mts): what the saved session
 * keeps, what a plan is made on, and what the coordinator is told about it.
 * Run: cd server && node --test usecases/ai/appStudioBuilder/team/planApproval.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { keptPlan, planBasis, waitingPlanNote, startNote } = require('./planApproval.mts');

const KEPT = {
    planId: 'tplan_1', request: 'Build a shop', replans: 1, basis: 'abc', createdAt: '2026-01-01T00:00:00.000Z',
    plan: {
        summary: 'Two agents build the shop.', contract: 'Orders are in the table orders.', leftOut: ['studio_team.left_tests_owner'],
        agents: [
            { id: 'data', kind: 'data', title: 'Data model', brief: 'A table orders.', screens: [], after: [], tier: 'pro' },
            { id: 'build_orders', kind: 'build', title: 'Orders', brief: 'The list.', screens: [{ name: 'Orders', purpose: 'All orders', id: 'scr_made_before' }, { name: 'Home', purpose: '', existingId: 'scr_home', id: 'scr_home' }], after: ['data'], usesCode: true, tier: 'turbo' },
        ],
    },
};

test('the plan a session kept comes back as it was written; a screen the run still has to make carries no id', () => {
    const kept = keptPlan(JSON.parse(JSON.stringify(KEPT)));
    assert.equal(kept.planId, 'tplan_1');
    assert.equal(kept.replans, 1);
    assert.deepEqual(kept.plan.agents.map((a) => [a.id, a.kind, a.after]), [['data', 'data', []], ['build_orders', 'build', ['data']]]);
    assert.deepEqual(kept.plan.agents[1].screens, [{ name: 'Orders', purpose: 'All orders' }, { name: 'Home', purpose: '', existingId: 'scr_home', id: 'scr_home' }]);
    assert.deepEqual(kept.plan.leftOut, ['studio_team.left_tests_owner']);
    // The tier the coordinator picked and the code a part places start with the plan; a tier this server does not know is left out.
    assert.deepEqual(kept.plan.agents.map((a) => [a.tier, a.usesCode]), [['pro', undefined], [undefined, true]]);
});

test('what is not a plan this server wrote is no plan', () => {
    for (const raw of [null, 'plan', {}, { planId: 'x' }, { planId: 'x', plan: { agents: [] } }, { planId: 'x', plan: { agents: [{ id: 'a', kind: 'coordinator' }] } }, { plan: KEPT.plan }]) {
        assert.equal(keptPlan(raw), null, JSON.stringify(raw));
    }
});

test('a plan is made on the screens and the tables of the app: a label leaves it, a screen or a field changes it', () => {
    const def = { meta: { name: 'Shop' }, screens: [{ id: 'scr_a', name: 'Orders', sections: [] }] };
    const model = { tables: [{ id: 'tbl_o', key: 'orders', name: 'Orders', fields: [{ key: 'title', type: 'text' }] }] };
    const basis = planBasis(def, model);
    assert.equal(planBasis({ ...def, meta: { name: 'Renamed' }, screens: [{ ...def.screens[0], sections: [{ id: 'sec_1', children: [] }] }] }, { tables: [{ ...model.tables[0], name: 'Order list' }] }), basis);
    assert.notEqual(planBasis({ ...def, screens: [...def.screens, { id: 'scr_b', name: 'Stock' }] }, model), basis, 'a screen was added');
    assert.notEqual(planBasis({ ...def, screens: [{ id: 'scr_a', name: 'Sales' }] }, model), basis, 'a screen was renamed');
    assert.notEqual(planBasis(def, { tables: [{ ...model.tables[0], fields: [{ key: 'title' }, { key: 'due' }] }] }), basis, 'a field was added');
    assert.notEqual(planBasis(def, { tables: [] }), basis, 'a table was removed');
    assert.equal(planBasis(null, null), planBasis({}, {}));
});

test('the coordinator reads the plan that waits, and whether it may still change it; at the start it reads the approved plan', () => {
    const kept = keptPlan(KEPT);
    const open = waitingPlanNote(kept, { replansLeft: 2 });
    assert.match(open, /A PLAN OF THIS RUN WAITS FOR THE PERSON'S START\. Nothing of it is built yet\./);
    assert.match(open, /- \[build\] Orders \(screens "Orders", "Home"\): The list\./);
    assert.match(open, /call app_plan_team again with the WHOLE plan/);
    assert.match(waitingPlanNote(kept, { replansLeft: 0 }), /Do not plan again/);
    assert.doesNotMatch(waitingPlanNote(kept, { replansLeft: 0 }), /call app_plan_team again/);
    assert.match(waitingPlanNote(kept, { replansLeft: null }), /call app_plan_team again/, 'no limit');
    const start = startNote(kept);
    assert.match(start, /The person approved your plan, and it starts now/);
    assert.match(start, /Do NOT fill the screens of the plan and do not plan again/);
});
