'use strict';
/**
 * Links, splits and "Make this a model" through the REAL data model save (the store's validation,
 * migration plan and save gate on PGlite), not a stand-in: turning an existing column of a model
 * table into a link is a change of the model only (the column keeps its values), so the save takes
 * it, and taking the link away again too. A save the store refuses answers its reason, never an
 * empty list.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelLinks.realSave.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';
process.env.STUDIO_WH_ENABLED = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { useBuilderOrg, OWNER } = require('../../testUtils/studioAppBuilders');

const org = useBuilderOrg();
let app = null;

const LOCKED = { default: 'owner', roles: {}, rowFilters: {} };
const RAW = {
    id: 'tbl_rawpairs', key: 'pairs_raw', name: 'Pairs (raw)', layer: 'raw', access: LOCKED,
    fields: [{ id: 'fld_a001', key: 'klant', type: 'text' }, { id: 'fld_a002', key: 'segment', type: 'text' }],
};
const modelTable = (id, key, name, prefix) => ({
    id, key, name, layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} }, recipe: { steps: [{ from: RAW.id }], refresh: 'after_upstream' },
    fields: [{ id: `fld_${prefix}1`, key: 'klant', type: 'text' }, { id: `fld_${prefix}2`, key: 'segment', type: 'text' }],
});
const PAIRS = modelTable('tbl_pairs01', 'pairs', 'Klant in segment', 'b00');

const store = () => require('../../stores/studioAppDataStore');
const modelNow = async () => (await store().getDataModel(app.id, OWNER.id)).model;
const tableNow = async (id) => (await modelNow()).tables.find((t) => t.id === id);

before(async () => {
    const appId = await org.setup({ definition: { screens: [{ id: 'home', name: 'Home', sections: [] }], actions: {} } });
    app = { id: appId, userId: OWNER.id, organizationId: OWNER.organizationId, definition: { screens: [], actions: {} } };
    const saved = await store().saveDataModel(appId, OWNER.id, { modelVersion: 2, roles: [], tables: [RAW, PAIRS] });
    assert.ok(saved.ok, JSON.stringify(saved));
}, { timeout: 120_000 });
after(() => org.close());

test('a split with no columns makes a valid table of keys; a link to it and back is saved by the real save', async () => {
    const { splitModelTable } = require('./modelSplit.mts');
    const { saveLink } = require('./modelLinks.mts');
    const made = await splitModelTable(app, PAIRS.id, { name: 'Segmentlijst', key: ['segment'], columns: [], rule: 'common' }, OWNER.id);
    const segs = await tableNow(made.tableId);
    assert.deepEqual(segs.fields.map((f) => f.key), ['segment']);

    const linked = await saveLink(app, PAIRS.id, { field: 'segment', toTable: made.tableId, toField: 'segment' }, OWNER.id);
    assert.equal(linked.linked, true);
    const field = (await tableNow(PAIRS.id)).fields.find((f) => f.key === 'segment');
    assert.equal(field.type, 'relation');
    assert.equal(field.relation.table, made.tableId);
    // The preview of the table still shows the link column.
    const { previewRecipe } = require('./modelTables.mts');
    const shown = await previewRecipe(app, { tableId: PAIRS.id, steps: (await tableNow(PAIRS.id)).recipe.steps });
    assert.deepEqual(shown.columns.map((c) => c.key), ['klant', 'segment']);

    await saveLink(app, PAIRS.id, { field: 'segment', remove: true }, OWNER.id);
    assert.equal((await tableNow(PAIRS.id)).fields.find((f) => f.key === 'segment').type, 'text');
});

test('a bridge switch on the pairs table with two links is saved by the real save, also next to a table that keeps history', async () => {
    const { saveLink } = require('./modelLinks.mts');
    const { splitModelTable } = require('./modelSplit.mts');
    const { setHistory } = require('./modelTime.mts');
    const kl = await splitModelTable(app, PAIRS.id, { name: 'Klanten', key: ['klant'], columns: ['segment'], rule: 'common' }, OWNER.id);
    await setHistory(app, kl.tableId, { columns: ['segment'] }, OWNER.id);
    const sg = (await modelNow()).tables.find((t) => t.name === 'Segmentlijst');
    await saveLink(app, PAIRS.id, { field: 'klant', toTable: kl.tableId, toField: 'klant' }, OWNER.id);
    await saveLink(app, PAIRS.id, { field: 'segment', toTable: sg.id, toField: 'segment' }, OWNER.id);
    const { setBridge } = require('./modelTime.mts');
    await setBridge(app, PAIRS.id, { bridge: true }, OWNER.id);
    assert.equal((await tableNow(PAIRS.id)).bridge, true);
});

test('"Make this a model" links the fact table to its new tables of things through the real save', async () => {
    const { applyModelPlan } = require('./modelPlan.mts');
    const FACTS = modelTable('tbl_facts01', 'facts', 'Feiten', 'd00');
    const model = await modelNow();
    assert.ok((await store().saveDataModel(app.id, OWNER.id, { ...model, tables: [...model.tables, FACTS] })).ok);
    await applyModelPlan(app, FACTS.id, { things: [{ key: 'segment', name: 'Segmenten', columns: [], rule: 'common' }] }, OWNER.id);
    const field = (await tableNow(FACTS.id)).fields.find((f) => f.key === 'segment');
    assert.equal(field.type, 'relation');
});

test('a save the store refuses answers its reason and lists it', async () => {
    const { saveOrThrow, realModelDeps } = require('./modelTables.mts');
    const model = await modelNow();
    // A plain column of an app table to a yes/no field: a change no column converts in place.
    const appTable = { id: 'tbl_apptab', key: 'apptab', name: 'App table', access: { default: 'app', roles: {}, rowFilters: {} }, fields: [{ id: 'fld_c001', key: 'note', type: 'text' }] };
    await saveOrThrow(app, { ...model, tables: [...model.tables, appTable] }, realModelDeps());
    const next = await modelNow();
    const changed = { ...next, tables: next.tables.map((t) => (t.id === appTable.id ? { ...t, fields: [{ ...t.fields[0], type: 'bool' }] } : t)) };
    await assert.rejects(saveOrThrow(app, changed, realModelDeps()), (e) => {
        assert.equal(e.status, 422);
        assert.match(e.message, /note/);
        assert.ok(e.details.errors.length >= 1, JSON.stringify(e.details));
        assert.ok(e.details.errors.every((x) => typeof x === 'string' && x.length > 0));
        return true;
    });
});
