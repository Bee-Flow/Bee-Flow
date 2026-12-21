'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
// Exercise the real menus, draft and prompt assembly without a database,
// model credentials or a chargeable request.
const { preloadStubs } = require('../../../testUtils/stubRequire');
preloadStubs(require, {
    '../../../stores/userStore': {},
    '../../../stores/configStore': { getConfig: async () => null },
    '../../../stores/automationStore': { getAutomationsForUser: async () => [] },
    '../../../automation/builderDocumentCatalog': { buildDocumentCatalogForUser: async () => [] },
});

const { emptyDefinition } = require('../../../appStudio/componentSpecs');
const { assembleTurnPrompt } = require('./promptAssembly');
const { agentMenu } = require('./team/agentTools.mts');
const { fitRequest } = require('./contextWindow.mts');
const { nameOfTool } = require('./toolGuide.mts');

const roles = ['coordinator', 'data', 'code', 'build', 'tests'];
const question = 'Build an order app with filters and an export to CSV.';

async function prepare(modelId, agentKind, more = {}) {
    const prompt = await assembleTurnPrompt({
        send: () => {}, userId: 'owner', resolvedTier: 'smart', modelId, agentKind,
        draftWrap: { def: emptyDefinition('Orders'), userId: 'owner' },
        priorSnapshot: null, isApproval: false, planMode: 'auto', workMode: agentKind ? undefined : 'build',
        editorContext: null, inboundImages: [], modelSupportsVision: true, personLanguage: 'en',
        effectiveMessage: question, ...more,
    });
    const tools = agentKind ? agentMenu(prompt.tools, agentKind) : prompt.tools;
    return fitRequest({
        tools, plan: prompt.contextPlan, messages: prompt.messages,
        anchor: prompt.messages.length - 1, requested: 16_384,
    });
}

test('full and lean profiles preserve a reusable prefix and all tools across ordinary follow-ups', async () => {
    const next = 'Add a chart for sales.';
    for (const id of ['claude-sonnet-5-5', 'claude-haiku-4-5', 'gpt-5.6', 'gemini-3.1-pro', 'local-small']) {
        const first = await prepare(id);
        const follow = await prepare(id, undefined, {
            priorSnapshot: { messages: [
                { role: 'user', content: question }, { role: 'assistant', content: 'I have added a page for orders.' },
            ] },
            effectiveMessage: next,
        });
        assert.ok(first.ok && follow.ok, id);
        assert.equal(first.info.offered, first.info.available);
        assert.equal(first.messages[0].role, 'system');
        assert.deepEqual(first.messages[0], follow.messages[0]);
        assert.deepEqual(first.tools, follow.tools);
        assert.ok(!JSON.stringify(first.messages[0]).includes(question));
        assert.ok(JSON.stringify(follow.messages.at(-1)).includes(next));
    }
});

test('a reported 8k window fits the assembled draft and every team role with room to answer', async t => {
    t.mock.method(require('../../../core/providers/localModels'), 'localContextWindowFor', () => 8192);
    for (const role of [undefined, ...roles]) {
        const { ok, messages, info, tools } = await prepare('local-small', role);
        assert.equal(info.window, 8192);
        assert.ok(ok && info.estimatedInput <= info.inputLimit, role);
        assert.ok(info.maxOutput >= 1600 && info.estimatedInput + info.maxOutput < info.window, role);
        assert.ok(JSON.stringify(messages.at(-1)).includes(question));
        assert.ok(tools.map(nameOfTool).includes('app_inspect_catalog'));
        if (!role) assert.ok(info.offered < info.available);
    }
});

test('specialists keep their entire authorised menu without paying for the general builder prompt', async () => {
    const model = 'claude-sonnet-5-5';
    const first = await prepare(model);
    for (const role of roles) {
        const { ok, info } = await prepare(model, role);
        assert.equal(ok, true);
        assert.equal(info.offered, info.available);
        const targeted = ['tests', 'data', 'code'].includes(role);
        assert.ok(info.estimatedInput < first.info.estimatedInput * (targeted ? 0.4 : 0.9), role);
    }
});
