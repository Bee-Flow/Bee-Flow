/**
 * The lookup target of an App Studio table: the table as the person asking may
 * read it, for a chat agent's datatable_query (appTableTargetForAsker) and for
 * an AI step's lookup_table (appTableTarget). The decisions are the ones the
 * app's own routes make: App Studio in the organisation, the app open to the
 * person, a role in the app, and the row rule of that role.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/tableLookupTarget.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const T = require('./tableLookupTarget.mts');

const PRICES = {
    id: 'tbl_prices', key: 'prices', name: 'Prices',
    access: { default: 'none', roles: { member: { read: 'own' }, manager: { read: 'all' } } },
    fields: [
        { id: 'fld_code', key: 'code', type: 'text', name: 'Code' },
        { id: 'fld_desc', key: 'description', type: 'text', fulltext: true },
        { id: 'fld_pdf', key: 'sheet', type: 'file' },
    ],
};
const LINKED = { id: 'tbl_linked', key: 'linked', name: 'Linked', source: { kind: 'datatable', datatableId: 'dt-1' }, fields: [{ key: 'x', type: 'text' }] };
const MODEL = { tables: [PRICES, LINKED], roleMapping: { default: 'member' } };
const APP = { id: 'app-1', userId: 'owner', organizationId: 'org-1', isPublished: true, name: 'Pricing' };
const ASKER = { userId: 'u-1', orgIds: new Set(['org-1']), userGroups: ['g1'], homeOrgId: 'org-1', identityError: null };

function deps(over = {}) {
    const calls = { readPlan: [], access: [], usable: [] };
    return {
        calls,
        deps: {
            getApp: async (id) => (over.getApp ? over.getApp(id) : (id === 'app-1' ? APP : null)),
            canReadApp: async (app, userId, groups, orgIds) => (over.canReadApp ? over.canReadApp(app, userId, groups, orgIds) : orgIds.includes(app.organizationId)),
            appStudioUsable: async (userId, orgId) => { calls.usable.push({ userId, orgId }); return over.usable ?? true; },
            getModel: async () => MODEL,
            resolveRole: async (app, userId) => (over.role !== undefined ? over.role : (userId === app.userId ? 'owner' : 'member')),
            withViewerAttributes: async (viewer) => viewer,
            readPlan: async (app, table, viewer, role) => {
                calls.readPlan.push({ app, table, viewer, role });
                return { tableMeta: table, role, viewer, dialect: 'pg', query: async () => ({ rows: [] }) };
            },
            compileAccessFilter: (tableMeta, role, viewer, mode, opts) => {
                calls.access.push({ tableMeta, role, viewer, mode, opts });
                return { where: role === 'member' ? '"created_by" = ?' : '1=1', params: role === 'member' ? [viewer.id] : [] };
            },
        },
    };
}

const refusal = async (p) => {
    try { await p; } catch (e) { return e; }
    throw new Error('expected a refusal');
};

test('a member gets the table with the row rule of their role', async () => {
    const { deps: d, calls } = deps();
    const out = await T.appTableTargetForAsker('app-1', 'tbl_prices', ASKER, d);
    assert.strictEqual(out.table.id, 'app-1/tbl_prices');
    assert.strictEqual(out.table.name, 'Pricing › Prices');
    assert.deepStrictEqual(out.target.accessFilter, { where: '"created_by" = ?', params: ['u-1'] });
    assert.strictEqual(calls.access[0].role, 'member');
    assert.strictEqual(calls.access[0].mode, 'read');
    assert.deepStrictEqual(out.target.columns, ['code', 'description'], 'a file column is not offered');
    assert.strictEqual(out.orgId, 'org-1', 'the privacy policy is the app\'s organisation');
    assert.deepStrictEqual(calls.usable, [{ userId: 'u-1', orgId: 'org-1' }]);
});

test('an asker who cannot open the app is refused, the same way for unpublished and foreign apps', async () => {
    const foreign = await refusal(T.appTableTargetForAsker('app-1', 'tbl_prices', { ...ASKER, orgIds: new Set(['org-2']) }, deps().deps));
    assert.strictEqual(foreign.errorClass, 'app_table_forbidden');
    const { deps: d } = deps({ getApp: () => ({ ...APP, isPublished: false }), canReadApp: () => false });
    const unpublished = await refusal(T.appTableTargetForAsker('app-1', 'tbl_prices', ASKER, d));
    assert.strictEqual(unpublished.errorClass, 'app_table_forbidden');
    assert.strictEqual(unpublished.message, foreign.message, 'nothing tells the two apart');
    const missing = await refusal(T.appTableTargetForAsker('app-9', 'tbl_prices', ASKER, deps().deps));
    assert.strictEqual(missing.errorClass, 'app_table_forbidden');
});

test('without App Studio in the organisation, or without a role in the app, nothing is read', async () => {
    const noCap = await refusal(T.appTableTargetForAsker('app-1', 'tbl_prices', ASKER, deps({ usable: false }).deps));
    assert.strictEqual(noCap.errorClass, 'app_table_forbidden');
    const { deps: d, calls } = deps({ role: null });
    const noRole = await refusal(T.appTableTargetForAsker('app-1', 'tbl_prices', ASKER, d));
    assert.strictEqual(noRole.errorClass, 'app_table_forbidden');
    assert.strictEqual(calls.readPlan.length, 0);
});

test('an unknown table is a refusal; an unreadable identity is an outage', async () => {
    const unknown = await refusal(T.appTableTargetForAsker('app-1', 'tbl_nope', ASKER, deps().deps));
    assert.strictEqual(unknown.errorClass, 'app_table_not_found');
    const outage = await refusal(T.appTableTargetForAsker('app-1', 'tbl_prices', { ...ASKER, identityError: 'down' }, deps().deps));
    assert.strictEqual(outage.errorClass, 'app_table_unavailable');
    assert.ok(!T.ANSWERED_APP_TABLE_REFUSALS.has(outage.errorClass));
});

test('a table that reads a Studio datatable goes through the read plan of the step paths', async () => {
    const { deps: d, calls } = deps();
    await T.appTableTargetForAsker('app-1', 'tbl_linked', ASKER, d);
    assert.strictEqual(calls.readPlan[0].table, LINKED);
    assert.strictEqual(calls.readPlan[0].viewer.id, 'u-1');
    assert.strictEqual(calls.readPlan[0].role, 'member');
});

test('the step target reads as the step\'s viewer and role', async () => {
    const { deps: d, calls } = deps();
    const target = await T.appTableTarget(APP, MODEL, PRICES, { viewer: { id: 'u-7', role: 'manager' }, role: 'manager' }, d);
    assert.strictEqual(target.table.id, 'tbl_prices');
    assert.strictEqual(calls.readPlan[0].viewer.id, 'u-7');
    assert.strictEqual(calls.access[0].role, 'manager');
    assert.deepStrictEqual(target.accessFilter, { where: '1=1', params: [] });
});
