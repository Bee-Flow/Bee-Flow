// @typecheck
/**
 * Agent chat names its setup steps on the activity line, like direct chat:
 * "Selecting best model…" while an auto tier is classified, and "Loading
 * tools…" while the tool stack (integration tokens, MCP) is assembled.
 *
 * Run: cd server && node --test core/agentRuntime/chatStream/turnSetup.phases.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { installResolveStub } = require('../../../testUtils/stubRequire');

const fx = { agentModel: 'tier:auto' };
const restore = installResolveStub({
    '../../aiAgent': {
        getAIConfig: async () => ({}),
        getProviderForModel: async () => ({ providerType: 'claude', providerName: 'claude', url: 'u', apiKey: 'k' }),
    },
    '../../../stores/agentStore': { getForRuntime: async () => ({ id: 'a1', model: fx.agentModel, organization_id: 'org1' }) },
    '../modelResolver': { resolveAgentModel: async () => 'claude-x' },
    '../toolStackAssembly': { assembleToolStack: async () => ({ tools: [], disableExternalTools: true }) },
    '../sharedThread': { setupSharedThreadTurnLock: async () => ({ _sharedThread: null }) },
});
after(restore);

const { setupTurn } = require('./turnSetup');

async function phasesOf(agentModel, modelTier) {
    fx.agentModel = agentModel;
    /** @type {string[]} */
    const phases = [];
    await setupTurn({
        agentId: 'a1', userId: 'u1', userMessage: 'hoi', userAuth: /** @type {any} */ ({}),
        onEvent: (event, data) => { if (event === 'phase') phases.push(`${data.stage}:${data.status}`); },
        messageMetadata: /** @type {any} */ ({ ephemeral: true, ...(modelTier ? { modelTier } : {}) }),
        _pendingTurnReleases: new Map(), _turnCallId: 't1',
    });
    return phases;
}

test('an auto tier is classified under "Selecting best model…", and the tools load under "Loading tools…"', async () => {
    assert.deepEqual(await phasesOf('tier:auto'), ['tier_classify:start', 'tier_classify:end', 'loading_tools:start', 'loading_tools:end']);
});

test('a model that is not a tier resolves through auto too, so it is announced the same way', async () => {
    assert.deepEqual((await phasesOf('gpt-x')).slice(0, 2), ['tier_classify:start', 'tier_classify:end']);
});

test('a fixed tier picks no model by classification: only the tools are announced', async () => {
    assert.deepEqual(await phasesOf('tier:fast'), ['loading_tools:start', 'loading_tools:end']);
    assert.deepEqual(await phasesOf('tier:auto', 'pro'), ['loading_tools:start', 'loading_tools:end'], 'the client\'s tier wins over the agent\'s');
});
