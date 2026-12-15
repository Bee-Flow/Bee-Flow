'use strict';

/**
 * What the wizard offers for an integration source (integrationChoices.mts): the connected
 * integrations by name, each with its actions that list rows, never an action that changes or sends
 * something, and an integration without such an action with none, so the wizard can say so. The
 * route answers them for the owner of the app only.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/integrationChoices.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { integrationChoices } = require('./integrationChoices.mts');
const h = require('../../testUtils/routeHarness');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { OWNER } = require('./warehouseTools.testkit.js');

const action = (name, label, extra = {}) => ({ name, label, integrationId: 'contacts_app', integrationLabel: 'Contacts', ...extra });
const APPS = [
    {
        id: 'suite', label: 'Suite', available: true, actions: [
            action('contacts_list', 'List contacts', { producesList: true, listField: 'contacts' }),
            action('contacts_delete', 'Delete', { sideEffect: true }),
            action('contacts_get', 'Get'),
            action('contacts_list_groups', 'List groups'),
            action('contacts_search', 'Search', { producesList: true, inputSchema: { required: ['query'] } }),
            { name: 'notes_create', label: 'Create', integrationId: 'notes', integrationLabel: 'Notes', sideEffect: true },
        ],
    },
    { id: 'crm', label: 'Crm', available: false, actions: [{ name: 'crm_list_deals', label: 'List deals', producesList: true }] },
];

test('the connected integrations by name, each with its actions that list rows', () => {
    const usable = new Set(['contacts_list', 'contacts_delete', 'contacts_get', 'contacts_list_groups', 'contacts_search', 'notes_create']);
    assert.deepEqual(integrationChoices(APPS, usable), [
        { id: 'contacts_app', label: 'Contacts', tools: [{ name: 'contacts_list', label: 'List contacts', rowsPath: 'contacts' }, { name: 'contacts_list_groups', label: 'List groups', rowsPath: null }] },
        { id: 'notes', label: 'Notes', tools: [] },
    ], 'nothing that changes or sends, nothing that needs a value first, nothing the person cannot use, and an integration without a list action says so by its empty list');
    assert.deepEqual(integrationChoices(APPS, new Set()), []);
});

test('the route answers the choices to the owner of the app; anyone else gets the app\'s 404', async (t) => {
    const app = { id: 'app_ic', userId: OWNER, organizationId: null };
    const deps = { getApp: async (id) => (id === app.id ? app : null), service: {}, integrations: async () => integrationChoices(APPS, new Set(['contacts_list'])) };
    const owner = h.serve('/api/studio-apps', warehouseRouter({ gates: [], deps }), { user: { id: OWNER, role: 'user' } });
    const other = h.serve('/api/studio-apps', warehouseRouter({ gates: [], deps }), { user: { id: 'someone_else', role: 'user' } });
    t.after(() => { owner.close(); other.close(); });
    const r = await owner.call('GET', '/api/studio-apps/app_ic/warehouse/integrations');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.integrations.map((i) => [i.label, i.tools.map((x) => x.label)]), [['Contacts', ['List contacts']]]);
    assert.equal((await other.call('GET', '/api/studio-apps/app_ic/warehouse/integrations')).status, 404);
});

test('over the real catalog: no offered action needs a value the wizard has no field for, and no label repeats its integration\'s id', () => {
    const catalog = require('../../routes/automation/catalogApps.js');
    const { TOOL_REGISTRY, loadTools } = require('../../automation/toolRegistry');
    const names = new Set(TOOL_REGISTRY.flatMap(entry => loadTools(entry).map(t => t.function?.name).filter(Boolean)));
    const apps = catalog.buildApps({ userToolNames: names, webpagesAvailable: false });
    const byName = new Map(apps.flatMap((a) => a.actions.map((x) => [x.name, x])));
    const offered = integrationChoices(apps, names).flatMap((c) => c.tools.map((t) => ({ ...t, id: c.id })));
    assert.ok(offered.length > 10, 'the catalog offers list actions');
    for (const t of offered) {
        assert.deepEqual(byName.get(t.name).inputSchema?.required ?? [], [], `${t.name} needs no value`);
        const first = t.label.split(' ')[0].toLowerCase();
        assert.ok(t.label.split(' ').length === 1 || !t.id.toLowerCase().split(/[^a-z0-9]+/).includes(first), `${t.label} (${t.id})`);
    }
});
