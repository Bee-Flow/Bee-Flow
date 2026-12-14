const test = require('node:test');
const assert = require('node:assert/strict');
const { planningCatalog } = require('./coworkCatalog.mts');
const { OPEN_POLICY } = require('../core/entitlements/coworkPolicy.mts');
const { builderPort, newDraft } = require('./coworkDraftLoop.mts');

function app(id, changes = {}) {
    return { id, label: id, available: true, connected: true, permitted: true,
        actions: [{ name: id + '_list', inputSchema: { type: 'object', properties: { count: { type: 'number' } } } }], ...changes };
}
const source = { apps: [app('gmail'), app('outlook'), app('onedrive')], toolNames: new Set(['gmail_list', 'outlook_list', 'onedrive_list']) };

test('a disconnected or forbidden app never reaches the model, schema inspection or the list of permitted actions', async () => {
    const resolved = {
        apps: [app('outlook', { connected: false }), app('gmail'), app('onedrive', { permitted: false }), app('calendar', { available: false })],
        toolNames: new Set([...source.toolNames, 'calendar_list', 'unlisted']),
    };
    Object.defineProperty(resolved, 'toolDefs', { value: [{ function: { name: 'outlook_list', parameters: { type: 'object' } } }] });
    const catalog = planningCatalog(resolved, OPEN_POLICY);
    const builder = { ...builderPort(), datatablesFor: async () => [] };
    const text = builder.renderCatalog(catalog);
    assert.ok(text.includes('gmail_list'));
    assert.doesNotMatch(text, /outlook|onedrive|calendar|unlisted/);
    const draft = await newDraft({ catalog, userId: 'owner', title: 'Digest' }, { builder, tiersFor: async () => ({}) });
    assert.deepEqual([...draft._availableToolNames], ['gmail_list']);
    assert.deepEqual(Object.keys(draft._inputSchemasByTool), ['gmail_list']);
});

test('both the organisation and the individual assignment can narrow the available apps', () => {
    const policy = { ...OPEN_POLICY, unattendedApps: ['gmail', 'onedrive'] };
    const catalog = planningCatalog(source, policy, ['gmail', 'outlook']);
    assert.deepEqual([...catalog.toolNames], ['gmail_list']);
    assert.equal(catalog.tablesAllowed, false);
    assert.deepEqual(planningCatalog(source, OPEN_POLICY, []).apps, []);
    assert.deepEqual(planningCatalog(source, OPEN_POLICY).apps.map(a => a.id), ['gmail', 'outlook', 'onedrive']);
});

test('an unresolved catalogue leaves an empty allow-list even for a guessed action, without reading tables', async () => {
    for (const partial of [{ ...source, catalogError: 'offline' }, { apps: source.apps }, { ...source, toolNames: new Set() }]) {
        const catalog = planningCatalog(partial, OPEN_POLICY, []);
        const builder = { ...builderPort(), datatablesFor: async () => assert.fail('tables must not be read') };
        const draft = await newDraft({ catalog, userId: 'owner', title: 'Digest' }, { builder, tiersFor: async () => ({}) });
        assert.deepEqual(draft._availableToolNames, new Set());
        assert.deepEqual(draft._inputSchemasByTool, {});
        assert.deepEqual(draft._datatables, []);
    }
});
