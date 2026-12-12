/**
 * A model table in the data model (modelTableValidate.mts through validateDataModel, and the
 * canonicalizer): the words it may hold and the ones that are refused until they act, the access it
 * starts with, and the data model version it needs.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/dataModel/modelTableValidate.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { validateDataModel, canonicalizeDataModel } = require('../dataModel');
const { modelVersionNeeded } = require('../../core/dataEngine/dataModel/warehouseWords.mts');

const RAW = {
    id: 'tbl_raw001', key: 'contacts_raw', name: 'Contacts (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [{ id: 'fld_email1', key: 'email', name: 'E-mail', type: 'text' }, { id: 'fld_amount', key: 'amount', name: 'Amount', type: 'number' }],
};
const MODEL_TABLE = {
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: RAW.id }] },
    fields: [{ id: 'fld_aa0001', key: 'email', name: 'E-mail', type: 'text' }],
};
const modelWith = (over = {}, extra = []) => ({ modelVersion: 2, roles: [{ key: 'viewer', name: 'Viewer' }], tables: [RAW, { ...MODEL_TABLE, ...over }, ...extra] });
const errorsOf = (m) => validateDataModel(m).errors.join(' | ');

test('a model table with only from is valid and needs data model version 2', () => {
    assert.deepEqual(validateDataModel(modelWith()).errors, []);
    assert.equal(modelVersionNeeded({ tables: [{ id: 't', key: 'k', fields: [], recipe: {} }] }), 2, 'recipe raises the version');
    assert.equal(modelVersionNeeded({ tables: [{ id: 't', key: 'k', fields: [{ key: 'a', number: { scale: 2 } }] }] }), 2, 'a field word raises it too');
    assert.equal(modelVersionNeeded({ tables: [{ id: 't', key: 'k', fields: [{ key: 'a', type: 'text' }] }] }), 1);
});

test('a model table reads this app\'s own tables, never itself or a linked table, and its fields are recipe columns', () => {
    const linked = { id: 'tbl_lnk001', key: 'linked', name: 'Linked', source: { kind: 'datatable', id: 'dt1' }, fields: [{ id: 'fld_ln0001', key: 'email', name: 'E', type: 'text' }] };
    assert.match(errorsOf(modelWith({ recipe: { steps: [{ from: linked.id }] } }, [linked])), /which a recipe cannot read/);
    assert.match(errorsOf(modelWith({ recipe: { steps: [{ from: 'tbl_mod001' }] } })), /which a recipe cannot read/);
    assert.match(errorsOf(modelWith({ fields: [{ id: 'fld_aa0002', key: 'nope', name: 'N', type: 'text' }] })), /"nope" is no column of its recipe/);
    assert.match(errorsOf(modelWith({ recipe: undefined })), /recipe must be/);
});

test('model tables never read each other in a circle', () => {
    const second = { ...MODEL_TABLE, id: 'tbl_mod002', key: 'contacts_two', recipe: { steps: [{ from: 'tbl_mod001' }] }, fields: [{ id: 'fld_bb0001', key: 'email', name: 'E', type: 'text' }] };
    const m = modelWith({ recipe: { steps: [{ from: 'tbl_mod002' }] } }, [second]);
    assert.match(errorsOf(m), /cannot read itself, also not through other model tables: contacts → contacts_two → contacts/);
    assert.deepEqual(validateDataModel(modelWith({}, [second])).errors, []);
});

test('checks, freshness and a number scale are valid on a model table, and checked', () => {
    const amount = { id: 'fld_aa0003', key: 'amount', name: 'A', type: 'number', number: { scale: 2 } };
    const ok = modelWith({
        fields: [MODEL_TABLE.fields[0], amount],
        checks: [{ kind: 'not_null', field: 'email', severity: 'block' }, { kind: 'row_count', min: 1, severity: 'warn' }, { kind: 'expression', expr: 'amount >= 0', severity: 'warn', name: 'No negative amounts' }],
        freshness: { warnAfterMinutes: 60, errorAfterMinutes: 1440 },
    });
    assert.deepEqual(validateDataModel(ok).errors, []);
    assert.match(errorsOf(modelWith({ checks: [{ kind: 'not_null', field: 'nope', severity: 'block' }] })), /checks\[0\]\.field must be a field/);
    assert.match(errorsOf(modelWith({ checks: [{ kind: 'not_null', field: 'email', severity: 'stop' }] })), /severity must be "warn" or "block"/);
    assert.match(errorsOf(modelWith({ checks: [{ kind: 'expression', expr: 'email', severity: 'warn' }] })), /must say yes or no/);
    assert.match(errorsOf(modelWith({ freshness: { warnAfterMinutes: 0 } })), /freshness must be/);
    assert.match(errorsOf(modelWith({ fields: [{ ...amount, number: { scale: 11 } }] })), /number must be \{ scale \}/);
    assert.match(errorsOf(modelWith({ fields: [{ id: 'fld_aa0005', key: 'email', name: 'E', type: 'text', number: { scale: 2 } }] })), /number is only for a number field/);
    assert.match(errorsOf({ modelVersion: 2, tables: [{ ...RAW, fields: [{ ...RAW.fields[1], number: { scale: 2 } }] }] }), /only for a model table/);
});

test('writing words and wide access are refused on a model table', () => {
    assert.match(errorsOf(modelWith({ fields: [{ id: 'fld_aa0004', key: 'email', name: 'E', type: 'text', unique: true }] })), /written whole by its refresh/);
    assert.match(errorsOf(modelWith({ fields: [{ id: 'fld_aa0004', key: 'email', name: 'E', type: 'text', fulltext: true }] })), /has fulltext: word search on a model table is not available yet/);
    assert.match(errorsOf(modelWith({ recipe: { steps: [{ from: RAW.id }], materialize: 'merge' } })), /materialize must be one of full/);
    assert.match(errorsOf(modelWith({ access: { default: 'app', roles: {}, rowFilters: {} } })), /access starts with the owner/);
    assert.match(errorsOf(modelWith({ access: { default: 'role', roles: { public: { read: 'all' } }, rowFilters: {} } })), /public visitors never read it/);
    assert.match(errorsOf(modelWith({ keys: [['missing']] })), /keys\[0\]/);
    assert.deepEqual(validateDataModel(modelWith({ keys: [['email']], recipe: { steps: [{ from: RAW.id }], refresh: 'after_upstream' } })).errors, []);
    assert.match(errorsOf({ modelVersion: 2, tables: [RAW, { id: 'tbl_app002', key: 'plain', name: 'P', fields: [], recipe: { steps: [] } }] }), /recipe is only for a model table/);
});

test('the canonicalizer narrows a model table\'s access to the roles it names, never widens it', () => {
    const { model, repairs } = canonicalizeDataModel(modelWith({ access: undefined }));
    const t = model.tables.find((x) => x.id === MODEL_TABLE.id);
    assert.equal(t.access.default, 'role');
    assert.ok(repairs.some((r) => /model table/.test(r)));
    const named = canonicalizeDataModel(modelWith({ access: { default: 'none', roles: { viewer: { read: 'all' } }, rowFilters: {} } })).model.tables[1];
    assert.deepEqual([named.access.default, named.access.roles.viewer.read], ['none', 'all']);
    assert.equal(model.modelVersion, 2);
});

test('a builder\'s recipe on raw data and a new field of a model table wait for the owner', () => {
    const { dataModelPartReasons } = require('../ownerOnlyChanges.mts');
    const recipe = { steps: [{ from: RAW.id }] };
    assert.match(dataModelPartReasons('recipe', undefined, recipe).join(' '), /reads loaded raw data/);
    assert.deepEqual(dataModelPartReasons('recipe', recipe, recipe), [], 'an unchanged recipe waits for nothing');
    const before = { ...MODEL_TABLE, recipe: undefined };
    const after = { ...before, fields: [...MODEL_TABLE.fields, { id: 'fld_aa0009', key: 'amount', name: 'Amount', type: 'number' }] };
    assert.match(dataModelPartReasons('table', before, after).join(' '), /gets columns of loaded raw data: Amount/);
});

test('a model table links to another model table by a field of it, without a foreign key', () => {
    const people = { ...MODEL_TABLE, id: 'tbl_mod002', key: 'people', keys: [['email']], fields: [{ id: 'fld_bb0001', key: 'email', name: 'E', type: 'text' }] };
    const link = (relation) => modelWith({ fields: [{ id: 'fld_aa0001', key: 'email', name: 'E', type: 'relation', relation }] }, [people]);
    assert.deepEqual(validateDataModel(link({ table: people.id, on: 'email', fk: false })).errors, []);
    // The canonicalizer writes fk: false on a link of a model table.
    const canonical = canonicalizeDataModel(link({ table: people.id, on: 'email' })).model;
    assert.equal(canonical.tables[1].fields[0].relation.fk, false);
    assert.deepEqual(validateDataModel(canonical).errors, []);
    assert.match(errorsOf(link({ table: people.id, on: 'email' })), /relation.fk must be false/);
    assert.match(errorsOf(link({ table: people.id, fk: false })), /relation.on must name the field of "people"/);
    assert.match(errorsOf(link({ table: people.id, on: 'nope', fk: false })), /relation.on "nope" is no stored field of "people"/);
    assert.match(errorsOf(link({ table: RAW.id, on: 'email', fk: false })), /points at a model table or an app table/);
    assert.match(errorsOf(link({ table: people.id, on: 'email', fk: false, many: true })), /has many: a link from a model table is \{ table, on \} only/);
    // An app table's relation holds an id: no `on` there.
    const app = { id: 'tbl_app003', key: 'deals', name: 'Deals', fields: [{ id: 'fld_cc0001', key: 'who', name: 'W', type: 'relation', relation: { table: people.id, on: 'email' } }] };
    assert.match(errorsOf(modelWith({}, [people, app])), /relation.on is only for a link from a model table/);
});

test('a model table takes an index on a field and an index over several fields', () => {
    const amount = { id: 'fld_aa0003', key: 'amount', name: 'A', type: 'number' };
    const indexed = modelWith({ fields: [{ ...MODEL_TABLE.fields[0], indexed: true }, amount], indexes: [{ fields: ['email', 'amount'] }] });
    assert.deepEqual(validateDataModel(indexed).errors, []);
    assert.match(errorsOf(modelWith({ indexes: [{ fields: ['nope'] }] })), /indexes\[0\] names fields without a stored column: nope/);
    assert.match(errorsOf(modelWith({ fields: [{ ...MODEL_TABLE.fields[0], indexed: true, indexReason: 'hunch' }] })), /indexReason must be one of measure_date, link/);
});

test('a measure on a model table saves: both save paths index its date field, with the reason', async () => {
    const { canonicalMeasureSave } = await import('../measureSave.mts');
    const raw = { ...RAW, fields: [...RAW.fields, { id: 'fld_day001', key: 'day', name: 'Day', type: 'date' }] };
    const table = {
        ...MODEL_TABLE,
        fields: [{ id: 'fld_aa0011', key: 'day', name: 'Day', type: 'date' }, { id: 'fld_aa0012', key: 'amount', name: 'Amount', type: 'number' }],
    };
    const model = {
        modelVersion: 2, roles: [{ key: 'viewer', name: 'Viewer' }], tables: [raw, table],
        measures: [{ name: 'Revenue', table: 'contacts', agg: { fn: 'sum', field: 'amount' }, dateField: 'day' }],
    };
    const canonical = canonicalizeDataModel(model).model;
    assert.deepEqual(validateDataModel(canonical).errors, []);
    const hand = canonicalMeasureSave(model);
    assert.deepEqual(validateDataModel(hand).errors, []);
    for (const m of [canonical, hand]) {
        const [day, amount] = m.tables[1].fields;
        assert.deepEqual([day.indexed, day.indexReason], [true, 'measure_date'], 'the date field of the measure is indexed');
        assert.equal(amount.indexed, undefined, 'the summed field is not');
    }
    // An index a person takes away takes its reason with it.
    const unmarked = { ...canonical, measures: [], tables: [canonical.tables[0], { ...canonical.tables[1], fields: [{ ...canonical.tables[1].fields[0], indexed: false }, canonical.tables[1].fields[1]] }] };
    assert.equal(canonicalizeDataModel(unmarked).model.tables[1].fields[0].indexReason, undefined);
    // A measure dated by when a row was made marks nothing: that column has its own index.
    const byCreated = canonicalizeDataModel({ ...model, measures: [{ ...model.measures[0], dateField: 'created_at' }] }).model;
    assert.ok(byCreated.tables[1].fields.every((f) => f.indexed === undefined));
});
