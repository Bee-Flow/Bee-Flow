'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { model, totalWithTests, check, active } = require('../../stores/lib/businessRules/rules.testkit');
const { draftBusinessRule, inspectBusinessRules } = require('./businessRules.mts');
const { frameAppData } = require('../builderPrompt/appDataFrame.mts');
const registryRead = require('./tools/app_list_business_rules');
const registryDraft = require('./tools/app_business_rules');

test('AI creates an inert draft with executable tests, reads it back and can propose a removal', async () => {
    const wrap = { dataModel: active([check]), dataModelVersion: 4 };
    const persist = async (target, next) => {
        target.dataModel = next;
        return { version: ++target.dataModelVersion };
    };
    const out = await draftBusinessRule(wrap, { rule: totalWithTests }, persist);
    assert.equal(out.saved, 'draft');
    assert.equal(out.modelVersion, 5);
    assert.equal(out.readyForReview, true);
    assert.equal(wrap.dataModel.businessRules.active.length, 1);
    const list = await registryRead.apply(wrap, {});
    assert.equal(list.rules.length, 2);
    assert.equal(list.tests.length, 2);
    assert.equal(list.rules[1].examples, 2);
    assert.deepEqual(inspectBusinessRules(wrap, { ruleId: totalWithTests.id }).rules[0], totalWithTests);
    assert.deepEqual(inspectBusinessRules(wrap, { active: true }).rules.map(r => r.id), [check.id]);
    assert.match(frameAppData(registryRead.name, 'data'), /<app-data/);
    const removal = await draftBusinessRule(wrap, { removeId: check.id }, persist);
    assert.equal(removal.saved, 'draft');
    assert.deepEqual(wrap.dataModel.businessRules.active, [check]);
    assert.deepEqual(wrap.dataModel.businessRules.draft, [totalWithTests]);
    const failing = await draftBusinessRule(wrap, { rule: { ...totalWithTests, limit: 1 } }, persist);
    assert.equal(failing.readyForReview, false);
});

test('AI cannot activate, write arbitrary schema or run an owner-only call in a delegated session', async () => {
    const fail = async () => assert.fail('refuse before a save');
    assert.ok((await registryDraft.apply({ dataModel: model }, { rule: totalWithTests, activateBusinessRules: true })).error);
    const bad = await draftBusinessRule({ dataModel: model }, { rule: { ...totalWithTests, field: 'unknown' } }, fail);
    assert.ok(bad.errors.length);
    assert.ok((await draftBusinessRule({ dataModel: model }, { removeId: 'rule_gone' }, fail)).error);
    const other = { partSaves: {}, dataModel: model };
    assert.match((await draftBusinessRule(other, { rule: check }, fail)).error, /owner/);
    assert.match(inspectBusinessRules(other, {}).error, /owner/);
});

test('a concurrent unrelated edit is preserved but a new activation or same-rule edit requires review', async () => {
    const base = active([check]);
    const next = { ...base, businessRules: { ...base.businessRules, draft: [check] } };
    const wrap = { dataModel: base };
    const persist = async (_wrap, _model, rebase) => {
        const merged = rebase(next);
        assert.deepEqual(merged.businessRules.draft, [check, totalWithTests]);
        const concurrent = { ...next, businessRules: { ...next.businessRules, draft: [{ ...totalWithTests, limit: 7 }] } };
        assert.ok(rebase(concurrent).error);
        assert.ok(rebase(active([check], 2)).error);
        return { version: 5 };
    };
    const out = await draftBusinessRule(wrap, { rule: totalWithTests }, persist);
    assert.equal(out.saved, 'draft');
    assert.deepEqual(wrap.dataModel, base);
});
