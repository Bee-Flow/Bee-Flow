/**
 * What a lookup target of an App Studio table carries beyond its rows: the tables its
 * relations point at (under the reader's rules there), its details table as
 * `details.<field>` columns, where derived values come from, a profile source and the
 * pg_trgm schema. A table that reads a Studio datatable carries none of it.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/tableLookupTarget.details.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const T = require('./tableLookupTarget.mts');
const L = require('../core/dataEngine/tableLookup.mts');
const { columnRightsFor } = require('../core/dataEngine/columnRights.mts');

const BRANDS = { id: 'tbl_brands', key: 'brands', name: 'Brands', fields: [{ id: 'b1', key: 'name', type: 'text' }] };
const BIKES = {
    id: 'tbl_bikes', key: 'bikes', name: 'Bikes',
    fields: [
        { id: 'k1', key: 'description', type: 'text' },
        { id: 'k2', key: 'brand', type: 'relation', relation: { table: 'tbl_brands' } },
        { id: 'k3', key: 'gears', type: 'number' },
    ],
    derive: [{ id: 'dr_abcdef', kind: 'regex', target: 'gears', from: 'description', patterns: ['(\\d+)SPD'] }],
};
const SIZES = {
    id: 'tbl_sizes', key: 'bike_sizes', name: 'Bike sizes',
    fields: [
        { id: 's1', key: 'bike', type: 'relation', unique: true, relation: { table: 'tbl_bikes' } },
        { id: 's2', key: 'frame_cm', type: 'number' },
        { id: 's3', key: 'cost', type: 'number', access: { read: ['manager'] } },
    ],
};
const LINKED = { id: 'tbl_linked', key: 'linked', name: 'Linked', source: { kind: 'datatable', datatableId: 'dt-1' }, fields: [{ key: 'x', type: 'text' }] };
const MODEL = { tables: [BRANDS, BIKES, SIZES, LINKED] };
const APP = { id: 'app-1', userId: 'owner', organizationId: 'org-1' };
const WHO = { viewer: { id: 'u-1' }, role: 'member' };

const deps = {
    readPlan: async (app, table, viewer, role) => ({ tableMeta: table, role, viewer, dialect: 'pg', query: async () => ({ rows: [{ schema: 'public' }] }) }),
    compileAccessFilter: () => ({ where: '1=1', params: [] }),
    // The details table hides `cost` from a member, as column rights would.
    relatedTables: (model, tableMeta, keys) => Object.fromEntries(keys.map((k) => {
        const ref = tableMeta.fields.find((f) => f.key === k).relation.table;
        const t = model.tables.find((x) => x.id === ref);
        const columns = columnRightsFor(t, 'member');
        return [k, { tableMeta: t, accessFilter: { where: '1=1', params: [], ...(columns ? { columns } : {}) } }];
    })),
    trigramSchema: async () => 'public',
};

test('an app table target carries its relations, details, derived fields, profile and pg_trgm', async () => {
    const target = await T.appTableTarget(APP, MODEL, BIKES, WHO, deps);
    assert.deepStrictEqual(Object.keys(target.related), ['brand']);
    assert.strictEqual(target.related.brand.name, 'Brands');
    assert.strictEqual(target.details.prefix, 'details');
    assert.strictEqual(target.details.link, 'bike');
    assert.deepStrictEqual(target.columns, ['description', 'brand', 'gears', 'details.frame_cm', 'details.cost']);
    assert.deepStrictEqual(target.derived, { gears: { kind: 'regex', from: 'description' } });
    assert.strictEqual(typeof target.profile, 'function');
    assert.strictEqual(await target.trigram(), 'public');
});

test('a details field the reader\'s role may not read is not usable, nor described', async () => {
    const target = await T.appTableTarget(APP, MODEL, BIKES, WHO, deps);
    const usable = L.usableColumns(target);
    assert.deepStrictEqual(usable, ['description', 'brand', 'gears', 'details.frame_cm']);
    const line = L.renderTableLine({ id: 'b', name: 'Bikes', columns: L.describeColumns(target.tableMeta, usable, target) });
    assert.match(line, /details\.frame_cm \(number\)/);
    assert.doesNotMatch(line, /cost/);
    assert.match(L.parseLookup({ filters: [{ field: 'details.cost', op: 'gt', value: 1 }] }, target, L.chatLookupCaps()).error, /not a column you may filter on/);
});

test('a table that reads a Studio datatable is read as before', async () => {
    const target = await T.appTableTarget(APP, MODEL, LINKED, WHO, deps);
    assert.ok(!target.related && !target.details && !target.derived && !target.profile && !target.trigram);
    assert.deepStrictEqual(target.columns, ['x']);
});
