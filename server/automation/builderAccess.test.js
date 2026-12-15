// @typecheck
'use strict';

const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { serve } = require('../testUtils/routeHarness');
const { makeSwaps } = require('../testUtils/swaps');
const permissions = require('../auth/permissions');
const { assertStartAccess } = require('../usecases/automation/runStart.mts');
const { requireAuthorForAutomationWrites, requireBuilderForWrites, requireAutomationAuthor } = require('./builderAccess');

const { swap, restore } = makeSwaps();
const stub = (_req, res) => res.json({ passed: true });
const api = serve('/api/automation', [requireAuthorForAutomationWrites, stub]);
const author = serve('/api/automation/builder', [requireAutomationAuthor, stub]);
const step = serve('/api/step', [requireBuilderForWrites, stub]);
const user = id => ({ id, role: 'admin', organizationId: 'other' });
before(() => {
    swap(permissions, 'resolveFreshAccountPermissions', async (id) => {
        if (id === 'error') throw new Error('offline');
        if (id === 'suspended') return null;
        return { orgId: id === 'personal' ? null : 'home', holds: right => id === 'author' && right === 'use_automations' };
    });
});
after(async () => {
    restore();
    await Promise.all([api.close(), author.close(), step.close()]);
});

test('author actions require the current role even with old admin flags or a different request organisation', async () => {
    for (const [method, path] of [
        ['POST', '/'], ['POST', '/import'], ['POST', '/code/test'], ['POST', '/a/steps/s/run'],
        ['POST', '/a/dry-run'], ['POST', '/a/publish'], ['POST', '/a/activate/'], ['POST', '/a/form-test'],
        ['PUT', '/a'], ['PUT', '/a/shares'], ['DELETE', '/a'], ['DELETE', '/a/run'],
        ['POST', '/a/run/nested'], ['POST', '/future-write'], ['POST', '/runs//cancel'],
        ['POST', '/a/run//'], ['POST', '/a/runs//retry'], ['POST', '/a/runs/r/retry/subroute'],
    ]) {
        const res = await api.call(method, '/api/automation' + path, { user: user('member'), body: { organizationId: 'other' } });
        assert.equal(res.status, 403, path);
        assert.equal(res.body.code, 'automation_author_required');
    }
    for (const [id, expected] of [['author', 200], ['personal', 200], ['suspended', 403], ['error', 503]]) {
        assert.equal((await api.call('POST', '/api/automation', { user: user(id) })).status, expected);
    }
    assert.equal((await api.call('POST', '/api/automation', { user: null })).status, 401);
});

test('run participants reach their separate per-resource checks without authoring privileges', async () => {
    for (const path of ['/a/run', '/a/runs/r/retry', '/a/caller-notice/seen', '/a/agent-invoke', '/a/form-pick',
        '/runs/r/approve', '/runs/r/approve-step', '/runs/r/form', '/runs/r/cancel', '/Runs/R/Cancel/', '/a/Run/', '/A/Runs/R/Retry/']) {
        assert.equal((await api.call('POST', '/api/automation' + path, { user: user('member') })).status, 200, path);
    }
    assert.equal((await api.call('GET', '/api/automation/forms')).status, 200);
    assert.equal((await step.call('GET', '/api/step/chat-tools')).status, 200);
    assert.equal((await step.call('POST', '/api/step/a/publish')).status, 403);
    assert.equal((await author.call('GET', '/api/automation/builder/session/a')).status, 403);
    assert.equal((await author.call('POST', '/api/automation/builder/stream')).status, 403);
});

test('a revoked editor can start a published run, but cannot test, retry a test or start a draft', async () => {
    const published = { liveVersion: 1, liveDefinition: { trigger: { kind: 'manual' } } };
    const editor = { role: 'edit' };
    await assertStartAccess(published, editor, false, 'member');
    await assertStartAccess(published, editor, true, 'author');
    await assert.rejects(assertStartAccess(published, editor, true, 'member'), { code: 'automation_author_required' });
    await assert.rejects(assertStartAccess({ liveVersion: null }, editor, false, 'member'), { code: 'automation_author_required' });
});
