'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isCurrentSubscription, resolveTierFromSubscription } = require('./subscriptionAccess');

test('only active subscriptions and valid trials grant a tier or add-on', () => {
    for (const status of [undefined, 'suspended', 'cancelled', 'manual_action_required', 'past_due', 'incomplete', 'paused', 'unexpected']) {
        const row = { status, plan_tier: 'enterprise', payment_status: 'paid' };
        assert.equal(isCurrentSubscription(row), false, String(status));
        assert.equal(resolveTierFromSubscription(row), null, String(status));
    }
    const addOn = { status: 'active', plan_name: 'Cedar', plan_tier: null };
    assert.equal(isCurrentSubscription(addOn), true);
    assert.equal(resolveTierFromSubscription(addOn), null);
    assert.equal(resolveTierFromSubscription({ ...addOn, plan_tier: 'enterprise' }), 'enterprise');
});

test('accept a paid trial during a webhook delay, without accepting a missing or invalid end date', () => {
    const trial = { status: 'trialing', plan_tier: 'enterprise' };
    const past = new Date(Date.now() - 60000);
    assert.equal(isCurrentSubscription({ ...trial, trial_end_date: past }), false);
    assert.equal(isCurrentSubscription({ ...trial, trial_end_date: new Date(Date.now() + 60000) }), true);
    const paid = { ...trial, payment_status: 'paid' };
    assert.equal(isCurrentSubscription({ ...paid, trial_end_date: past.toISOString() }), true);
    assert.equal(isCurrentSubscription({ ...paid, trial_end_date: 'invalid' }), false);
    assert.equal(isCurrentSubscription(paid), false);
});
