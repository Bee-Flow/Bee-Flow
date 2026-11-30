const {test} = require('node:test');
const assert = require('node:assert/strict');
const {planTriggerUpdate} = require('./coworkTrigger');

test('file subscriptions follow explicit pause and resume, including retries', async () => {
    const existing = {id: 'files', userId: 'owner', triggerKind: 'file'};
    const update = body => planTriggerUpdate({existing, body, userId: 'owner', resolvedAgentId: null, session: {}, resolveAgentId: async () => null});
    for (const isActive of [false, false, true]) assert.equal((await update({isActive})).syncs, true);
    assert.equal((await update({title: 'Invoices'})).syncs, false);
});

test('a mail task without an agent can be changed while it runs as its steps, and not otherwise', async () => {
    const mail = {provider: 'gmail', event: 'mail.new', filter: {}};
    const update = (existing, body) => planTriggerUpdate({existing: {id: 'm', userId: 'owner', triggerKind: 'app_event', trigger: mail, isActive: false, agentId: null, ...existing}, body, userId: 'owner', resolvedAgentId: undefined, session: {}, resolveAgentId: async () => null});
    assert.equal((await update({setup: {steps: 'wanted'}}, {title: 'Renamed'})).kind, 'app_event');
    assert.equal((await update({planId: 'plan-1', setup: null}, {title: 'Renamed'})).kind, 'app_event');
    await assert.rejects(update({setup: {steps: 'ai'}}, {title: 'Renamed'}), /agentId is required/);
});
