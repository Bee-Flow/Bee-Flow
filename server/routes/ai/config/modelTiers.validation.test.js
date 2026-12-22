/**
 * What the model-tier config routes accept (routes/ai/config/modelTiers.js).
 *
 * Six of these routes set one model id and each carried its own copy of
 * `typeof raw === 'string' && raw.trim() ? raw.trim() : null`. That copy made
 * every malformed body look like "clear this setting": POST `{ modelid: 'x' }`
 * with the key misspelled UNSET the auto-classifier and answered 200, and the
 * admin screen — which saves on a toggle, with no confirmation to read —
 * showed the model still selected. The schema is one place now, and what this
 * pins is what a caller can act on:
 *
 *   - the 400 names the field, so a misspelled key is visible;
 *   - the config store is never written on a refusal;
 *   - clearing a setting still works, because that is what the UI does.
 *
 * Run: cd server && node --test --test-force-exit routes/ai/config/modelTiers.validation.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// ── Fixtures ────────────────────────────────────────────────────────
const writes = [];       // every configStore.setConfig call
const fx = { knownModels: ['m-known'], stored: {}, tierMap: {}, groups: [] };

const MOCKS = {
    '../../../stores/configStore': {
        getConfig: async (key) => fx.stored[key] ?? null,
        setConfig: async (key, value) => { writes.push([key, value]); },
    },
    './shared': { isAdminUser: async () => true },
    '../../../auth/permissions': {
        requireAuth: (req, res, next) => (req.session?.user?.id ? next() : res.status(401).json({ error: 'Not authenticated' })),
    },
    '../../../core/aiAgent': {
        getModelsForProvider: async (providerId) => providerId === 'fixture'
            ? [{ id: 'm-known', serviceTiers: ['default', 'fast'] }] : [],
        getProviderForModel: async (id) => {
            if (!fx.knownModels.includes(id)) throw new Error('unknown model');
            return { providerId: 'fixture', providerType: 'claude', url: '' };
        },
    },
    '../../../core/llm/promptClassifier': { clearClassifierCache: () => {} },
    // The tier map as modelResolver hands it; `fx.tierMap` lets a test put a row in it.
    '../../../core/llm/modelResolver': {
        getEUAwareTiers: async () => fx.tierMap,
        isEUModeActive: async () => ({ isEU: false }),
    },
    '../../../core/entitlements/betaFeatures': { userHasBetaFeature: async () => true },
};

const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:model-tiers-validation:${request}`;
    MOCK_IDS[request] = mockId;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (parent && /config[\\/]modelTiers\.js$/.test(parent.filename)
        && Object.prototype.hasOwnProperty.call(MOCK_IDS, request)) {
        return MOCK_IDS[request];
    }
    return originalResolve.call(this, request, parent, ...rest);
};

const router = require('./modelTiers');
test.after(() => { Module._resolveFilename = originalResolve; });

// The person's groups, read by the real rule (core/entitlements/userTiers).
const userStore = require('../../../stores/userStore');
const { makeSwaps } = require('../../../testUtils/swaps');
const groupSwaps = makeSwaps();
groupSwaps.swap(userStore, 'getUser', async (id) => ({ id, groups: fx.groups.map((g) => g.id) }));
groupSwaps.swap(userStore, 'getAllGroups', async () => fx.groups);
test.after(groupSwaps.restore);

// A schema refusal travels as an error to the terminal handler, so the harness
// has to be an app with one.
function dispatch({ method, url, body = {}, query = {}, session = { user: { id: 'alice' } } }) {
    return new Promise((resolve, reject) => {
        const req = { method, url, body, headers: {}, session, query, get() { return undefined; } };
        const res = {
            statusCode: 200,
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; resolve(this); return this; },
            send(b) { this.body = b; resolve(this); return this; },
            end() { resolve(this); return this; },
        };
        router(req, res, (err) => {
            if (!err) return reject(new Error(`fell through: ${method} ${url}`));
            const status = Number(err.status || err.statusCode) || 500;
            if (status >= 500) return reject(err);
            return res.status(status).json({ error: err.message, code: err.code, details: err.details });
        });
    });
}

test.beforeEach(() => { writes.length = 0; fx.stored = {}; fx.tierMap = {}; fx.groups = []; });

const SINGLE_MODEL_ROUTES = [
    ['/config/auto-classifier', 'auto_classifier_model'],
    ['/config/title-model', 'title_generation_model'],
    ['/config/memory-extraction-model', 'memory_extraction_model'],
    ['/config/data-extraction-model', 'data_extraction_model'],
    ['/config/ai-step-model', 'ai_step_model'],
    ['/config/builder-narration-model', 'builder_narration_model'],
];

// ═══ The six single-model routes share one schema ═══════════════════

for (const [url, configKey] of SINGLE_MODEL_ROUTES) {
    test(`${url}: a model id that is not text is refused by name`, async () => {
        const res = await dispatch({ method: 'POST', url, body: { modelId: 42 } });
        assert.strictEqual(res.statusCode, 400);
        assert.strictEqual(res.body.code, 'invalid_request');
        assert.ok(res.body.details.some((d) => d.path === 'body.modelId'),
            `the 400 must name body.modelId; it said ${JSON.stringify(res.body.details)}`);
        assert.deepStrictEqual(writes, [], 'a refused request must not write the config');
    });

    test(`${url}: a misspelled key is refused, not read as "clear this setting"`, async () => {
        const res = await dispatch({ method: 'POST', url, body: { modelid: 'm-known' } });
        assert.strictEqual(res.statusCode, 400);
        assert.deepStrictEqual(writes, [], `${configKey} must keep its value`);
    });

    test(`${url}: clearing the setting still works — that is what the picker sends`, async () => {
        const res = await dispatch({ method: 'POST', url, body: { modelId: null } });
        assert.strictEqual(res.statusCode, 200);
        assert.deepStrictEqual(writes, [[configKey, null]]);
    });

    test(`${url}: a surrounding space is not part of a model id`, async () => {
        const res = await dispatch({ method: 'POST', url, body: { modelId: '  m-known  ' } });
        assert.strictEqual(res.statusCode, 200);
        assert.deepStrictEqual(writes, [[configKey, 'm-known']]);
    });
}

test('an unconfigured model is still refused by the provider lookup, not the schema', async () => {
    // The schema says what a model id LOOKS like; only the provider registry
    // knows whether one exists. Both refusals have to survive.
    const res = await dispatch({ method: 'POST', url: '/config/auto-classifier', body: { modelId: 'm-nope' } });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /not found in any configured provider/);
    assert.deepStrictEqual(writes, []);
});

// ═══ Hidden models ══════════════════════════════════════════════════

test('hidden models must be a list, and the refusal says so by name', async () => {
    const res = await dispatch({ method: 'POST', url: '/config/hidden-models', body: { modelIds: 'm-known' } });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, 'modelIds must be an array');
    assert.ok(res.body.details.some((d) => d.path === 'body.modelIds'));
    assert.deepStrictEqual(writes, []);
});

test('an entry that is not text names its index, so the caller can find it', async () => {
    const res = await dispatch({ method: 'POST', url: '/config/hidden-models', body: { modelIds: ['a', 7] } });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.details.some((d) => d.path === 'body.modelIds.1'));
    assert.deepStrictEqual(writes, []);
});

test('a blocklist is a set: blanks and repeats collapse', async () => {
    const res = await dispatch({ method: 'POST', url: '/config/hidden-models', body: { modelIds: [' a ', 'a', '', 'b'] } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(writes, [['hidden_model_ids', ['a', 'b']]]);
});

// ═══ Claude settings ════════════════════════════════════════════════

test('a Claude toggle that is not a boolean is refused rather than read as "on"', async () => {
    // `autoRetryOnEmpty !== false` made every malformed value mean true, so a
    // caller who sent the string 'false' turned the retry ON.
    const res = await dispatch({ method: 'POST', url: '/config/claude-settings', body: { autoRetryOnEmpty: 'false' } });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.details.some((d) => d.path === 'body.autoRetryOnEmpty'));
    assert.deepStrictEqual(writes, []);
});

test('an omitted Claude toggle keeps its documented default of true', async () => {
    const res = await dispatch({ method: 'POST', url: '/config/claude-settings', body: {} });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(writes, [['claude_settings', { autoRetryOnEmpty: true }]]);
});

// ═══ Tier sets ══════════════════════════════════════════════════════

for (const url of ['/config/chat-models', '/config/chat-models-eu']) {
    test(`${url}: a misspelled tier name is refused by name, not saved as an empty tier`, async () => {
        const res = await dispatch({ method: 'POST', url, body: { fats: { modelId: 'm-known' } } });
        assert.strictEqual(res.statusCode, 400);
        assert.match(res.body.error, /does not take "fats"/);
        assert.deepStrictEqual(writes, []);
    });

    test(`${url}: the stored set the screen sends back, legacy alias included, still saves`, async () => {
        const res = await dispatch({ method: 'POST', url, body: { fast: { modelId: 'm-known', label: 'Fast', maxTokens: 800 }, smart: { modelId: 'x' } } });
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        assert.strictEqual(writes.length, 1);
        assert.deepStrictEqual(writes[0][1].fast, { modelId: 'm-known', label: 'Fast', maxTokens: 800 });
        assert.ok(!('smart' in writes[0][1]));
    });

    // `standard` was the Flow tier. Its stored row stays in the config but is
    // not offered on the screen; a save that still names it is accepted.
    const key = url.endsWith('-eu') ? 'chat_model_tiers_eu' : 'chat_model_tiers';

    test(`${url}: the retired standard tier is not offered, though its row is stored`, async () => {
        fx.stored[key] = { fast: { modelId: 'm-known', label: 'Fast' }, standard: { modelId: 'm-flow', label: 'Flow (Direct)' } };
        const res = await dispatch({ method: 'GET', url });
        assert.strictEqual(res.statusCode, 200);
        assert.ok(!('standard' in res.body), JSON.stringify(Object.keys(res.body)));
        assert.deepStrictEqual(res.body.fast, { modelId: 'm-known', label: 'Fast' });
        const empty = await (fx.stored = {}, dispatch({ method: 'GET', url }));
        assert.ok(!('standard' in empty.body), 'nor on a fresh install');
    });

    test(`${url}: a save naming the retired standard tier is accepted and does not overwrite or drop its stored row`, async () => {
        fx.stored[key] = { standard: { modelId: 'm-flow', label: 'Flow (Direct)' } };
        let res = await dispatch({ method: 'POST', url, body: { fast: { modelId: 'm-known' }, standard: { modelId: 'm-other' } } });
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        assert.deepStrictEqual(writes[0][1].standard, { modelId: 'm-flow', label: 'Flow (Direct)' }, 'the stored row is kept as it was');
        fx.stored = {};
        writes.length = 0;
        res = await dispatch({ method: 'POST', url, body: { fast: { modelId: 'm-known' }, standard: { modelId: 'm-other' } } });
        assert.strictEqual(res.statusCode, 200);
        assert.ok(!('standard' in writes[0][1]), 'a new standard row is never saved');
    });
}

test('custom tiers: a list is required, and an unknown key is refused by name', async () => {
    let res = await dispatch({ method: 'POST', url: '/config/custom-chat-models', body: { tiers: 'x' } });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.body.details.some((d) => d.path === 'body.tiers'));
    res = await dispatch({ method: 'POST', url: '/config/custom-chat-models', body: { tiers: [], orgId: 'o1' } });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /does not take "orgId"/);
    assert.deepStrictEqual(writes, []);
    res = await dispatch({ method: 'POST', url: '/config/custom-chat-models', body: { tiers: [{ id: 'custom:a', label: 'A', modelId: 'm-known' }] } });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(writes[0][0], 'custom_chat_model_tiers');
});

test('custom tiers: no cap gets the editor default, 0 stays the model maximum', async () => {
    const res = await dispatch({ method: 'POST', url: '/config/custom-chat-models', body: { tiers: [
        { id: 'custom:a', label: 'A', modelId: 'm-known' },
        { id: 'custom:b', label: 'B', modelId: 'm-known', maxTokens: 0 },
    ] } });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    const saved = writes.at(-1)[1];
    assert.strictEqual(saved.find((/** @type {{ id: string }} */ t) => t.id === 'custom:a').maxTokens, 32768);
    assert.strictEqual(saved.find((/** @type {{ id: string }} */ t) => t.id === 'custom:b').maxTokens, 0);
});

test('org custom tiers: an unknown key is refused before the organisation is resolved', async () => {
    const res = await dispatch({ method: 'POST', url: '/config/org-custom-chat-models', body: { tiers: [], org: 'o1' } });
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.body.error, /does not take "org"/);
    assert.deepStrictEqual(writes, []);
});

// ═══ The tiers a person is offered ══════════════════════════════════

test('tiers-for-user: the retired standard tier is never offered, even with every beta', async () => {
    fx.tierMap = { fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-thinking' }, standard: { modelId: 'm-flow' } };
    const res = await dispatch({ method: 'GET', url: '/config/tiers-for-user', query: { taskType: 'direct_chat' } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(Object.keys(res.body).sort(), ['auto', 'fast', 'thinking']);
});

test('tiers-for-user: a group that still lists standard is offered thinking', async () => {
    fx.tierMap = { fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-thinking' }, pro: { modelId: 'm-pro' } };
    fx.groups = [{ id: 'g1', allowedTiers: ['fast', 'standard'] }];
    const res = await dispatch({ method: 'GET', url: '/config/tiers-for-user' });
    assert.deepStrictEqual(Object.keys(res.body).sort(), ['fast', 'thinking']);
});

test('speed is opt-in and limited to the selected provider catalogue', async () => {
    for (const url of ['/config/chat-models', '/config/chat-models-eu']) {
        for (const serviceTier of ['ultrafast', 'other', 3]) {
            const body = { fast: { modelId: 'm-known', serviceTier } };
            assert.strictEqual((await dispatch({ method: 'POST', url, body })).statusCode, 400);
        }
    }
    assert.deepStrictEqual(writes, []);
    const fast = { modelId: 'm-known', serviceTier: 'fast', reasoningEffort: 'high' };
    const url = '/config/chat-models';
    assert.strictEqual((await dispatch({ method: 'POST', url, body: { fast } })).statusCode, 200);
    fx.stored.chat_model_tiers = writes[0][1];
    assert.deepStrictEqual((await dispatch({ method: 'GET', url })).body.fast, fast);
});

test('custom speed overrides are validated independently and kept across saves', async () => {
    const url = '/config/custom-chat-models';
    const tier = { id: 'custom:one', modelId: 'm-known', serviceTier: 'fast', euModelId: 'm-known', euServiceTier: 'default' };
    const save = row => dispatch({ method: 'POST', url, body: { tiers: [row] } });
    for (const patch of [{ euServiceTier: 'ultrafast' }, { modelId: 'missing' }, { serviceTier: 3 }]) {
        assert.strictEqual((await save({ ...tier, ...patch })).statusCode, 400);
    }
    assert.deepStrictEqual(writes, []);
    assert.strictEqual((await save(tier)).statusCode, 200);
    assert.strictEqual(writes[0][1][0].serviceTier, 'fast');
    assert.strictEqual(writes[0][1][0].euServiceTier, 'default');
});
