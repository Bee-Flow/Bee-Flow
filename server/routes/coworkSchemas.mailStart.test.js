/**
 * routes/coworkSchemas.js: a task that starts on a new mail runs as an agent, or as its own fixed steps once they
 * are approved (core/cowork/mailTriggerRun.mts runs an item with a plan as that plan). So a create may leave the agent
 * out only when it asks for fixed steps; anything else on a mail still needs one.
 *
 * Run: cd server && node --test routes/coworkSchemas.mailStart.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { CreateBody } = require('./coworkSchemas');

const MAIL = { title: 'Client mail', prompt: 'Summarise it', triggerKind: 'app_event', trigger: { provider: 'msgraph', event: 'mail.new', filter: {} } };
const issues = (body) => (CreateBody.safeParse(body).error?.issues || []).map((i) => i.path.join('.'));

test('a mail start with fixed steps needs no agent', () => {
    assert.deepStrictEqual(issues({ ...MAIL, setup: { steps: true } }), []);
});

test('a mail start without fixed steps still needs an agent', () => {
    assert.deepStrictEqual(issues(MAIL), ['agentId']);
    assert.deepStrictEqual(issues({ ...MAIL, setup: { steps: false } }), ['agentId']);
    assert.deepStrictEqual(issues({ ...MAIL, agentId: 'a1' }), []);
});
