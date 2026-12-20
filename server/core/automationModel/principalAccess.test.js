'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { principalIssue, stageIssues } = require('./principalAccess.mts');
const { ownerRefusal } = require('../automationRunner/ownerGate.mts');
const { principalFor, rightsOf } = require('../../shared/stagePrincipal.mts');
const rights = { enabled: true, allowHttp: true, allowWebhooks: false, connectionIds: ['shared'] };
const stage = { projectId: 'st', runAsUserId: principalFor('st'), identityPolicy: rights };
const flow = (...steps) => ({ trigger: { kind: 'manual' }, steps });
const task = { type: 'http_request', auth: { connectionId: 'shared' } };
const withFlow = definition => [{ kind: 'automation', ref: 'a', entity: { definition } }];

test('a stage principal can only use the selected connections in local automation steps', () => {
    const ok = flow({ type: 'parallel', branches: [[task], [{ type: 'set' }]] });
    assert.deepEqual(stageIssues(stage, withFlow(ok)), []);
    assert.deepEqual(stageIssues({ ...stage, runAsUserId: 'person' }, [{ kind: 'app' }]), []);
    assert.equal(stageIssues(stage, [{ kind: 'app' }])[0].code, 'stage_identity_scope');
    assert.match(principalIssue(ok, { ...rights, allowHttp: false }), /cannot send HTTP/);
    assert.match(principalIssue(ok, { ...rights, connectionIds: [] }), /approved/);
    assert.equal(rightsOf({ ...rights, allowHttp: false }), null);
    assert.equal(rightsOf({ ...rights, connectionIds: [null] }), null);
    assert.ok(stageIssues({ ...stage, projectId: 'other' }, withFlow(ok)).length);
    assert.match(principalIssue({ ...ok, runPolicy: { connections: 'caller' } }, rights), /caller/);
    assert.match(principalIssue(flow({ ...task, cacheInto: { id: 'private' } }), rights), /cache/);
    const external = { ...ok, triggers: [{ kind: 'webhook' }] };
    assert.match(principalIssue(external, rights), /webhook/);
    assert.equal(principalIssue(external, { ...rights, allowWebhooks: true }), null);
});

test('additional triggers, nested calls and unknown tools cannot inherit grants', () => {
    for (const step of [{ type: 'integration_action' }, { type: 'code' }, { type: 'call_block' }, { type: 'future_tool' }]) {
        const nested = flow({ type: 'parallel', branches: [[{ type: 'loop', body: [step] }]] });
        assert.ok(principalIssue(nested, rights));
        assert.ok(principalIssue({ ...flow(), layers: { local: { steps: [step] } } }, rights));
    }
    assert.ok(principalIssue({ ...flow(), triggers: [{ kind: 'app_event' }] }, rights));
});

test('the runner checks the actual deployed part and current organisation entitlement, without a human login', async () => {
    const ref = { userId: stage.runAsUserId, id: 'a', projectId: 'st', organizationId: 'o', definition: flow(task) };
    const deps = { grantFor: async () => rights, getUser: () => assert.fail('service identity is not a user'), organizationEntitled: async org => org === 'o' };
    assert.equal(await ownerRefusal(ref, deps), null);
    assert.equal(await ownerRefusal({ ...ref, id: null }, deps), 'inactive');
    assert.equal(await ownerRefusal({ ...ref, organizationId: 'other' }, deps), 'not_entitled');
    assert.equal(await ownerRefusal(ref, { ...deps, grantFor: async () => null }), 'inactive');
    assert.equal(await ownerRefusal(ref, { ...deps, grantFor: async () => ({ ...rights, enabled: false }) }), 'inactive');
    assert.equal(await ownerRefusal({ ...ref, definition: flow({ type: 'code' }) }, deps), 'not_entitled');
});

test('local parsing excludes AI, and sending a callback needs both permissions', () => {
    const ai = { type: 'parse_json', mode: 'ai' };
    assert.match(principalIssue(flow(ai), rights), /AI parsing/);
    assert.equal(principalIssue(flow({ type: 'parse_json' }), rights), null);
    const callback = { ...task, sendWaitCallback: true };
    const webhooks = { ...rights, allowWebhooks: true };
    assert.match(principalIssue(flow(callback), rights), /callbacks/);
    assert.match(principalIssue(flow(callback), { ...webhooks, allowHttp: false }), /HTTP/);
    assert.equal(principalIssue(flow(callback), webhooks), null);
});
