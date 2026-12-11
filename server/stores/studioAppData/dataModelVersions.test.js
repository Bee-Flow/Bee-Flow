'use strict';
// The data model history (stores/studioAppData/dataModelVersions.mts) over a PGlite of its own, and the data model
// as objects (appStudio/dataModelParts.mts). Run: cd server && node --test stores/studioAppData/dataModelVersions.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { DATA_MODEL_HISTORY_DDL } = require('./dataModelHistorySchema.mts');
const { recordModelVersion, listModelVersions, getModelVersion, modelVersionsSince, summarizeModelChange, maxModelVersions } = require('./dataModelVersions.mts');
const { splitModel, applyModelEdits, parseModelPart, modelPartHashes } = require('../../appStudio/dataModelParts.mts');

const model = (name, extra = {}) => ({ modelVersion: 1, roles: [], tables: [{ id: 'tbl_a', key: 'a', name }], ...extra });

/** The history table over a PGlite of its own, with the app app1. */
async function historyDb(t) {
    const pg = new PGlite();
    t.after(() => pg.close());
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY)');
    for (const sql of DATA_MODEL_HISTORY_DDL) await pg.exec(sql);
    await pg.query(`INSERT INTO studio_apps (id) VALUES ('app1')`);
    return { query: pgliteQuery(pg) };
}

test('a save is recorded with who made it; the first one also keeps the model before it; the oldest go past the cap', async (t) => {
    const q = await historyDb(t);
    await recordModelVersion(q, { appId: 'app1', version: 4, model: model('Two'), previousModel: model('One'), previousVersion: 3, history: { actorId: 'u1' } }, 3);
    let list = await listModelVersions(q, 'app1');
    assert.deepEqual(list.map((v) => [v.version, v.createdBy, v.summary]), [[4, 'u1', 'Table Two changed'], [3, null, 'The data model before its history was kept']]);
    await recordModelVersion(q, { appId: 'app1', version: 5, model: model('Three'), previousModel: model('Two'), previousVersion: 4, history: { actorId: 'u2' } }, 3);
    await recordModelVersion(q, { appId: 'app1', version: 6, model: model('One'), previousModel: model('Three'), previousVersion: 5, history: { actorId: 'u1', restoredFrom: 3 } }, 3);
    list = await listModelVersions(q, 'app1');
    assert.deepEqual(list.map((v) => v.version), [6, 5, 4], 'three kept');
    assert.equal(list[0].summary, 'Version 3 put back');
    assert.equal(list[0].restoredFrom, 3);
    assert.equal((await getModelVersion(q, 'app1', 5)).model.tables[0].name, 'Three');
    assert.equal(await getModelVersion(q, 'app1', 3), null);
});

test('the saves after a moment come oldest first, with their models and who made them', async (t) => {
    const q = await historyDb(t);
    await recordModelVersion(q, { appId: 'app1', version: 2, model: model('Two'), previousModel: model('One'), previousVersion: 1, history: { actorId: 'u1' } });
    const { rows } = await q.query('SELECT MAX(created_at) AS at FROM studio_app_data_model_versions');
    const since = new Date(rows[0].at).toISOString();
    await new Promise((r) => setImmediate(r));
    await recordModelVersion(q, { appId: 'app1', version: 3, model: model('Three'), previousModel: model('Two'), previousVersion: 2, history: { actorId: 'u2' } });
    await recordModelVersion(q, { appId: 'app1', version: 4, model: model('Four'), previousModel: model('Three'), previousVersion: 3, history: { actorId: 'u1' } });
    const later = await modelVersionsSince(q, 'app1', since);
    assert.deepEqual(later.map((v) => [v.version, v.createdBy, v.model.tables[0].name]), [[3, 'u2', 'Three'], [4, 'u1', 'Four']]);
});

test('the cap comes from STUDIO_APP_DATA_MODEL_MAX_VERSIONS, 0 keeps every version', (t) => {
    t.after(() => { delete process.env.STUDIO_APP_DATA_MODEL_MAX_VERSIONS; });
    assert.equal(maxModelVersions(), 200);
    process.env.STUDIO_APP_DATA_MODEL_MAX_VERSIONS = '0';
    assert.equal(maxModelVersions(), 0);
});

test('the summary names what changed', () => {
    assert.equal(summarizeModelChange(model('A'), model('A', { connectors: [{ id: 'c1', name: 'Shop' }] })), 'Connection Shop added');
    assert.equal(summarizeModelChange(model('A'), { ...model('A'), tables: [] }), 'Table A removed');
    assert.equal(summarizeModelChange(model('A'), model('A')), 'No change to tables, connections or access');
});

test('the data model as objects: tables and connections by id, the access settings as one', () => {
    const m = { modelVersion: 1, roles: [{ key: 'r' }], roleMapping: { default: 'r' }, tables: [{ id: 'tbl_a', key: 'a' }], connectors: [{ id: 'c1' }] };
    assert.deepEqual([...splitModel(m).keys()], ['model:access', 'model:table:tbl_a', 'model:connector:c1']);
    assert.deepEqual(parseModelPart('model:table:tbl_a'), { kind: 'table', id: 'tbl_a' });
    assert.equal(parseModelPart('model:view:x'), null, 'a kind that is not registered names nothing');
    const next = applyModelEdits(m, [
        { part: 'model:table:tbl_b', content: { key: 'b' } },
        { part: 'model:connector:c1', content: null },
        { part: 'model:access', content: { roles: [] } },
    ]);
    assert.deepEqual(next.tables.map((x) => x.id), ['tbl_a', 'tbl_b']);
    assert.deepEqual(next.connectors, []);
    assert.deepEqual(next.roles, []);
    assert.equal(next.roleMapping, undefined);
    assert.equal(next.modelVersion, 1);
    assert.equal(modelPartHashes(m).size, 3);
});

test('measures are objects of their own, and so is the recipe of a table: an edit of one keeps the other', () => {
    const recipe = { steps: [{ kind: 'filter', expr: 'amount > 0' }] };
    const m = { tables: [{ id: 'tbl_a', key: 'a', recipe }, { id: 'tbl_b', key: 'b' }], measures: [{ id: 'msr_one1', key: 'one' }] };
    const parts = splitModel(m);
    assert.deepEqual([...parts.keys()], ['model:access', 'model:recipe:tbl_a', 'model:table:tbl_a', 'model:table:tbl_b', 'model:measure:msr_one1']);
    assert.deepEqual(parts.get('model:table:tbl_a'), { id: 'tbl_a', key: 'a' }, 'the table part leaves its recipe out');
    assert.deepEqual(parseModelPart('model:recipe:tbl_a'), { kind: 'recipe', id: 'tbl_a' });
    // The fields of tbl_a and its recipe change in one save: both land, neither undoes the other.
    const next = applyModelEdits(m, [
        { part: 'model:table:tbl_a', content: { key: 'a', name: 'A' } },
        { part: 'model:recipe:tbl_b', content: { steps: [] } },
        { part: 'model:measure:msr_two2', content: { key: 'two' } },
    ]);
    assert.deepEqual(next.tables[0], { id: 'tbl_a', key: 'a', name: 'A', recipe });
    assert.deepEqual(next.tables[1].recipe, { steps: [] });
    assert.deepEqual(next.measures.map((x) => x.id), ['msr_one1', 'msr_two2']);
    const gone = applyModelEdits(next, [{ part: 'model:recipe:tbl_a', content: null }]);
    assert.equal('recipe' in gone.tables[0], false);
    const { applyModelEditsChecked } = require('../../appStudio/dataModelParts.mts');
    assert.deepEqual(applyModelEditsChecked(m, [{ part: 'model:recipe:tbl_zz', content: { steps: [] } }]).orphans, ['model:recipe:tbl_zz']);
});

test('a builder may change a recipe and a measure; a step with code in a recipe waits for the owner', () => {
    const { dataModelPartReasons } = require('../../appStudio/ownerOnlyChanges.mts');
    const before = { steps: [{ kind: 'filter', expr: 'a > 1' }, { kind: 'code', code: 'return row' }] };
    assert.deepEqual(dataModelPartReasons('measure', null, { key: 'total' }), []);
    assert.deepEqual(dataModelPartReasons('recipe', before, { steps: [{ kind: 'filter', expr: 'a > 2' }, before.steps[1]] }), [], 'using the code step is fine');
    assert.equal(dataModelPartReasons('recipe', before, { steps: [{ kind: 'code', code: 'return null' }] }).length, 1, 'changing it waits');
    assert.equal(dataModelPartReasons('table', { id: 'tbl_a', key: 'a' }, { id: 'tbl_a', key: 'a', recipe: { steps: [{ kind: 'code', code: 'x' }] } }).length, 1, 'also when it comes with the table');
});
