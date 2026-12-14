/**
 * One thing from several sources (modelKeyMap.mts, the routes in routes/studioWarehouseSplit.mts) on
 * the real Postgres app engine (PGlite): customers in the bookkeeping and in the CRM become one table
 * with one row and one id per real customer, matched on the same number, on the number cleaned of
 * spaces and case, or through a mapping table the person fills; the ids stay through refreshes and a
 * changed name; the preview gives counts only; a hostile name is refused; anyone but the owner gets
 * the app's 404.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelKeyMap.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const h = require('../../testUtils/routeHarness');
const { useWarehouseApp, modelWorld } = require('./warehouseApp.testkit');
const { warehouseSplitRouter } = require('../../routes/studioWarehouseSplit.mts');
const { keyMapSteps } = require('./modelKeyMap.mts');

const OWNER = { id: 'owner-wh', organizationId: 'org-wh', role: 'user' };
const STRANGER = { id: 'stranger', organizationId: 'org-other', role: 'user' };
const OWNER_ONLY = { default: 'owner', roles: {}, rowFilters: {} };
const raw = (id, key, name, fields, extra = {}) => ({ id, key, name, layer: 'raw', access: OWNER_ONLY, fields: fields.map(([k, type], i) => ({ id: `fld_${id.slice(-3)}${i}a`, key: k, name: k, type })), ...extra });
const BOOKS = raw('tbl_raw081', 'books_raw', 'Bookkeeping (raw)', [['debtor_no', 'text'], ['name', 'text'], ['city', 'text'], ['iban', 'text']], { subjectFields: ['iban'] });
const CRM = raw('tbl_raw082', 'crm_raw', 'CRM (raw)', [['company_id', 'text'], ['company_name', 'text'], ['town', 'text']]);
const ID_MAP = { id: 'tbl_app083', key: 'id_map', name: 'Id map', fields: [{ id: 'fld_0831a', key: 'crm_id', name: 'CRM id', type: 'text' }, { id: 'fld_0832a', key: 'debtor', name: 'Debtor no.', type: 'text' }] };
const MODEL = { modelVersion: 2, tables: [BOOKS, CRM, ID_MAP], connectors: [] };
const wh = useWarehouseApp(test, { model: MODEL });
const { world, modelDeps, refresh, tableOf } = modelWorld(wh, 'k');

let api;
const call = (method, tail, body, user = OWNER) => api.call(method, `/api/studio-apps/${wh.app.id}/warehouse/${tail}`, { body, user });

const BOOKS_SOURCE = { table: BOOKS.id, key: 'debtor_no', label: 'Book\'s keeping', columns: { name: 'name', city: 'city' } };
const CRM_SOURCE = { table: CRM.id, key: 'company_id', label: 'CRM', columns: { name: 'company_name', city: 'town' } };
const keyMap = (match, extra = {}) => ({ name: 'Customers', sources: [BOOKS_SOURCE, CRM_SOURCE], columns: ['name', 'city'], match, unknown: 'Unknown customer', ...extra });

test('(setup) customers in the bookkeeping and in the CRM, and the routes', async () => {
    await wh.open();
    world.model = structuredClone(MODEL);
    await wh.transaction(wh.app, async (run) => {
        const books = [['D-1', 'Alpha', 'Amsterdam', 'NL01BANK0001'], ['D-2', 'Beta', 'Utrecht', 'NL01BANK0002'], ['D-3', 'Gamma', 'Leiden', 'NL01BANK0003'], ['', 'Ghost', 'Nowhere', null]];
        for (const [i, r] of books.entries()) await run('INSERT INTO "books_raw" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, debtor_no, name, city, iban) VALUES (?, NOW(), NOW(), ?, \'h\', 1, ?, ?, ?, ?)', [`b_${i}`, `b${i}`, ...r]);
        const crm = [['d-1 ', 'Alpha BV', 'Amsterdam'], ['D-2', 'Beta BV', 'Utrecht'], ['D-4', 'Delta', 'Delft'], ['C-17', 'Gamma BV', 'Leiden']];
        for (const [i, r] of crm.entries()) await run('INSERT INTO "crm_raw" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, company_id, company_name, town) VALUES (?, NOW(), NOW(), ?, \'h\', 1, ?, ?, ?)', [`c_${i}`, `c${i}`, ...r]);
        await run('INSERT INTO "id_map" (id, created_at, updated_at, crm_id, debtor) VALUES (\'m_1\', NOW(), NOW(), \'C-17\', \'D-3\')');
    });
    const deps = { getApp: async (id) => (id === wh.app.id ? wh.app : null), modelDeps };
    api = h.serve('/api/studio-apps', warehouseSplitRouter({ gates: [], deps }), { user: OWNER });
});
test.after(() => (api ? api.close() : undefined));

test('the preview counts the things, the ones in both sources and the ones in one, matched on the same key or on the cleaned key', async () => {
    const same = await call('POST', 'key-map/preview', keyMap('same'));
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.deepEqual(same.body.errors, []);
    assert.deepEqual([same.body.rows, same.body.things, same.body.inSeveral, same.body.unknownRows], [8, 6, 1, 1]);
    const clean = await call('POST', 'key-map/preview', keyMap('clean'));
    assert.deepEqual([clean.body.things, clean.body.inSeveral, clean.body.unknownRows], [5, 2, 1], '"d-1 " is D-1 once cleaned');
    assert.deepEqual(clean.body.sources, [{ label: 'Book\'s keeping', rows: 4, only: 1 }, { label: 'CRM', rows: 4, only: 2 }]);
    const text = JSON.stringify(clean.body);
    for (const value of ['Alpha', 'D-1', 'NL01BANK', 'Delft']) assert.equal(text.includes(value), false, `counts only: ${value}`);
});

test('a mapping table the person fills joins a CRM id to the debtor it belongs to', async () => {
    const mapped = await call('POST', 'key-map/preview', keyMap('clean', { sources: [BOOKS_SOURCE, { ...CRM_SOURCE, map: { table: ID_MAP.id, from: 'crm_id', to: 'debtor' } }] }));
    assert.equal(mapped.status, 200, JSON.stringify(mapped.body));
    assert.deepEqual(mapped.body.errors, []);
    assert.deepEqual([mapped.body.things, mapped.body.inSeveral], [4, 3], 'C-17 is D-3 through the mapping table');
});

test('the key map is a recipe of ordinary steps, the entity step last', () => {
    const steps = keyMapSteps(keyMap('clean'));
    assert.deepEqual(steps.map((s) => Object.keys(s)[0]), ['from', 'keep', 'rename', 'derive', 'union', 'derive', 'entity']);
    assert.deepEqual(steps[4], { union: { table: CRM.id, columns: { source_key: 'company_id', name: 'company_name', city: 'town' }, values: { from_source: 'CRM', source_rank: '2' } } });
    assert.deepEqual(steps.at(-1), { entity: { key: ['match_key'], columns: ['name', 'city', 'from_source'], rule: 'first', order: 'source_rank', unknown: 'Unknown customer' } });
});

test('hostile or wrong names are refused and nothing is made', async () => {
    const before = world.model.tables.length;
    const hostile = 'x"; DROP TABLE "books_raw"; --';
    const bad = await call('POST', 'key-map', keyMap('clean', { sources: [{ ...BOOKS_SOURCE, key: hostile }, CRM_SOURCE] }));
    assert.equal(bad.status, 422, JSON.stringify(bad.body));
    const badMap = await call('POST', 'key-map', keyMap('clean', { sources: [BOOKS_SOURCE, { ...CRM_SOURCE, map: { table: ID_MAP.id, from: 'crm_id', to: 'debtor); DROP' } }] }));
    assert.equal(badMap.status, 422, JSON.stringify(badMap.body));
    const reserved = await call('POST', 'key-map', keyMap('clean', { columns: ['name', 'source_key'] }));
    assert.equal(reserved.status, 422);
    const oneSource = await call('POST', 'key-map', keyMap('clean', { sources: [BOOKS_SOURCE] }));
    assert.equal(oneSource.status, 400);
    assert.equal(world.model.tables.length, before);
    assert.equal(Number((await wh.query('SELECT count(*) AS n FROM "books_raw"'))[0].n), 4);
});

test('anyone but the owner gets the app\'s 404, and nothing is read or made', async () => {
    const before = world.model.tables.length;
    for (const tail of ['key-map/preview', 'key-map']) {
        const res = await call('POST', tail, keyMap('clean'), STRANGER);
        assert.equal(res.status, 404, tail);
    }
    assert.equal(world.model.tables.length, before);
});

test('made: one row and one id per real customer, a from column, the Unknown row; the ids stay through refreshes and a changed name', async () => {
    const made = await call('POST', 'key-map', keyMap('clean'));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const t = tableOf(made.body.tableId);
    assert.deepEqual([t.keys, t.fields.map((f) => f.key)], [[['match_key']], ['match_key', 'name', 'city', 'from_source']]);
    assert.deepEqual(world.queued.at(-1).tableId, t.id);
    assert.equal((await refresh(t.id)).status, 'done');
    const rowsOf = () => wh.query(`SELECT id, match_key, name, city, from_source FROM "${t.key}" ORDER BY match_key NULLS LAST`);
    const first = await rowsOf();
    assert.deepEqual(first.map((r) => [r.match_key, r.name, r.from_source]), [
        ['C-17', 'Gamma BV', 'CRM'], ['D-1', 'Alpha', 'Book\'s keeping'], ['D-2', 'Beta', 'Book\'s keeping'], ['D-3', 'Gamma', 'Book\'s keeping'], ['D-4', 'Delta', 'CRM'],
        [null, 'Unknown customer', 'Unknown customer'],
    ]);
    assert.equal(new Set(first.map((r) => r.id)).size, 6, 'one id per thing');
    await wh.transaction(wh.app, (run) => run('UPDATE "crm_raw" SET "company_name" = \'Delta Group\' WHERE "company_id" = \'D-4\''));
    assert.equal((await refresh(t.id)).status, 'done');
    const again = await rowsOf();
    assert.equal(again[4].name, 'Delta Group');
    assert.deepEqual(again.map((r) => r.id), first.map((r) => r.id), 'the same ids after a refresh and a changed name');
});
