// @typecheck strict
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mayReadSource, acceptsDelivery } = require('./sourceAccess.mts');

const mail = { userId: 'owner', provider: 'nextcloud', eventType: 'mail.new', organizationId: 'org' };
const gate = {
    ownerRefusal: async () => null,
    resolveGate: async () => ({
        effectiveIntegrations: new Set(['nextcloud-mail']),
        isAppOn: (/** @type {string} */ id) => id === 'nextcloud-mail',
    }),
};

test('a mail grant cannot read Talk, Files, Gmail or an unknown event', async () => {
    assert.equal(await mayReadSource(mail, null, gate), true);
    for (const eventType of ['talk.message.received', 'file.new', 'mail.unknown']) {
        assert.equal(await mayReadSource({ ...mail, eventType }, null, gate), false);
    }
    assert.equal(await mayReadSource({ ...mail, provider: 'gmail' }, null, gate), false);
});

test('a removed owner, changed group or degraded entitlement service prevents source reads', async () => {
    assert.equal(await mayReadSource(mail, null, { ...gate, ownerRefusal: async a => a.organizationId === 'org' ? 'inactive' : null }), false);
    assert.equal(await mayReadSource(mail, null, { ...gate, resolveGate: async () => ({
        isAppOn: () => false, effectiveIntegrations: new Set(['nextcloud-mail']),
    }) }), false);
    assert.equal(await mayReadSource(mail, null, { ...gate, resolveGate: async () => ({
        isAppOn: () => true, effectiveIntegrations: null,
    }) }), false);
});

test('the entered trigger, event, source owner and current grants must all match', async () => {
    const payload = { provider: 'nextcloud', event: 'mail.new' };
    const trigger = { id: 'mail', kind: 'app_event', appEvent: payload };
    const delivery = { userId: 'owner', organizationId: 'org', rootStepId: 'mail', payload, trigger, session: null };
    assert.equal(await acceptsDelivery(delivery, async watch => { assert.deepEqual(watch, mail); return true; },
        async () => ({ 'nextcloud-mail': { mode: 'all' } })), true);
    assert.equal(await acceptsDelivery(delivery, async () => false), false);
    assert.equal(await acceptsDelivery({ ...delivery, rootStepId: 'other' }, async () => true), false);
    assert.equal(await acceptsDelivery({ ...delivery, payload: { ...payload, event: 'file.new' } }, async () => true), false);
});
