/**
 * Provider configuration over an in-memory config store: the two config
 * shapes getAIConfig answers from, where saveAIConfig routes each key, the
 * provider rows the ensure* family derives from secrets, and the provider
 * CRUD. ensureLocalProviders is covered by core/aiAgent.localProviders.test.js.
 *
 * Run: node --test --test-force-exit core/llm/providerConfig.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { installResolveStub } = require('../../testUtils/stubRequire');

const store = { config: new Map(), secrets: new Map(), writes: [], failing: false, failingWrites: false };
const configStoreStub = {
    getConfig: async (key) => {
        if (store.failing) throw new Error('database is down');
        return store.config.has(key) ? store.config.get(key) : null;
    },
    setConfig: async (key, value) => {
        if (store.failing || store.failingWrites) throw new Error('database is down');
        store.writes.push(key);
        // Deep copy, like a round trip through Postgres: a later mutation of
        // the object the caller still holds must not leak into the store.
        store.config.set(key, JSON.parse(JSON.stringify(value)));
    },
    getSecret: async (key) => store.secrets.has(key) ? store.secrets.get(key) : null,
    setSecret: async (key, value) => { store.secrets.set(key, value); },
};

const restore = installResolveStub({ '../../stores/configStore': configStoreStub });
test.after(() => restore());

const {
    PROVIDER_PRESETS,
    DEFAULT_CONFIG,
    getAIConfig,
    saveAIConfig,
    ensureScalewayProvider,
    ensureIonosProvider,
    ensureEuGptProvider,
    getProviders,
    addProvider,
    updateProvider,
    deleteProvider,
    setDefaultProvider,
} = require('./providerConfig');

test.beforeEach(() => {
    store.config.clear();
    store.secrets.clear();
    store.writes = [];
    store.failing = false;
    store.failingWrites = false;
    delete process.env.SCALEWAY_API_KEY;
    delete process.env.SCALEWAY_URL;
    delete process.env.EUGPT_API_KEY;
    delete process.env.IONOS_API_KEY;
});

const ai = () => store.config.get('ai');

// ─── getAIConfig ─────────────────────────────────────────────────────────────

test('getAIConfig answers from the default provider when there is one', async () => {
    store.config.set('ai', {
        providers: [
            { id: 'p1', name: 'One', type: 'openai', url: 'https://one.example/v1', model: 'm1', apiKey: 'k1' },
            { id: 'p2', name: 'Two', type: 'mistral', url: 'https://two.example/v1', model: 'm2', apiKey: 'k2' },
        ],
        defaultProviderId: 'p2',
        embeddingModel: 'mistral-embed',
    });
    const cfg = await getAIConfig();
    assert.strictEqual(cfg.url, 'https://two.example/v1');
    assert.strictEqual(cfg.model, 'm2');
    assert.strictEqual(cfg.apiKey, 'k2');
    assert.strictEqual(cfg.embeddingModel, 'mistral-embed');
    assert.strictEqual(cfg.piiDetectionAction, 'block');
    assert.deepStrictEqual(cfg.piiDetectionScope, { userInput: true, agentOutput: false });
});

test('getAIConfig pairs the default provider\'s url with ITS key, not with the saved Mistral secret', async () => {
    store.config.set('ai', {
        providers: [
            { id: 'p1', name: 'One', type: 'openai', url: 'https://one.example/v1', model: 'm1', apiKey: 'k1' },
            { id: 'p2', name: 'Two', type: 'mistral', url: 'https://api.mistral.ai/v1', model: 'm2', apiKey: 'k2' },
            { id: 'p3', name: 'Local', type: 'ollama', url: 'http://ollama:11434', model: 'm3', apiKey: '' },
        ],
        defaultProviderId: 'p1',
    });
    store.secrets.set('mistral_api_key', 'mistral-secret');

    const openai = await getAIConfig();
    assert.strictEqual(openai.url, 'https://one.example/v1');
    assert.strictEqual(openai.apiKey, 'k1', 'the Mistral secret is not sent to another vendor');
    assert.strictEqual(openai.mistralApiKey, 'mistral-secret', 'still available on its own field');

    store.config.set('ai', { ...ai(), defaultProviderId: 'p3' });
    assert.strictEqual((await getAIConfig()).apiKey, '', 'a keyless local default gets no key at all');

    store.config.set('ai', { ...ai(), defaultProviderId: 'p2' });
    assert.strictEqual((await getAIConfig()).apiKey, 'mistral-secret', 'for a Mistral default the saved secret still wins');
});

test('getAIConfig falls back to the legacy single-provider fields, and the saved Mistral key wins over both', async () => {
    store.config.set('ai', { url: 'https://legacy.example', model: 'legacy-model', apiKey: 'in-config' });
    store.secrets.set('mistral_api_key', 'from-secret');
    const cfg = await getAIConfig();
    assert.strictEqual(cfg.url, 'https://legacy.example');
    assert.strictEqual(cfg.model, 'legacy-model');
    assert.strictEqual(cfg.apiKey, 'from-secret');
});

test('getAIConfig returns the built-in defaults when nothing is configured or the store is down', async () => {
    const empty = await getAIConfig();
    assert.strictEqual(empty.url, DEFAULT_CONFIG.url);
    assert.strictEqual(empty.model, DEFAULT_CONFIG.model);

    store.failing = true;
    assert.strictEqual(await getAIConfig(), DEFAULT_CONFIG);
});

// ─── saveAIConfig ────────────────────────────────────────────────────────────

test('saveAIConfig files each vendor key as a secret and derives that vendor\'s provider row', async () => {
    const ok = await saveAIConfig({
        url: 'https://api.mistral.ai/v1', model: 'ministral-8b-latest',
        openaiApiKey: 'sk-openai', claudeApiKey: 'sk-claude', googleApiKey: 'g-key',
        azureEndpoint: 'https://acme.openai.azure.com', azureApiKey: 'az-key', azureApiVersion: '2025-04-01-preview', // old clients still send it
        piiDetectionEnabled: true,
    });
    assert.strictEqual(ok, true);
    assert.strictEqual(store.secrets.get('openai_api_key'), 'sk-openai');
    assert.strictEqual(store.secrets.get('claude_api_key'), 'sk-claude');
    assert.strictEqual(store.secrets.get('google_api_key'), 'g-key');
    assert.strictEqual(store.secrets.get('azure_api_key'), 'az-key');
    assert.strictEqual(store.config.get('azure_endpoint'), 'https://acme.openai.azure.com');
    assert.strictEqual(ai().piiDetectionEnabled, true);

    const byId = Object.fromEntries(ai().providers.map(p => [p.id, p]));
    assert.strictEqual(byId['openai-default'].apiKey, 'sk-openai');
    assert.strictEqual(byId['claude-default'].url, 'https://api.anthropic.com/v1');
    assert.strictEqual(byId['google-default'].type, 'google');
    assert.strictEqual(byId['azure-default'].url, 'https://acme.openai.azure.com');
    assert.strictEqual(byId['azure-default'].apiVersion, undefined, 'Azure runs on v1 GA: no api-version is stored');
    assert.strictEqual(store.config.get('azure_api_version'), undefined);
    assert.ok(!byId['mistral-default'], 'no Mistral key was saved, so no Mistral row');
});

test('saveAIConfig keeps the PII settings it was not handed', async () => {
    store.config.set('ai', { piiDetectionEnabled: true, piiDetectionAction: 'redact', piiDetectionCategories: ['email'] });
    await saveAIConfig({ url: 'https://x.example/v1', model: 'm' });
    assert.strictEqual(ai().piiDetectionEnabled, true);
    assert.strictEqual(ai().piiDetectionAction, 'redact');
    assert.deepStrictEqual(ai().piiDetectionCategories, ['email']);
});

test('saveAIConfig keeps the model, the embedding choice and the Lakera key when a save leaves them out (#660)', async () => {
    const stored = { url: 'https://llm.example/v1', model: 'm1', lakeraApiKey: 'lk', regexGuardrails: { rules: [] }, embeddingModel: 'e1', embeddingProviderId: 'p-e' };
    store.config.set('ai', { ...stored });
    // boot-init with AZURE_* env vars saves only these two.
    await saveAIConfig({ azureEndpoint: 'https://az.example', azureApiKey: 'ak' });
    for (const [key, value] of Object.entries(stored)) assert.deepStrictEqual(ai()[key], value, key);
});

test('saveAIConfig still clears an embedding choice or Lakera key it is handed empty', async () => {
    store.config.set('ai', { embeddingModel: 'e1', embeddingProviderId: 'p-e', lakeraApiKey: 'lk' });
    await saveAIConfig({ embeddingModel: null, embeddingProviderId: '', lakeraApiKey: '' });
    assert.strictEqual(ai().embeddingModel, null);
    assert.strictEqual(ai().embeddingProviderId, null);
    assert.strictEqual(ai().lakeraApiKey, '');
});

test('saveAIConfig re-saves an existing vendor row\'s key rather than adding a second row', async () => {
    store.config.set('ai', {
        providers: [{ id: 'openai-default', name: 'OpenAI', type: 'openai', url: 'https://api.openai.com/v1', model: 'gpt-4o', apiKey: 'old' }],
        defaultProviderId: 'openai-default',
    });
    await saveAIConfig({ openaiApiKey: 'new' });
    const rows = ai().providers.filter(p => p.type === 'openai');
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].apiKey, 'new');
    assert.strictEqual(rows[0].model, 'gpt-4o', 'the chosen model survives a key change');
});

test('saveAIConfig reports a store failure instead of throwing', async () => {
    store.failing = true;
    assert.strictEqual(await saveAIConfig({ url: 'https://x.example/v1' }), false);
});

// ─── ensureScalewayProvider ──────────────────────────────────────────────────

test('ensureScalewayProvider derives the row from the shared Scaleway secret and writes only on change', async () => {
    store.secrets.set('scaleway_api_key', 'scw-key');
    store.config.set('scaleway_url', 'https://api.scaleway.ai/proj-1/');

    await ensureScalewayProvider();
    const row = ai().providers.find(p => p.id === 'scaleway-default');
    assert.strictEqual(row.type, 'scaleway');
    assert.strictEqual(row.url, 'https://api.scaleway.ai/proj-1/v1', 'one /v1, no doubled slash');
    assert.strictEqual(row.apiKey, 'scw-key');

    const writesBefore = store.writes.length;
    await ensureScalewayProvider();
    assert.strictEqual(store.writes.length, writesBefore, 'unchanged config is not rewritten on every read');

    store.secrets.set('scaleway_api_key', 'scw-rotated');
    await ensureScalewayProvider();
    assert.strictEqual(ai().providers.find(p => p.id === 'scaleway-default').apiKey, 'scw-rotated');
});

test('ensureScalewayProvider does nothing without a key', async () => {
    await ensureScalewayProvider();
    assert.strictEqual(ai(), undefined);
});

// ─── ensureIonosProvider ─────────────────────────────────────────────────────

test('ensureIonosProvider seeds the IONOS host and writes only on change', async () => {
    store.secrets.set('ionos_api_key', 'ion-key');

    await ensureIonosProvider();
    const row = ai().providers.find(p => p.id === 'ionos-default');
    assert.strictEqual(row.type, 'ionos');
    assert.strictEqual(row.url, 'https://openai.inference.de-txl.ionos.com/v1');
    assert.strictEqual(row.apiKey, 'ion-key');
    assert.strictEqual(PROVIDER_PRESETS.ionos.url, row.url);

    const writesBefore = store.writes.length;
    await ensureIonosProvider();
    assert.strictEqual(store.writes.length, writesBefore, 'unchanged config is not rewritten on every read');

    store.secrets.set('ionos_api_key', 'ion-rotated');
    await ensureIonosProvider();
    assert.strictEqual(ai().providers.find(p => p.id === 'ionos-default').apiKey, 'ion-rotated');
});

test('ensureIonosProvider does nothing without a key, and reads IONOS_API_KEY', async () => {
    await ensureIonosProvider();
    assert.strictEqual(ai(), undefined);
    process.env.IONOS_API_KEY = 'env-key';
    await ensureIonosProvider();
    assert.strictEqual(ai().providers.find(p => p.id === 'ionos-default').apiKey, 'env-key');
});

// ─── ensureEuGptProvider ─────────────────────────────────────────────────────

test('ensureEuGptProvider seeds the API host, not the chat web app', async () => {
    store.secrets.set('eugpt_api_key', 'eugpt_k');
    await ensureEuGptProvider();
    const row = ai().providers.find(p => p.id === 'eugpt-default');
    assert.strictEqual(row.url, 'https://api.eugpt.ai/v1');
    assert.strictEqual(row.apiKey, 'eugpt_k');
});

test('ensureEuGptProvider moves a row saved with the old chat.eugpt.ai URL, and only that one', async () => {
    store.secrets.set('eugpt_api_key', 'eugpt_k');
    store.config.set('ai', { providers: [{ id: 'eugpt-default', type: 'eugpt', url: 'https://chat.eugpt.ai/v1/', apiKey: 'eugpt_k' }] });
    await ensureEuGptProvider();
    assert.strictEqual(ai().providers[0].url, 'https://api.eugpt.ai/v1');

    const writesBefore = store.writes.length;
    await ensureEuGptProvider();
    assert.strictEqual(store.writes.length, writesBefore, 'a moved row is not rewritten on every read');

    // A URL the admin chose is theirs.
    store.config.set('ai', { providers: [{ id: 'eugpt-default', type: 'eugpt', url: 'https://proxy.example/v1', apiKey: 'eugpt_k' }] });
    await ensureEuGptProvider();
    assert.strictEqual(ai().providers[0].url, 'https://proxy.example/v1');
});

// ─── getProviders / CRUD ─────────────────────────────────────────────────────

test('getProviders returns the rows, the default and the presets (self-hosted runtimes included)', async () => {
    store.config.set('ai', { providers: [{ id: 'p1', name: 'One', type: 'openai', url: 'u', apiKey: 'k' }], defaultProviderId: 'p1' });
    const out = await getProviders();
    assert.strictEqual(out.providers.length, 1);
    assert.strictEqual(out.defaultProviderId, 'p1');
    assert.strictEqual(out.presets, PROVIDER_PRESETS);
    assert.strictEqual(PROVIDER_PRESETS.ollama.local, true);
    assert.strictEqual(PROVIDER_PRESETS.claude.needsApiKey, true);
});

test('addProvider: the first row becomes the default, vendor-specific fields are kept, an id is minted', async () => {
    const created = await addProvider({ name: 'Vertex', type: 'google-vertex', url: 'vertex-ai', project: 'proj', location: 'europe-west4', serviceAccountKey: '{}' });
    assert.ok(/^provider-\d+$/.test(created.id));
    assert.strictEqual(created.project, 'proj');
    assert.strictEqual(created.location, 'europe-west4');
    assert.strictEqual(ai().defaultProviderId, created.id);

    const second = await addProvider({ id: 'azure-1', name: 'Azure', type: 'azure', url: 'https://acme.openai.azure.com' });
    assert.strictEqual(second.id, 'azure-1');
    assert.strictEqual(ai().defaultProviderId, created.id, 'a second row does not steal the default');
});

test('updateProvider keeps the stored key when the update carries an empty one', async () => {
    store.config.set('ai', { providers: [{ id: 'p1', name: 'One', type: 'openai', url: 'u', model: 'm', apiKey: 'secret' }] });
    assert.strictEqual(await updateProvider('p1', { name: 'Renamed', apiKey: '' }), true);
    const row = ai().providers[0];
    assert.strictEqual(row.name, 'Renamed');
    assert.strictEqual(row.apiKey, 'secret');
    assert.strictEqual(row.model, 'm');
    assert.strictEqual(await updateProvider('nope', { name: 'x' }), false);
});

test('deleteProvider promotes the next row when the default is removed', async () => {
    store.config.set('ai', {
        providers: [{ id: 'p1', name: 'One', type: 'openai', url: 'u', apiKey: 'k' }, { id: 'p2', name: 'Two', type: 'mistral', url: 'u', apiKey: 'k' }],
        defaultProviderId: 'p1',
    });
    assert.strictEqual(await deleteProvider('p1'), true);
    assert.deepStrictEqual(ai().providers.map(p => p.id), ['p2']);
    assert.strictEqual(ai().defaultProviderId, 'p2');

    assert.strictEqual(await deleteProvider('p2'), true);
    assert.strictEqual(ai().defaultProviderId, null);
});

test('deleteProvider answers false for an unknown id, and writes nothing', async () => {
    store.config.set('ai', { providers: [{ id: 'p1', name: 'One', type: 'openai', url: 'u', apiKey: 'k' }], defaultProviderId: 'p1' });
    store.writes = [];
    assert.strictEqual(await deleteProvider('ghost'), false);
    assert.deepStrictEqual(store.writes, []);
    assert.deepStrictEqual(ai().providers.map(p => p.id), ['p1'], 'the provider that was meant stays');
});

test('setDefaultProvider refuses an unknown id without writing', async () => {
    store.config.set('ai', { providers: [{ id: 'p1', name: 'One', type: 'openai', url: 'u', apiKey: 'k' }], defaultProviderId: 'p1' });
    store.writes = [];
    assert.strictEqual(await setDefaultProvider('ghost'), false);
    assert.deepStrictEqual(store.writes, []);
    assert.strictEqual(await setDefaultProvider('p1'), true);
    assert.strictEqual(ai().defaultProviderId, 'p1');
});

// getConfig hands out the store's own object, as configStore's cache does. A
// write that fails must leave that object exactly as it was.
const SEEDED = () => ({ providers: [{ id: 'p1', name: 'One', type: 'openai', url: 'u', model: 'm', apiKey: 'k' }, { id: 'p2', name: 'Two', type: 'mistral', url: 'u', model: '', apiKey: 'k2' }], defaultProviderId: 'p1' });

test('a provider change whose write fails leaves the in-memory config where the database is', async () => {
    store.config.set('ai', SEEDED());
    store.failingWrites = true;

    assert.strictEqual(await addProvider({ id: 'p3', name: 'Three', url: 'u' }), null);
    assert.strictEqual(await updateProvider('p1', { name: 'Renamed' }), false);
    assert.strictEqual(await deleteProvider('p1'), false);
    assert.strictEqual(await setDefaultProvider('p2'), false);
    assert.deepStrictEqual(ai(), SEEDED());
});

test('an ensure* whose write fails does not leave its row in the in-memory config', async () => {
    store.config.set('ai', SEEDED());
    store.secrets.set('scaleway_api_key', 'scw');
    store.secrets.set('ionos_api_key', 'ion');
    process.env.EUGPT_API_KEY = 'eu';
    store.failingWrites = true;

    await assert.rejects(() => ensureScalewayProvider());
    await assert.rejects(() => ensureIonosProvider());
    await assert.rejects(() => ensureEuGptProvider());
    assert.deepStrictEqual(ai(), SEEDED());
});

test('the managed GreenPT EU provider reads its current key only from the secret store', async () => {
    assert.strictEqual(await saveAIConfig({ greenptApiKey: 'fixture-one' }), true);
    const [p] = (await getProviders()).providers;
    assert.strictEqual(p.type, 'greenpt');
    assert.strictEqual(p.url, 'https://api.greenpt.ai/v1');
    assert.strictEqual(p.apiKey, 'fixture-one');
    assert.ok(!JSON.stringify(ai()).includes('fixture-one'));
    await setDefaultProvider(p.id);
    assert.strictEqual((await getAIConfig()).model, '');
    await saveAIConfig({ greenptApiKey: 'fixture-two' });
    assert.strictEqual((await getAIConfig()).apiKey, 'fixture-two');
    assert.strictEqual((await getProviders()).providers.length, 1);
    assert.strictEqual(await updateProvider(p.id, { type: 'openai' }), false);
    await updateProvider(p.id, { url: 'https://api.us.greenpt.ai/v1' });
    assert.strictEqual(ai().providers[0].url, p.url);
    await saveAIConfig({ greenptApiKey: null });
    assert.deepStrictEqual((await getProviders()).providers, []);
    assert.strictEqual(ai().defaultProviderId, null);
});

test('a GreenPT default stays scoped on creation, on update and when reading a bare saved id', async () => {
    const model = 'glm-5.4';
    const eu = await addProvider({ id: 'eu', type: 'greenpt', name: 'GreenPT EU', model });
    await addProvider({ id: 'local', type: 'ollama', name: 'Local', model });
    assert.strictEqual(eu.model, 'greenpt/glm-5.4');
    assert.strictEqual((await getAIConfig()).model, 'greenpt/glm-5.4');
    await updateProvider(eu.id, { model: 'greenpt/glm-5.4' });
    assert.strictEqual(ai().providers[0].model, 'greenpt/glm-5.4');
    await updateProvider(eu.id, { model: 'deepseek-v4.1-flash-1214' });
    assert.strictEqual(ai().providers[0].model, 'greenpt/deepseek-v4.1-flash-1214');
    ai().providers[0].model = model;
    assert.strictEqual((await getAIConfig()).model, 'greenpt/glm-5.4');
    await setDefaultProvider('local');
    assert.strictEqual((await getAIConfig()).model, model);
});
