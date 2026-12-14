'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { emptyDefinition } = require('../componentSpecs');
const { applyToolCall } = require('../builderTools');
const { REVIEW_ACTION } = require('./aiActionsTopic.mts');
const { executeDataStep } = require('../actionExecutor');
const ai = require('../aiRuntime');

const app = { id: 'app_triage', userId: 'owner', organizationId: null };
const model = { modelVersion: 1, tables: [], roles: [] };
const viewer = { viewerId: 'reviewer', role: 'member', viewer: { id: 'reviewer' } };
const wrap = () => ({ def: emptyDefinition('Service'), dataModel: model, userId: app.userId, datasetIds: [] });

test('the AI guidance is available on request and its example survives the builder as a typed, review-only sequence', async t => {
    const state = wrap();
    const response = await applyToolCall('app_inspect_catalog', { components: ['topic:ai_actions'] }, state);
    const guide = response.topics.ai_actions;
    assert.ok(guide.includes(JSON.stringify(REVIEW_ACTION)));
    for (const word of ['kb_query', 'ai_extract', 'lookupTables', 'dictation', 'ai_chat', 'repairRounds', 'approval']) {
        assert.ok(guide.includes(word), word);
    }
    const result = await applyToolCall('app_set_action', { action: structuredClone(REVIEW_ACTION) }, state);
    assert.ok(!result.error, result.error);
    const stored = state.def.actions[result.actionId];
    assert.deepEqual(stored.resultShape, REVIEW_ACTION.resultShape);
    assert.deepEqual(stored.steps.map(s => s.kind), ['ai_generate', 'return']);
    const [step, end] = stored.steps;
    assert.equal(end.value.expr, 'vars.proposal');
    assert.equal(step.repairRounds, 0);
    assert.equal(step.temperature, 0);
    assert.deepEqual(step.checks, REVIEW_ACTION.steps[0].checks);
    const value = { message: 'A valve leaks', categories: ['Repair', 'Estimate'], privateNote: 'Do not forward' };
    const accepted = { category: 'Repair', summary: 'Replace valve', evidence: 'valve leaks' };
    t.mock.method(ai, 'resolveOwnerModel', async () => ({ modelId: 'mock', options: {}, tierName: 'standard' }));
    t.mock.method(ai, 'groundWithKB', async () => ({ context: '', chunks: [] }));
    const generate = t.mock.method(ai, 'runStructuredWithTools', async () => ({
        structured: { ...accepted, unrequested: 'discard' },
    }));
    const run = () => executeDataStep(app, model, step, { ...viewer, value });
    const good = await run();
    assert.equal(good.ok, true);
    assert.deepEqual(good.result, accepted);
    const prompt = generate.mock.calls[0].arguments[2].user;
    assert.ok(prompt.includes(value.message) && prompt.includes('Estimate'));
    assert.ok(!prompt.includes(value.privateNote));
    generate.mock.mockImplementation(async () => ({ structured: { ...accepted, category: 'Anything' } }));
    const bad = await run();
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'ai_check_failed');
    assert.equal(generate.mock.callCount(), 2, 'one call per attempt, no unrequested retry');
});

test('a search from a generated screen uses the current viewer and explicitly chosen knowledge base', async t => {
    const search = t.mock.method(ai, 'groundWithKB', async () => ({ context: '', chunks: [] }));
    const question = 'Where is the service interval?';
    const result = await executeDataStep(app, model, {
        kind: 'kb_query', knowledgeBaseIds: ['kb_manual'], topK: 5, resultVar: 'sources',
        query: { kind: 'formula', expr: 'value.question' },
    }, { ...viewer, value: { question, viewerId: app.userId, knowledgeBaseIds: ['kb_other'] } });
    assert.equal(result.ok, true);
    assert.deepEqual(result.result, { results: [], count: 0 });
    const opts = search.mock.calls[0].arguments[1];
    assert.equal(opts.viewer.id, viewer.viewerId);
    assert.equal(opts.query, question);
    assert.deepEqual(opts.knowledgeBaseIds, ['kb_manual']);
    assert.equal(opts.topK, 5);
});
