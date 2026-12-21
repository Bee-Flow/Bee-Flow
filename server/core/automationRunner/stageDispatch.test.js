'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeLeafRunner } = require('./stepLeaf');
const { stageDispatchFor, assertStageDispatch } = require('./stageDispatch.mts');

const automation = { id: 'a', projectId: 'p', userId: 'stage-principal:p', organizationId: 'o' };
const rights = { enabled: true, allowHttp: true, allowWebhooks: true, connectionIds: ['shared'] };
const denied = { errorClass: 'stage_identity_scope', retryable: false };

test('a stage resolves no user session, groups or administrator role', async () => {
    const { resolveUserSession } = require('./sessionResolution');
    const { resolveRunIdentity, runOrgFor } = require('./runSetup');
    const lookup = () => assert.fail('service execution has no user account');
    const session = await resolveUserSession(automation.userId);
    assert.equal(session, null);
    assert.equal(runOrgFor(automation, session), automation.organizationId);
    assert.deepEqual(await resolveRunIdentity({ loadAudience: lookup, loadUserStore: lookup }, automation), {
        runUserGroupIds: [], runUserOrgRole: null, runUserHomeOrgId: null, runIdentityError: null,
    });
});

test('a running service loses access as soon as either the stage or the organisation revokes a connection', async () => {
    let policy = rights;
    let shared = true;
    const stageDispatch = stageDispatchFor(automation, {
        grantFor: async part => part.id === 'a' ? policy : null,
        connectionAvailable: async (org, id) => org === 'o' && id === 'shared' && shared,
    });
    const ctx = { userId: automation.userId, stageDispatch };
    const check = () => assertStageDispatch(ctx, 'http_request', 'shared');
    await check();
    shared = false;
    await assert.rejects(check(), denied);
    shared = true;
    for (const change of [{ connectionIds: [] }, { allowHttp: false }, { enabled: false }]) {
        policy = { ...rights, ...change };
        await assert.rejects(check(), denied);
    }
    policy = null;
    await assert.rejects(check(), denied);
    await assert.rejects(assertStageDispatch({ userId: automation.userId }, 'http_request'), denied);
    await assertStageDispatch({ userId: 'person' }, 'http_request');
});

test('a disabled webhook permission cannot send a reply even with an open response channel', async () => {
    let allowWebhooks = true;
    const replies = [];
    const stageDispatch = stageDispatchFor(automation, {
        grantFor: async () => ({ ...rights, allowWebhooks }),
        connectionAvailable: async () => false,
    });
    const ctx = { userId: automation.userId, stageDispatch, onWebhookResponse: (_id, reply) => replies.push(reply) > 0 };
    const leaf = makeLeafRunner({}, () => {});
    const step = { type: 'webhook_response', id: 'ack', replyStatus: 200, replyCode: 'ready' };
    const run = () => leaf(step, ctx, {}, 'live');
    assert.equal((await run()).output.sent, true);
    allowWebhooks = false;
    await assert.rejects(run(), denied);
    assert.equal(replies.length, 1);
});

test('timer and callback checkpoints recheck the grant, including callback-bearing requests', async () => {
    const { execWait } = require('./execControl');
    let policy = rights;
    const stageDispatch = stageDispatchFor(automation, {
        grantFor: async () => policy, connectionAvailable: async () => true,
    });
    const ctx = { userId: automation.userId, stageDispatch };
    const wait = () => execWait({ id: 'w', waitMode: 'callback', callbackTimeoutSeconds: 3600 }, ctx, {}, 'live');
    const send = () => assertStageDispatch(ctx, 'http_callback', 'shared');
    await send();
    await assert.rejects(wait(), { waitStatus: 'awaiting_callback' });
    policy = { ...rights, allowHttp: false };
    await assert.rejects(send(), denied);
    policy = { ...rights, allowWebhooks: false };
    await assert.rejects(send(), denied);
    await assert.rejects(wait(), denied);
    await assertStageDispatch(ctx, 'http_request', 'shared');
    await assertStageDispatch(ctx, 'timer');
    policy = null;
    await assert.rejects(assertStageDispatch(ctx, 'timer'), denied);
});
