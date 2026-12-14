'use strict';
/**
 * The Data area's views and their tool packs (dataPackView.mts): only a context that says the Data
 * area is in front gets a pack; each pack is a handful of the builder's real tools; a request that
 * reaches beyond the view adds one pack, never past the ceiling; the same pack is the same array.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/dataPack/dataPackView.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { TOOL_SCHEMAS } = require('../builderTools/schemas');
const { DATA_PACKS, DATA_PACK_MAX_TOOLS, dataViewOf, dataPackToolNames, dataPackMenu } = require('./dataPackView.mts');

const names = (menu) => menu.map((t) => t.function.name);

test('only a context from the Data area gets a view, and its Variables tab keeps the whole builder', () => {
    assert.equal(dataViewOf(null), null);
    assert.equal(dataViewOf({ screenId: 'scr_1', selectedNodeIds: [] }), null, 'the screens');
    assert.equal(dataViewOf({ kind: 'recipeStep', tableId: 'tbl_inv' }), null, 'no dataView: the builder as before');
    assert.equal(dataViewOf({ dataView: 'variables' }), null);
    assert.equal(dataViewOf({ dataView: 'elsewhere' }), null);
    assert.equal(dataViewOf({ dataView: 'tables' }), 'tables');
    assert.equal(dataViewOf({ dataView: 'tables', kind: 'recipeStep', tableId: 'tbl_inv', stepIndex: 2 }), 'table');
    assert.equal(dataViewOf({ dataView: 'models' }), 'measures');
    assert.equal(dataViewOf({ dataView: 'models', kind: 'measure', measureId: 'msr_rev' }), 'measures');
    assert.equal(dataViewOf({ dataView: 'map' }), 'links');
    assert.equal(dataViewOf({ dataView: 'sources', kind: 'source', sourceId: 'conn_1' }), 'sources');
});

test('every pack is a handful of real builder tools, none of them removes anything', () => {
    const real = new Set(names(TOOL_SCHEMAS));
    for (const [view, pack] of Object.entries(DATA_PACKS)) {
        assert.ok(pack.length >= 4 && pack.length <= DATA_PACK_MAX_TOOLS, `${view}: ${pack.length} tools`);
        for (const n of pack) {
            assert.ok(real.has(n), `${view}: ${n} is a builder tool`);
            assert.equal(/remove|delete/.test(n), false, `${view}: ${n} removes`);
        }
        assert.equal(pack[0], 'app_get_data_model', `${view} reads the model first`);
    }
    // A screen tool is in no pack.
    for (const pack of Object.values(DATA_PACKS)) for (const n of ['app_add_screen', 'app_add_components', 'app_set_action', 'app_code_write']) assert.equal(pack.includes(n), false, n);
});

test('a request beyond the view adds the pack its words call for, never past the ceiling', () => {
    assert.deepEqual(dataPackToolNames('tables', 'Which tables do we have?'), [...DATA_PACKS.tables]);
    const measured = dataPackToolNames('tables', 'Link invoices to customers and give me revenue per month');
    assert.ok(measured.includes('app_upsert_measure') && measured.includes('app_query_measures'), 'the measure pack joined');
    assert.ok(measured.length <= DATA_PACK_MAX_TOOLS);
    const dutch = dataPackToolNames('links', 'Omzet per maand per regio');
    assert.ok(dutch.includes('app_upsert_measure'), 'Dutch words route too');
    const everything = dataPackToolNames('sources', 'revenue per month, a new column with a formula, and link the table');
    assert.equal(everything.length, DATA_PACK_MAX_TOOLS);
    assert.deepEqual(everything.slice(0, DATA_PACKS.sources.length), [...DATA_PACKS.sources], 'the view pack comes first');
});

test('making a flat table into a model: on a model table always, on the list of tables when asked, nowhere else', () => {
    const pair = ['app_model_shape', 'app_propose_model'];
    for (const n of pair) assert.ok(DATA_PACKS.table.includes(n), n);
    assert.equal(dataPackToolNames('tables', 'Which tables do we have?').some((n) => pair.includes(n)), false);
    const asked = dataPackToolNames('tables', 'Make a model of the flat sales export');
    for (const n of pair) assert.ok(asked.includes(n), n);
    assert.ok(asked.length <= DATA_PACK_MAX_TOOLS);
    assert.equal(dataPackToolNames('measures', 'Make a model of the flat sales export').some((n) => pair.includes(n)), false, 'not on the measures view');
    assert.equal(dataPackToolNames('sources', 'Maak een model van deze platte tabel').some((n) => pair.includes(n)), false, 'not on the sources view');
});

test('a speed request fits both tools on a model table and source setup fits on the overview', () => {
    for (const msg of ['Why is this so slow?', 'Welke index maakt dit sneller?']) {
        const tools = dataPackToolNames('table', msg);
        assert.ok(tools.includes('app_table_speed') && tools.includes('app_propose_speed'));
        assert.equal(tools.length, DATA_PACK_MAX_TOOLS);
        assert.ok(!dataPackToolNames('tables', msg).includes('app_table_speed'));
    }
    const source = dataPackToolNames('tables', 'Ik wil een bron toevoegen');
    assert.ok(['app_inspect_source', 'app_upsert_source', 'app_run_data_job'].every((name) => source.includes(name)));
});

test('the Data view gets only its scoped tools, as the same frozen array every turn', () => {
    const menu = dataPackMenu(TOOL_SCHEMAS, dataPackToolNames('table'));
    assert.deepEqual(names(menu).sort(), [...DATA_PACKS.table].sort());
    assert.ok(menu.length < TOOL_SCHEMAS.length / 10, `${menu.length} of ${TOOL_SCHEMAS.length} tools`);
    assert.equal(dataPackMenu(TOOL_SCHEMAS, dataPackToolNames('table')), menu, 'one object for one pack (prompt cache)');
    assert.ok(Object.isFrozen(menu));
    // The schemas are the builder's own, byte for byte.
    for (const t of menu) assert.equal(t, TOOL_SCHEMAS.find((s) => s.function.name === t.function.name));
});
