// @typecheck
/**
 * Unit tests: the adapter options of an agent round.
 *
 * Run: node --test core/agentRuntime/chatStream/adapterRoundSetup.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { buildAdapterOptions } = require('./adapterRoundSetup');
const { TIER_DEFAULTS } = require('../../llm/modelResolver');

const DEPS = /** @type {any} */ ({ tierDefaults: () => TIER_DEFAULTS });

/** @param {Record<string, unknown>} over */
function turn(over = {}) {
    return /** @type {any} */ ({
        agent: { model: 'tier:fast', organization_id: 'org-agent' },
        userId: 'u1',
        messageMetadata: { userOrgId: 'org-user' },
        modelToUse: 'Qwen/Qwen3-8B',
        conversation: { id: 'c1' },
        tools: [],
        tierSettings: {},
        effectiveSystemPrompt: 's',
        _adapterIsLocal: true,
        ...over,
    });
}

test("a self-hosted round carries the asker's organisation, for the per-organisation cache salt", () => {
    assert.strictEqual(buildAdapterOptions(turn(), DEPS).orgId, 'org-user');
    assert.strictEqual(buildAdapterOptions(turn({ messageMetadata: {} }), DEPS).orgId, 'org-agent', "else the agent's organisation");
});

test('a hosted round does not carry it: only the self-hosted adapter reads it', () => {
    assert.strictEqual(buildAdapterOptions(turn({ _adapterIsLocal: false }), DEPS).orgId, undefined);
});

test('agent speed is independent from user metadata and belongs to the actual model', () => {
    const tierSettings = { modelId: 'model', serviceTier: 'default' };
    const messageMetadata = { serviceTier: 'ultrafast' };
    const opts = turn({ modelToUse: 'model', tierSettings, messageMetadata });
    assert.strictEqual(buildAdapterOptions(opts, DEPS).serviceTier, 'default');
    assert.strictEqual(buildAdapterOptions({ ...opts, modelToUse: 'other' }, DEPS).serviceTier, undefined);
});
