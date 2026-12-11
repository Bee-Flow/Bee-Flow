/**
 * App Studio — an AI step on the Investigate tier (modelTier `swarm`).
 *
 * The step does not call a model itself: it hands the investigation host (investigatePort.mts) its prompt,
 * a way to read its material (documents, knowledge, its own tools) and its own answer path, so the writer's
 * answer comes back in the step's usual result shape, with the sources beside the text. ai_extract is
 * handed over without material (the host refuses it), and without a host the step fails plainly.
 * The model runtime and the web-search gate are doubles; the step code is real.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/actionExecutor/aiSteps.investigate.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { preloadStubs } = require('../../testUtils/stubRequire');

const runs = { owner: [], text: [] };
const realWebSearch = require('../aiWebSearch.mts');
preloadStubs(require, {
    '../aiRuntime': {
        resolveOwnerModel: async (_app, tier) => { runs.owner.push(tier); return { modelId: 'm-plain', options: {}, tierName: tier }; },
        extractDocuments: async () => [],
        groundWithKB: async () => ({ context: '', chunks: [{ title: 'Handbook', score: 0.8, kb_id: 'kb-1', content: 'body' }] }),
        runTextWithTools: async (_app, aiModel, args) => { runs.text.push({ model: aiModel.modelId, ...args }); return { text: 'the written answer' }; },
        runStructuredWithTools: async () => ({ structured: {} }),
        normalizeSchemaFields: (s) => s,
        fieldsToObjectSchema: () => ({ type: 'object', properties: {} }),
    },
    // The real gate chain of web search, with the workspace and provider answers given here.
    '../aiWebSearch.mts': {
        ...realWebSearch,
        withWebSearchTools: (base, a, step, c) => realWebSearch.withWebSearchTools(base, a, step, c, {
            isPermitted: async () => true,
            providerAvailable: async () => true,
            toolDefs: () => ['agent_search', 'read_url'].map((name) => ({ type: 'function', function: { name } })),
            run: async () => 'found',
        }),
    },
});

const investigatePort = require('./investigatePort.mts');
const { aiGenerateStep, aiExtractStep } = require('./aiSteps');

const OWNER = 'owner-1';
const APP = { id: 'app-1', userId: OWNER, organizationId: 'org-1', name: 'Ops' };
const DATA_MODEL = { modelVersion: 1, tables: [], roles: [], roleMapping: { default: 'app', byGroup: {} } };
const SWARM = { modelId: 'm-swarm', tierName: 'swarm', supportsVision: false, supportsNativeDocuments: false, options: {} };
const SOURCES = [{ n: 1, site: 'a.nl', title: 'A', url: 'https://a.nl' }];
const context = (extra = {}) => ({ viewerId: OWNER, role: 'owner', orgId: 'org-1', formValues: {}, vars: {}, viewer: { id: OWNER }, ...extra });

test.beforeEach(() => { runs.owner.length = 0; runs.text.length = 0; });
test.afterEach(() => investigatePort.setAppInvestigator(null));

test('ai_generate on Investigate: no plain call; the host gets the step\'s tools and material, the writer answers in the step\'s shape with sources', async () => {
    const seen = {};
    investigatePort.setAppInvestigator(async ({ app, ctx, io }) => {
        Object.assign(seen, { app: app.id, viewer: ctx.viewerId, prompt: io.prompt });
        const input = await io.prepare(SWARM);
        Object.assign(seen, { tools: input.tools.map((x) => x.def.function.name), toolLines: input.toolLines });
        const writer = { ...SWARM, modelId: 'm-thinking', tierName: 'thinking' };
        return io.answer(input, writer, { systemAppend: 'INVESTIGATION RESULTS\nnotes', tools: [], resultExtra: { sources: SOURCES }, notes: [] });
    });
    const step = { kind: 'ai_generate', prompt: 'What changed for {{form.topic}}?', output: 'text', webSearch: true, modelTier: 'swarm', resultVar: 'out' };
    const r = await aiGenerateStep(APP, DATA_MODEL, step, context({ aiWebSearch: true, formValues: { topic: 'VAT' } }));
    assert.strictEqual(r.ok, true, r.error);
    assert.deepStrictEqual(runs.owner, [], 'the plain path never resolved a model');
    assert.deepStrictEqual([seen.app, seen.viewer, seen.prompt], ['app-1', OWNER, 'What changed for VAT?']);
    assert.deepStrictEqual(seen.tools, ['agent_search', 'read_url']);
    assert.match(seen.toolLines, /agent_search/);
    const [writerCall] = runs.text;
    assert.strictEqual(writerCall.model, 'm-thinking');
    assert.deepStrictEqual(writerCall.tools, []);
    assert.match(writerCall.system, /^You are an assistant embedded in a no-code app[\s\S]*\n\nINVESTIGATION RESULTS\nnotes$/);
    assert.strictEqual(r.result.text, 'the written answer');
    assert.deepStrictEqual(r.result.citations, [{ title: 'Handbook', score: 0.8, knowledgeBaseId: 'kb-1' }]);
    assert.deepStrictEqual(r.result.sources, SOURCES);
});

test('ai_generate on Investigate from a formula goes to the host too; a plain tier never does', async () => {
    let asked = 0;
    investigatePort.setAppInvestigator(async () => { asked++; return { ok: true, result: { text: 'x' } }; });
    await aiGenerateStep(APP, DATA_MODEL, { kind: 'ai_generate', prompt: 'p', output: 'text', modelTier: { kind: 'formula', expr: '"swarm"' } }, context());
    await aiGenerateStep(APP, DATA_MODEL, { kind: 'ai_generate', prompt: 'p', output: 'text', modelTier: 'fast' }, context());
    assert.strictEqual(asked, 1);
    assert.deepStrictEqual(runs.owner, ['fast']);
});

test('ai_extract on Investigate is handed to the host without material (it refuses); no server host: a plain failure', async () => {
    let io;
    investigatePort.setAppInvestigator(async (request) => { io = request.io; return { ok: false, error: 'refused', code: 'research_extract' }; });
    const step = { kind: 'ai_extract', modelTier: 'swarm', schema: [{ name: 'orderNo', type: 'string' }], source: { kind: 'static', value: [] } };
    const r = await aiExtractStep(APP, DATA_MODEL, step, context());
    assert.deepStrictEqual([r.ok, r.code, io], [false, 'research_extract', null]);
    investigatePort.setAppInvestigator(null);
    const none = await aiGenerateStep(APP, DATA_MODEL, { kind: 'ai_generate', prompt: 'p', output: 'text', modelTier: 'swarm' }, context());
    assert.deepStrictEqual([none.ok, none.code], [false, 'research_unavailable']);
});
