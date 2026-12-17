'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execIntegrationAction } = require('./execIntegrationAction');
const { registerRunnerPorts } = require('./featurePorts');
registerRunnerPorts({
    shapeCache: { recordShape: async () => {} },
    outputSchemas: { emptyDryRunOutput: () => ({ items: [] }) },
    stepTypes: { isBuiltinStepType: () => false },
});

const tool = 'nmbrs_list_employees';
const step = { id: 'list', type: 'integration_action', tool, pagination: 'all', inputs: {
    companyId: { kind: 'literal', value: 'sample' }, limit: { kind: 'literal', value: 1 },
} };

function harness() {
    const ctx = { userId: 'user', allowedToolNames: new Set([tool]) };
    const calls = [];
    const audit = [];
    const deps = {
        COLLECTION_OP_MAX_ITEMS: 10,
        safety: {
            resolveAutomationPolicy: async () => ({}), buildAuditBase: () => ({}),
            guardToolInput: async value => ({ value }), prepareForEgress: value => value,
            guardToolOutput: async result => ({ result: { ...result, items: result.items.map(row => ({ safe: row.id })) } }),
            restoreForRunState: value => value, logEgress: async entry => audit.push(entry.toolArgs),
            buildPiiSummary: () => ({ categories: { Email: 1 }, groups: { Contact: 1 }, source: 'guard' }),
        },
        toolDispatcher: () => ({
            executeTool: async (name, args, identity) => {
                calls.push([name, args, identity.userAuth.userId]);
                const offset = args.offset || 0;
                return { items: [{ id: offset }], count: 1, total: 2, offset, hasMore: !offset, nextOffset: offset ? null : 1 };
            },
        }),
        connectionResolution: () => ({ isLendingEnabled: () => false }),
        stepInputsSynthetic: () => false, isEmptyToolResult: () => false, isToolErrorResult: () => false,
    };
    const run = (over = {}, mode = 'live') => execIntegrationAction({ ...step, ...over }, ctx, { steps: {} }, mode, deps);
    return { run, ctx, calls, audit };
}

test('runner applies the guards, authenticated dispatch and audit to each page and counts their PII together', async () => {
    const { run, calls, audit } = harness();
    const result = await run();
    const inputs = [0, 1].map(offset => ({ companyId: 'sample', limit: 1, offset }));
    assert.deepEqual(audit, inputs);
    assert.deepEqual(calls, inputs.map(input => [tool, input, 'user']));
    assert.deepEqual(result.output, { items: [{ safe: 0 }, { safe: 1 }], count: 2, total: 2, offset: 0, hasMore: false, nextOffset: null });
    assert.equal(result.piiSummary.categories.Email, 2);
    assert.equal(result.piiSummary.groups.Contact, 2);
});

test('pagination is opt-in and cannot bypass permission checks or replay a write', async () => {
    const { run, ctx, calls } = harness();
    assert.equal((await run({ pagination: undefined })).output.nextOffset, 1);
    assert.ok(!('offset' in calls[0][1]));
    await assert.rejects(run({ tool: 'gmail_send_email' }), /does not support/);
    await assert.rejects(run({ askOnce: true }), /askOnce/);
    ctx.allowedToolNames.clear();
    await assert.rejects(run(), /permission/);
    assert.equal(calls.length, 1);
});

test('recorded-only dry runs never try to fetch a missing page', async () => {
    const { run, ctx, calls } = harness();
    ctx.testHarness = { recordedReads: { recordedOnly: true, byKey: {} } };
    const result = await run({}, 'dry_run');
    assert.equal(result.dryRunFallback, 'no_recording');
    assert.equal(calls.length, 0);
});

test('a replay accepts a complete recording but never hands on an old first page as a whole list', async () => {
    const { recordingKey, persistedInputOfStep } = require('./recordedReads.mts');
    const { run, ctx, calls } = harness();
    const key = recordingKey(step.id, tool, persistedInputOfStep(step, { steps: {} }));
    const first = { offset: 0, items: [{ id: 'a' }], count: 1, total: 2, nextOffset: 1, hasMore: true };
    const byKey = { [key]: first };
    ctx.testHarness = { recordedReads: { recordedOnly: true, byKey } };
    await assert.rejects(run({}, 'dry_run'), /recorded answer/);
    byKey[key] = { ...first, hasMore: false, nextOffset: null, total: 1 };
    assert.deepEqual((await run({}, 'dry_run')).output, byKey[key]);
    assert.equal(calls.length, 0);
});
