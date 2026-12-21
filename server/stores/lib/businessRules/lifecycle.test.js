'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { app, model, parent, child, totalWithTests, total, check, transition, approval, related, withTests, active, policy } = require('./rules.testkit');
const { prepareRuleSave, migrationPolicy, previewPolicy } = require('./lifecycle.mts');
const { businessRuleErrors } = require('./validate.mts');
const { checkWrite, activationConflicts } = require('./state.mts');
const { compilePolicy } = require('./policy.mts');
const { validateDataModel, canonicalizeDataModel } = require('../../../appStudio/dataModel');
const { previewRuleChanges } = require('../../studioAppData/rulePreview.mts');
const { buildAccessContract, compareContracts } = require('../../../appStudio/goLive/accessContract.mts');

const save = { ownerId: app.userId, actorId: app.userId, currentVersion: 3, expectedVersion: 3 };
const activate = { ...save, activate: true };
const draft = { ...model, businessRules: { active: [], draft: [totalWithTests] } };
const withDraft = rules => ({ ...model, businessRules: { active: [], draft: rules } });
const refusal = fn => assert.throws(fn, { code: 'business_rule', status: 422, safe: true });

test('schema and copied designs preserve every rule and both repeatable examples', () => {
    const ready = active([totalWithTests, related, transition, approval, check]);
    assert.deepEqual(validateDataModel(ready).errors, []);
    assert.deepEqual(canonicalizeDataModel(ready).model.businessRules, ready.businessRules);
    assert.deepEqual(previewPolicy(ready).tests.map(t => [t.allowed, t.expected]), [[true, true], [false, false]]);
    assert.equal(migrationPolicy(undefined, ready).rules[0].examples, undefined);
    assert.equal(migrationPolicy(model, draft), undefined);
});

test('reject unsafe, foreign, ambiguous and unknown inputs without a database read', () => {
    for (const bad of [
        { ...check, field: 'unknown' }, { ...check, value: '1' }, { ...check, otherField: 'amount' },
        { ...check, id: '__proto__' }, { ...check, field: 'amount" DESC' }, { ...check, script: 'oops' },
        { ...approval, roles: ['not_a_role'] }, { ...approval, field: 'amount' }, { ...approval, released: approval.approved },
        { ...related, relatedField: 'region' }, { ...total, group: 'amount' }, { ...transition, to: 'pending' },
    ]) assert.ok(businessRuleErrors(withDraft([bad])).length, bad.kind);
    for (const extra of [{ source: { kind: 'datatable' } }, { layer: 'source' }]) {
        const linked = { ...draft, tables: [{ ...parent, ...extra }, child] };
        assert.match(businessRuleErrors(linked).join(), /linked table/);
    }
    assert.ok(businessRuleErrors(withDraft([check, check])).length);
    assert.ok(businessRuleErrors(withDraft([approval, { ...approval, id: 'rule_more' }])).length);
});

test('a concept is inert, only its owner activates its exact saved version and deletion is explicit', () => {
    assert.deepEqual(prepareRuleSave(model, draft, save), {});
    assert.match(prepareRuleSave(model, draft, activate).error, /Save the draft/);
    assert.match(prepareRuleSave(draft, draft, { ...activate, actorId: 'other' }).error, /owner/);
    assert.match(prepareRuleSave(draft, draft, { ...activate, expectedVersion: 2 }).error, /Reload/);
    assert.match(prepareRuleSave(draft, { ...draft, extra: true }, activate).error, /saved revision/);
    const { settings } = prepareRuleSave(draft, draft, activate);
    assert.equal(settings.activatedBy, app.userId);
    assert.equal(settings.activeVersion, 4);
    assert.equal(settings.draft, undefined);
    const live = { ...model, businessRules: settings };
    for (const candidate of [model, draft, { ...live, businessRules: { ...settings, activatedBy: 'other' } }]) {
        assert.match(prepareRuleSave(live, candidate, save).error, /Active rules/);
    }
    const empty = { ...live, businessRules: { ...settings, draft: [] } };
    const next = prepareRuleSave(empty, empty, { ...activate, expectedVersion: 5, currentVersion: 5 });
    assert.deepEqual(next.settings.active, []);
    assert.equal(migrationPolicy(live, { ...live, businessRules: next.settings }).version, 6);
});

test('activation needs an allowed and a refused example that agree with the stored logic', () => {
    for (const rule of [total, { ...totalWithTests, limit: 1 }, { ...totalWithTests, examples: totalWithTests.examples.slice(1) }]) {
        const current = withDraft([rule]);
        assert.match(prepareRuleSave(current, current, activate).error, /example/);
    }
});

test('empty, unrelated and non-exercising examples cannot greenlight an activation', () => {
    for (const rows of [{}, { [parent.id]: [] }, { [child.id]: [{ id: 'r' }] }]) {
        const draft = withDraft([withTests(check, [null, rows], [null, rows])]);
        assert.match(businessRuleErrors(draft).join(), /proposed record/);
        assert.match(prepareRuleSave(draft, draft, activate).error, /example/);
    }
    const before = { [parent.id]: [{ id: 'r', title: 'pending' }] };
    const after = { [parent.id]: [{ id: 'r', title: 'done' }] };
    const noChange = withDraft([withTests(transition, [before, before], [before, after, 'member'])]);
    assert.match(prepareRuleSave(noChange, noChange, activate).error, /example/);
});

test('the preview checks every page and emits only the rule and message, never hidden values', async () => {
    const getModel = async () => ({ model });
    const trace = [];
    const hidden = 'not shown';
    const result = await previewRuleChanges(app, draft, getModel, async (owner, id, sql, params) => {
        assert.equal(owner, app.userId); assert.equal(id, app.id);
        trace.push([sql, params]);
        return { rows: [{ id: params.length ? 'r2' : 'r1', amount: 6, region: hidden }], truncated: !params.length };
    });
    assert.deepEqual(trace[1][1], ['r1']);
    assert.deepEqual(result.conflicts, [{ ruleId: total.id, message: total.message }]);
    assert.equal(JSON.stringify(result).includes(hidden), false);
    assert.equal(result.tests.length, 2);
    const renamed = { ...draft, tables: [{ ...parent, key: 'other' }] };
    const refused = await previewRuleChanges(app, renamed, getModel, () => assert.fail('untrusted table name'));
    assert.match(refused.conflicts[0].message, /Save the table changes/);
});

test('a change to active protection requires acknowledgement, draft edits do not', () => {
    const compare = (a, b) => compareContracts(buildAccessContract({}, a), buildAccessContract({}, b));
    assert.deepEqual(compare(model, draft), []);
    const live = active([totalWithTests]);
    assert.deepEqual(compare(draft, live).map(l => l.code), ['business_rule_added']);
    assert.deepEqual(compare(live, model).map(l => l.code), ['business_rule_removed']);
    const change = compare(live, active([{ ...totalWithTests, limit: 12 }]));
    assert.equal(change[0].direction, 'weaker');
    assert.equal(change[0].code, 'business_rule_changed');
    assert.ok(change[0].text.includes(total.name));
    assert.equal(JSON.stringify(buildAccessContract({}, live)).includes('examples'), false);
});

test('check, related, approval and transition fixtures run with their own before state and role', () => {
    const state = (title, amount = 12, cost = 12) => ({
        [parent.id]: [{ id: 'r', title, amount }], [child.id]: [{ id: 'c', parent_id: 'r', cost }],
    });
    const before = state('pending');
    const changed = state('approved');
    const current = withDraft([
        withTests(check, [null, before], [null, state('pending', -1)]),
        withTests(related, [null, before], [null, state('pending', 11)]),
        withTests(approval, [before, changed], [before, changed, 'member']),
        withTests(transition, [before, state('done')], [before, state('done'), 'member']),
    ]);
    assert.deepEqual(validateDataModel(current).errors, []);
    const preview = previewPolicy(current);
    assert.equal(preview.tests.length, 8);
    assert.ok(preview.tests.every(t => t.allowed === t.expected));
    assert.ok(prepareRuleSave(current, current, activate).settings);
});

test('activating a new approval for a detail does not inherit the parent approval', () => {
    const detail = { ...approval, id: 'rule_detail', tableId: child.id, lines: undefined, field: 'cost' };
    const schema = structuredClone(active([approval, detail]));
    schema.tables[1].fields.push({ id: 'fld_state0', name: 'Status', key: 'title', type: 'text' });
    assert.deepEqual(businessRuleErrors(schema), []);
    const rows = {
        [parent.id]: [{ id: 'p', title: 'approved' }],
        [child.id]: [{ id: 'c', parent_id: 'p', cost: 15, title: 'approved' }],
    };
    const next = compilePolicy(schema, [approval, detail]);
    assert.deepEqual(activationConflicts(next, policy([approval]), rows), [{ ruleId: detail.id, message: detail.message }]);
    assert.deepEqual(activationConflicts(next, next, rows), []);
});

test('exact decimal sums include every row, allow compensating writes and reject absent numbers', () => {
    const rule = policy([{ ...total, limit: 0.3 }]);
    const run = (amounts) => checkWrite(rule, { [parent.id]: amounts.map((amount, i) => ({ id: String(i), amount })) }, {}, {});
    assert.deepEqual(run([0.1, '0.2']), []);
    assert.deepEqual(run([1, '-7e-1']), []);
    for (const values of [[0.1, '0.200000000000000001'], [null], [''], ['wrong']]) refusal(() => run(values));
});
