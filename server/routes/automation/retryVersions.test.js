'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../../stores/automationStore');
const { retrySelection } = require('./retryVersions');

const incoming = { id: 'orders', kind: 'webhook' };
const manual = { id: 'start', kind: 'manual' };
const flow = {
    id: 'invoices', liveVersion: 3, version: 4,
    liveDefinition: { trigger: manual, triggers: [incoming], steps: [{ id: 'removed', type: 'condition' }] },
    definition: { trigger: manual, steps: [] },
};

function retry(fields) {
    const original = { id: 'prior', triggerKind: 'webhook', rootStepId: incoming.id, ...fields };
    return retrySelection({ body: {} }, null, { a: flow, original });
}

test('a legacy primary resolves on the original version before entering a reordered trigger list', async t => {
    t.mock.method(store, 'getVersionDefinition', async (_id, version) => version === 1 ? { trigger: incoming } : null);
    const result = await retry({ version: 1, rootStepId: null });
    assert.equal(result.rootStepId, incoming.id);
    assert.equal(result.automation.id, flow.id);
});

test('missing, reused and incompatible trigger ids cannot redirect a repeat run', async t => {
    t.mock.method(store, 'getVersionDefinition', async (_id, version) =>
        version === 2 ? { trigger: { ...incoming, kind: 'manual' } } : null);
    for (const fields of [
        { rootStepId: 'unknown' },
        { rootStepId: 'removed' },
        { rootStepId: null },
        { version: 2, triggerKind: 'manual' },
        { version: 1, rootStepId: null },
    ]) {
        await assert.rejects(retry(fields), { status: 409, code: 'retry_trigger_changed' }, JSON.stringify(fields));
    }
});

test('ordinary repeat runs check live triggers, real tests and previews check the working copy', async () => {
    assert.equal((await retry({})).rootStepId, incoming.id);
    await assert.rejects(retry({ isTest: true }), { code: 'retry_trigger_changed' });
    await assert.rejects(retry({ triggerKind: 'dry_run' }), { code: 'retry_trigger_changed' });
    const result = await retry({ triggerKind: 'manual', rootStepId: null });
    assert.equal(result.rootStepId, manual.id);
});
