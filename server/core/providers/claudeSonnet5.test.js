// @typecheck
/**
 * Unit tests — Claude Sonnet 5 (and the adaptive-only family) capability handling.
 *
 * Sonnet 5 is adaptive-thinking-only: it rejects a manual budget_tokens and
 * rejects the temperature/top_p/top_k sampling params (400). These tests lock in
 * that _buildSdkParams never forwards temperature (on API version 2026-10-21
 * no model accepts it) and that budgets are ignored on the adaptive-only family.
 *
 * Plain assert-based suite (node --test compatible; also runnable directly).
 * Run: node --test core/providers/claudeSonnet5.test.js
 */

const assert = require('assert');
const { test } = require('node:test');
const ClaudeProvider = require('./claude');

const p = new ClaudeProvider();
const MSGS = [{ role: 'user', content: 'hi' }];

test('supportsReasoning includes Sonnet 5 / Opus 4.8 / Fable, excludes Haiku', () => {
    assert.strictEqual(p.supportsReasoning('claude-sonnet-5'), true);
    assert.strictEqual(p.supportsReasoning('claude-opus-4-8'), true);
    assert.strictEqual(p.supportsReasoning('claude-fable-5'), true);
    assert.strictEqual(p.supportsReasoning('claude-sonnet-4-6'), true);
    assert.strictEqual(p.supportsReasoning('claude-haiku-4-5'), false);
});

test('isAdaptiveOnlyReasoning: Sonnet 5 / Opus 4.7-4.8 / Fable yes; Sonnet 4.6 / Opus 4.6 no', () => {
    assert.strictEqual(p.isAdaptiveOnlyReasoning('claude-sonnet-5'), true);
    assert.strictEqual(p.isAdaptiveOnlyReasoning('claude-opus-4-7'), true);
    assert.strictEqual(p.isAdaptiveOnlyReasoning('claude-opus-4-8'), true);
    assert.strictEqual(p.isAdaptiveOnlyReasoning('claude-fable-5'), true);
    assert.strictEqual(p.isAdaptiveOnlyReasoning('claude-sonnet-4-6'), false);
    assert.strictEqual(p.isAdaptiveOnlyReasoning('claude-opus-4-6'), false);
});

test('supportsVision includes Sonnet 5 and Fable 5', () => {
    assert.strictEqual(p.supportsVision('claude-sonnet-5'), true);
    assert.strictEqual(p.supportsVision('claude-fable-5'), true);
    assert.strictEqual(p.supportsVision('claude-opus-4-8'), true);
});

test('buildThinking: Sonnet 5 uses adaptive and exposes xhigh', () => {
    const t = p.buildThinking('claude-sonnet-5', { reasoningEffort: 'xhigh' });
    assert.deepStrictEqual(t, { thinking: { type: 'adaptive', display: 'summarized' }, effort: 'xhigh' });
});

test('buildThinking: Sonnet 5 ignores a manual budget (adaptive-only)', () => {
    const t = p.buildThinking('claude-sonnet-5', { budgetTokens: 10000, reasoningEffort: 'high' });
    assert.strictEqual(t.thinking.type, 'adaptive');
    assert.strictEqual(t.thinking.budget_tokens, undefined);
    assert.strictEqual(t.effort, 'high');
});

test('buildThinking: legacy Sonnet 4.6 still honours a manual budget', () => {
    const t = p.buildThinking('claude-sonnet-4-6', { budgetTokens: 10000 });
    assert.deepStrictEqual(t, { thinking: { type: 'enabled', budget_tokens: 10000 } });
});

test('buildThinking: Sonnet 4.6 maps xhigh -> max (no xhigh on legacy)', () => {
    const t = p.buildThinking('claude-sonnet-4-6', { reasoningEffort: 'xhigh' });
    assert.deepStrictEqual(t, { thinking: { type: 'adaptive', display: 'summarized' }, effort: 'max' });
});

test('_buildSdkParams: Sonnet 5 never forwards temperature, sets adaptive + effort', () => {
    const params = p._buildSdkParams('claude-sonnet-5', MSGS, { temperature: 0.7, reasoningEffort: 'high' });
    assert.strictEqual(params.temperature, undefined);
    assert.strictEqual(params.thinking.type, 'adaptive');
    assert.deepStrictEqual(params.output_config, { effort: 'high' });
});

test('_buildSdkParams: Sonnet 5 omits temperature even when thinking is disabled', () => {
    const params = p._buildSdkParams('claude-sonnet-5', MSGS, { temperature: 0.7, reasoningEffort: 'none' });
    assert.strictEqual(params.temperature, undefined);
    assert.strictEqual(params.thinking, undefined);
});

test('_buildSdkParams: legacy Sonnet 4.6 drops the caller temperature too (2026-10-21 rejects it)', () => {
    const params = p._buildSdkParams('claude-sonnet-4-6', MSGS, { temperature: 0.5, reasoningEffort: 'none' });
    assert.strictEqual(params.temperature, undefined);
    assert.strictEqual(params.thinking, undefined);
});


test('modern Claude uses native JSON for a closed classification schema', () => {
    const schema = { type: 'object', properties: { reply: { type: 'boolean' } }, required: ['reply'], additionalProperties: false };
    assert.equal(p.supportsStructuredOutput('claude-sonnet-5-5', schema), true);
    assert.equal(p.supportsStructuredOutput('claude-sonnet-4-6', schema), false);
    assert.equal(p.supportsStructuredOutput('claude-sonnet-5-5', { type: 'object' }), false);
    const params = p._buildSdkParams('claude-sonnet-5-5', MSGS, {
        reasoningEffort: 'low', responseFormat: { type: 'json_schema', json_schema: { name: 'decision', schema } },
    });
    assert.deepEqual(params.output_config.format, { type: 'json_schema', schema });
    assert.equal(params.output_config.effort, 'low');
    assert.equal(params.tool_choice, undefined);
});

test('_buildSdkParams: Haiku 5.x never forwards temperature (it 400s on it)', () => {
    const params = p._buildSdkParams('claude-haiku-5-5', MSGS, { temperature: 0 });
    assert.strictEqual(params.temperature, undefined);
    assert.strictEqual(p._buildSdkParams('claude-haiku-4-5', MSGS, { temperature: 0 }).temperature, undefined, 'nor Haiku 4.5 on 2026-10-21');
});

test('_buildSdkParams: numeric and length constraints are stripped from a json_schema response format', () => {
    const schema = { type: 'object', properties: {
        confidence: { type: 'number', minimum: 0.8, maximum: 1, description: 'kept' },
        name: { type: 'string', maxLength: 20 },
        items: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer', minimum: 0 } } } },
        steps: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'string' } },
        pair: { type: 'array', minItems: 2, items: { type: 'string' } },
    }, required: ['confidence'] };
    const params = p._buildSdkParams('claude-haiku-5-5', MSGS, { responseFormat: { type: 'json_schema', json_schema: { schema } } });
    const sent = params.output_config.format.schema;
    assert.deepStrictEqual(sent.properties.confidence, { type: 'number', description: 'kept' });
    assert.deepStrictEqual(sent.properties.name, { type: 'string' });
    assert.deepStrictEqual(sent.properties.items.items.properties.n, { type: 'integer' });
    assert.deepStrictEqual(sent.properties.steps, { type: 'array', minItems: 1, items: { type: 'string' } }, 'maxItems dropped, minItems 1 kept');
    assert.deepStrictEqual(sent.properties.pair, { type: 'array', items: { type: 'string' } }, 'minItems above 1 dropped');
    assert.deepStrictEqual(sent.required, ['confidence']);
    assert.strictEqual(schema.properties.confidence.minimum, 0.8, 'the caller\'s schema is not mutated');
});
