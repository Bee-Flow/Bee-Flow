'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { previewValues, matchingTrigger } = require('./previewValues.mts');
const { recordedStepResult, recordedIntegrationRead, normalizeRecordedReads } = require('../../core/automationRunner/recordedReads.mts');

const source = { id: 'event', kind: 'app_event', appEvent: { provider: 'gmail', event: 'mail.new' } };
const trigger = { id: 'start', kind: 'manual' };
const read = { id: 'contacts', type: 'integration_action', tool: 'contacts_list', inputs: { limit: { kind: 'literal', value: 5 } } };
const ai = { id: 'note', type: 'ai_step', prompt: 'Summarize' };
const rows = [
    { stepId: read.id, stepType: read.type, input: { limit: 5 }, output: { names: ['Sample'] }, status: 'success' },
    { stepId: ai.id, stepType: ai.type, output: { text: '1 contact' }, status: 'success' },
];
const definition = { steps: [read, ai] };
const replay = (now = definition, recorded = rows) => ({
    testHarness: { recordedReads: normalizeRecordedReads(previewValues(definition, now, recorded)) },
});
const readWith = (ctx, step = read) => recordedIntegrationRead(step, ctx, { steps: {} }, 'dry_run', { sideEffect: false, emptyOutput: () => ({}) });

test('an original secondary start must exist and still be the same app event', () => {
    const def = { trigger, triggers: [source] };
    assert.equal(matchingTrigger(def, def, source.id), source.id);
    assert.equal(matchingTrigger(def, { trigger }, source.id), null);
    assert.equal(matchingTrigger(def, { trigger: { ...trigger, kind: 'webhook' } }), null);
    assert.equal(matchingTrigger(def, { trigger, triggers: [{ ...source, appEvent: {} }] }, source.id), null);
    assert.equal(matchingTrigger(null, def), null);
});

test('reuse a matching response by value and rerun local transforms', () => {
    const ctx = replay({ steps: [{ ...read, label: 'New label' }, ai] });
    assert.deepEqual(readWith(ctx), { output: rows[0].output, dryRunRecorded: true });
    assert.equal(readWith(ctx, { ...read, inputs: {} }).output._noRecording, true);
    assert.equal(recordedStepResult({ id: 'n', type: 'set' }, ctx, { steps: {} }, 'dry_run'), null);
    assert.equal(recordedStepResult(ai, ctx, { steps: {} }, 'live'), null);
    assert.deepEqual(recordedStepResult(ai, ctx, { steps: { contacts: { output: rows[0].output } } }, 'dry_run')?.output, rows[1].output);
});

test('a later failure, changed action or different upstream data never reuses a stale result or calls a model', () => {
    const failed = replay(definition, [...rows, { ...rows[0], status: 'error' }]);
    assert.ok(readWith(failed).output._noRecording);
    assert.ok(readWith(replay({ steps: [{ ...read, tool: 'another_action' }] })).output._noRecording);
    const changed = replay({ steps: [read, { ...ai, prompt: 'Explain' }] });
    assert.equal(recordedStepResult(ai, changed, { steps: {} }, 'dry_run').dryRunFallback, 'no_recording');
    assert.equal(recordedStepResult(ai, replay(), { steps: { contacts: { output: 'different' } } }, 'dry_run').dryRunFallback, 'no_recording');
});

test('a later attempt, including a failure, wins within a leg and attempts restart on a new leg', () => {
    const failed = { ...rows[0], runId: 'old', attempts: 2, status: 'error' };
    const success = { ...rows[0], runId: 'old', attempts: 1 };
    assert.equal(readWith(replay(definition, [failed, success])).dryRunFallback, 'no_recording');
    assert.deepEqual(readWith(replay(definition, [failed, { ...success, runId: 'next' }])).output, success.output);
});

test('missing, simulated, partial and nested values cannot masquerade as real top-level data', () => {
    const truncated = { __truncated__: true };
    for (const patch of [
        { parentStepId: 'layer' }, { status: 'pinned' }, { status: 'skipped' }, { input: truncated },
        { output: truncated }, { output: null }, { input: { limit: '«redacted:key»' } }, { output: { _dryRunRecorded: true } }, { output: { _dryRunSynthesised: true } },
    ]) {
        assert.equal(readWith(replay(definition, [{ ...rows[0], ...patch }])).dryRunFallback, 'no_recording');
    }
    const ctx = replay();
    assert.equal(readWith({ ...ctx, stepRecord: { suppress: true } }).dryRunFallback, 'no_recording');
    const opts = { sideEffect: false, emptyOutput: () => ({}), syntheticInputs: () => true };
    assert.equal(recordedIntegrationRead(read, ctx, {}, 'dry_run', opts).dryRunFallback, 'no_recording');
});

test('an omitted upload, a simulated branch or a loop cannot silently reuse the original AI answer', () => {
    const source = previewValues(definition, definition, rows, { amount: 0, attachment: 'original' });
    const ctx = { testHarness: { recordedReads: normalizeRecordedReads(source) } };
    const trigger = { output: { amount: 0 } };
    assert.equal(recordedStepResult(ai, ctx, { trigger }, 'dry_run').dryRunFallback, 'no_recording');
    const steps = { contacts: { output: rows[0].output, synthesised: true } };
    assert.equal(recordedStepResult(ai, replay(), { steps }, 'dry_run').dryRunFallback, 'no_recording');
    assert.equal(recordedStepResult(ai, { ...replay(), stepRecord: { suppress: true } }, {}, 'dry_run').dryRunFallback, 'no_recording');
});

test('two matching masks never establish that the real input was the same', () => {
    const input = { path: 'prefix «redacted:secret»' };
    const source = previewValues(definition, definition, [{ ...rows[0], input }]);
    assert.deepEqual(Object.keys(source.byKey), []);
});
