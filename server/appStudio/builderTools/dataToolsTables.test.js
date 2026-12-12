/**
 * app_upsert_table on a table that holds rows (dataToolsTables.js): the safe
 * type conversions save with the conversion on, dryRun persists nothing, the
 * save's own refusals are worded with a fix, and app_get_data_model shows how a
 * computed field is kept. The data store's functions are stubs;
 * the planner and the report builder are the real ones.
 *
 * Run: cd server && node --test appStudio/builderTools/dataToolsTables.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const clone = (v) => JSON.parse(JSON.stringify(v));
const state = { meta: null, saveCalls: [], previewCalls: [], previewProbed: [], nextSave: null };

const stubDataStore = {
    async getDataModel() { return state.meta ? { model: clone(state.meta.model), modelVersion: state.meta.version } : null; },
    async saveDataModel(appId, ownerId, model, { expectedVersion = null, ...saveOpts } = {}) {
        state.saveCalls.push({ expectedVersion, saveOpts });
        if (state.nextSave) { const r = state.nextSave; state.nextSave = null; return r; }
        const version = (state.meta ? state.meta.version : 0) + 1;
        state.meta = { model: clone(model), version };
        return { ok: true, version };
    },
    async previewDataModelChange(appId, ownerId, model, opts = {}) {
        state.previewCalls.push(opts);
        const { buildMigrationReport } = require('../../stores/studioAppData/migrationPreview.mts');
        const { planMigration, emptyDataModel } = require('../dataModel');
        const plan = planMigration(state.meta ? state.meta.model : emptyDataModel(), model, { convertTypes: true, onUnconvertible: opts.onUnconvertible });
        return { ok: true, dryRun: true, currentVersion: state.meta ? state.meta.version : 0, report: buildMigrationReport(plan, state.previewProbed) };
    },
    async getRowCounts() { return {}; },
};
// The tools reach the store through require() at call time, so the stub is
// laid over the real module's exports (no module-system mock).
const realStore = Object.assign(require('../../stores/studioAppDataStore'), stubDataStore);

const { applyUpsertTable, applyRemoveTable } = require('./dataToolsTables');
const { renderDataBlock } = require('../builderPrompt');

function reset() {
    Object.assign(state, { meta: null, saveCalls: [], previewCalls: [], previewProbed: [], nextSave: null });
    return { userId: 'u1', appId: 'app_1', dataModel: null, dataModelVersion: 0, rowCounts: {}, datasetIds: [] };
}

async function tasks(wrap, statusType = 'text') {
    const r = await applyUpsertTable(wrap, { key: 'tasks', name: 'Tasks', fields: [{ key: 'title', type: 'text' }, { key: 'status', type: statusType }] });
    assert.ok(!r.error, JSON.stringify(r));
    return r;
}

test('a safe pair (text → number) saves with the conversion on and says so', async () => {
    const wrap = reset();
    const first = await tasks(wrap);
    const r = await applyUpsertTable(wrap, { tableId: first.tableId, fields: [{ key: 'title', type: 'text' }, { key: 'status', type: 'number' }] });
    assert.ok(!r.error, JSON.stringify(r));
    assert.deepStrictEqual(state.saveCalls.at(-1).saveOpts, { convertTypes: true, onUnconvertible: 'refuse' });
    assert.ok(r._hints.some((h) => /converts text → number on save/.test(h)));
    assert.strictEqual(wrap.dataModel.tables[0].fields[1].type, 'number');
});

test('integer → number: subtype null clears the inherited integer', async () => {
    const wrap = reset();
    const first = await applyUpsertTable(wrap, { key: 'lines', name: 'Lines', fields: [{ key: 'qty', type: 'number', subtype: 'integer' }] });
    const kept = await applyUpsertTable(wrap, { tableId: first.tableId, fields: [{ key: 'qty', type: 'number' }] });
    assert.strictEqual(wrap.dataModel.tables[0].fields[0].subtype, 'integer', 'leaving subtype out keeps it');
    assert.ok(!(kept._hints || []).some((h) => /converts/.test(h)));
    const r = await applyUpsertTable(wrap, { tableId: first.tableId, fields: [{ key: 'qty', type: 'number', subtype: null }] });
    assert.ok(r._hints.some((h) => /converts integer → number/.test(h)), JSON.stringify(r));
    assert.strictEqual(wrap.dataModel.tables[0].fields[0].subtype, undefined);
});

test('dryRun answers the conversion counts and persists nothing', async () => {
    const wrap = reset();
    const first = await tasks(wrap);
    const saves = state.saveCalls.length;
    state.previewProbed = [{ opIndex: 0, n: 7, bad: 2, samples: ['later', 'weird'] }];
    const r = await applyUpsertTable(wrap, {
        tableId: first.tableId, dryRun: true,
        fields: [{ key: 'title', type: 'text' }, { key: 'status', type: 'select', options: ['todo', 'done'] }],
    });
    assert.strictEqual(r.dryRun, true);
    assert.strictEqual(r.saved, false);
    assert.deepStrictEqual(r.converted.map((c) => [c.field, c.from, c.to, c.unconvertible, c.samples]), [['status', 'text', 'select', 2, ['later', 'weird']]]);
    assert.match(r._fixHint, /onUnconvertible:"clear"/);
    assert.strictEqual(state.saveCalls.length, saves, 'a dry run saves nothing');
    assert.strictEqual(wrap.dataModelVersion, 1, 'the draft keeps its version');
    assert.strictEqual(wrap.dataModel.tables[0].fields[1].type, 'text', 'the draft keeps its model');
});

test('a refused conversion names onUnconvertible; a failed recompute is a fixed sentence; clear is passed on', async () => {
    const wrap = reset();
    const first = await tasks(wrap);
    const toSelect = { tableId: first.tableId, fields: [{ key: 'title', type: 'text' }, { key: 'status', type: 'select', options: ['todo'] }] };
    state.nextSave = { ok: false, conversionRefused: true, conversions: [{ table: 'tasks', field: 'status', from: 'text', to: 'select', rows: 4, unconvertible: 3, action: 'refuse' }] };
    const refused = await applyUpsertTable(wrap, toSelect);
    assert.match(refused.error, /3 value\(s\) in tasks\.status cannot convert from text to select/);
    assert.match(refused._fixHint, /onUnconvertible:"clear"/);
    assert.strictEqual(wrap.dataModel.tables[0].fields[1].type, 'text', 'nothing adopted');
    const { dataModelPersistError } = require('./dataToolsShared');
    const forBuilder = dataModelPersistError({ conversionRefused: true, conversions: [], forBuilder: true });
    assert.doesNotMatch(forBuilder._fixHint, /app_update_records/, 'a builder writes no rows, so the hint does not offer it');
    assert.match(forBuilder._fixHint, /onUnconvertible:"clear".*waits for the owner/);

    state.nextSave = { ok: false, migrationFailed: true, failure: { kind: 'recompute', table: 'tasks', field: 'total', reason: 'division_by_zero', message: 'The expression divides by zero for at least one row.' } };
    const failed = await applyUpsertTable(wrap, toSelect);
    assert.match(failed.error, /tasks\.total could not be recomputed\. The expression divides by zero/);
    assert.match(failed._fixHint, /NULLIF/);

    const cleared = await applyUpsertTable(wrap, { ...toSelect, onUnconvertible: 'clear' });
    assert.ok(!cleared.error, JSON.stringify(cleared));
    assert.deepStrictEqual(state.saveCalls.at(-1).saveOpts, { convertTypes: true, onUnconvertible: 'clear' });
});

test('a database error never reaches the caller verbatim; a store refusal (4xx) does', async () => {
    const wrap = reset();
    const first = await tasks(wrap);
    const original = realStore.saveDataModel;
    realStore.saveDataModel = async () => { throw Object.assign(new Error('value "secret row" violates check'), { code: '23514' }); };
    const hidden = await applyUpsertTable(wrap, { tableId: first.tableId, fields: [{ key: 'title', type: 'text' }] });
    assert.doesNotMatch(hidden.error, /secret row/);
    realStore.saveDataModel = async () => { throw Object.assign(new Error('This data model change is not additive'), { status: 409 }); };
    const shown = await applyUpsertTable(wrap, { tableId: first.tableId, fields: [{ key: 'title', type: 'text' }] });
    assert.match(shown.error, /not additive/);
    realStore.saveDataModel = original;
});

test('app_get_data_model shows whether a computed field is stored and its expr; the per-turn block does not', async () => {
    const wrap = reset();
    const r = await applyUpsertTable(wrap, {
        key: 'lines', name: 'Lines',
        fields: [
            { key: 'qty', type: 'number' },
            { key: 'dbl', type: 'computed', computed: { expr: 'qty * 2', type: 'number', stored: true } },
            { key: 'label', type: 'computed', computed: { expr: "'x'" } },
            // Names a field listed after it: checked against the whole field list.
            { key: 'twice', type: 'computed', computed: { expr: 'later * 2' } },
            { key: 'legacy', type: 'computed', computed: { expr: 'iif(qty > 1, 1, 0)' } },
            { key: 'later', type: 'number' },
        ],
    });
    assert.ok(r._hints.some((h) => /"label" is a read-time computed field: it is worked out on every read/.test(h)));
    assert.ok(r._hints.some((h) => /"twice" is a read-time computed field: it is worked out on every read/.test(h)));
    assert.ok(r._hints.some((h) => /"legacy" is a read-time computed field and reads empty: function iif\(\) is not available on both database engines/.test(h)));
    const withIds = renderDataBlock(wrap.dataModel, [], {}, null, { fieldIds: true });
    assert.match(withIds, /dbl computed id=fld_[a-z0-9]+ \(read-only\) stored returns=number expr="qty \* 2"/);
    assert.match(withIds, /label computed id=fld_[a-z0-9]+ \(read-only\) read-time \(evaluated on read, not filterable or sortable\) expr="'x'"/);
    // Only what the compiler evaluates is called evaluated: the rest keeps the old warning, with why.
    assert.match(withIds, /legacy computed id=fld_[a-z0-9]+ \(read-only\) read-time \(not evaluated, reads empty: function iif\(\) is not available on both database engines/);
    const perTurn = renderDataBlock(wrap.dataModel, [], {});
    assert.match(perTurn, /^ {4}dbl computed \(read-only\)$/m, 'the per-turn block is unchanged');
    assert.match(perTurn, /^ {4}label computed \(read-only\)$/m);
});

test('field rules: a valid rule is stored as given, a bad one is refused with the validator sentence', async () => {
    const wrap = reset();
    const r = await applyUpsertTable(wrap, { key: 'orders', name: 'Orders', fields: [
        { key: 'qty', type: 'number', validation: { min: 1, max: 10 } },
        { key: 'placed_on', type: 'date', dynamicDefault: 'today' },
    ] });
    assert.ok(!r.error, JSON.stringify(r));
    const [qty, placed] = wrap.dataModel.tables[0].fields;
    assert.deepStrictEqual(qty.validation, { min: 1, max: 10 });
    assert.strictEqual(placed.dynamicDefault, 'today');
    // app_get_data_model shows them; the per-turn block stays as it was.
    const full = renderDataBlock(wrap.dataModel, [], {}, null, { fieldIds: true });
    assert.match(full, /qty number id=fld_\w+ validation=\{"min":1,"max":10\}/);
    assert.match(full, /placed_on date id=fld_\w+ dynamicDefault=today/);
    assert.doesNotMatch(renderDataBlock(wrap.dataModel, [], {}), /validation=|dynamicDefault=/);
    const bad = await applyUpsertTable(wrap, { tableId: r.tableId, fields: [{ key: 'qty', type: 'number', validation: { pattern: '^x' } }, { key: 'placed_on', type: 'date' }] });
    assert.ok(bad.error, 'refused');
    assert.ok(bad.errors.some((e) => /validation\.pattern does not apply to a number field/.test(e)), JSON.stringify(bad.errors));
});

test('schema-3 fields: autonumber is made unique, format and display are stored and shown, a bad one is refused', async () => {
    const wrap = reset();
    const r = await applyUpsertTable(wrap, { key: 'orders', name: 'Orders', fields: [
        { key: 'no', type: 'autonumber' },
        { key: 'mail', type: 'text', format: 'email' },
        { key: 'price', type: 'number', display: { currency: 'EUR', decimals: 2 } },
        { key: 'meta', type: 'json' },
        { key: 'owner', type: 'user', dynamicDefault: 'currentUser.id' },
    ] });
    assert.ok(!r.error, JSON.stringify(r));
    const [no, mail, price] = wrap.dataModel.tables[0].fields;
    assert.deepStrictEqual([no.unique, no.required], [true, false]);
    assert.strictEqual(mail.format, 'email');
    assert.deepStrictEqual(price.display, { currency: 'EUR', decimals: 2 });
    const full = renderDataBlock(wrap.dataModel, [], {}, null, { fieldIds: true });
    assert.match(full, /mail text id=fld_\w+ format=email/);
    assert.match(full, /price number id=fld_\w+ display=\{"currency":"EUR","decimals":2\}/);
    assert.doesNotMatch(renderDataBlock(wrap.dataModel, [], {}), /format=|display=/, 'the per-turn block stays as it was');
    const bad = await applyUpsertTable(wrap, { tableId: r.tableId, fields: [{ key: 'mail', type: 'number', format: 'email' }] });
    assert.ok(bad.errors.some((e) => /format applies to a text field/.test(e)), JSON.stringify(bad));
});

test('the tool schema takes the late field types in its enum; the field options come from app_inspect_catalog', () => {
    const { TOOL_SCHEMAS_PART_2 } = require('./schemasPart2');
    const upsert = TOOL_SCHEMAS_PART_2.find((s) => s.function.name === 'app_upsert_table');
    assert.ok(upsert, 'app_upsert_table is in part 2');
    const items = upsert.function.parameters.properties.fields.items.properties;
    assert.ok(items.type.enum.includes('autonumber') && items.type.enum.includes('json') && items.type.enum.includes('user'));
    // The options are no schema properties (that would move the pinned bytes): the schema stays
    // open and the handler reads them (the test above writes all four through it).
    for (const key of ['validation', 'dynamicDefault', 'format', 'display']) assert.equal(items[key], undefined, key);
});

test('access.rowFilters takes a rule per operation and a list of the viewer, kept as given', async () => {
    const wrap = reset();
    const rule = { read: 'record.status in viewer.groups || record.title == viewer.email', update: 'record.status in viewer.groups' };
    const r = await applyUpsertTable(wrap, {
        key: 'tasks', name: 'Tasks', fields: [{ key: 'title', type: 'text' }, { key: 'status', type: 'text' }],
        access: { default: 'role', roles: { staff: { read: 'all', update: 'all', delete: 'all' } }, rowFilters: { staff: rule } },
    });
    assert.ok(!r.error, JSON.stringify(r));
    assert.deepStrictEqual(wrap.dataModel.tables[0].access.rowFilters.staff, rule);
    assert.ok(!r._hints, 'nothing to remark on');
});

test('a malformed per-operation rule is refused with the operation it is under', async () => {
    const wrap = reset();
    const r = await applyUpsertTable(wrap, {
        key: 'tasks', name: 'Tasks', fields: [{ key: 'title', type: 'text' }, { key: 'amount', type: 'number' }],
        access: { default: 'role', roles: { staff: { read: 'all' } }, rowFilters: { staff: { read: 'record.amount in viewer.groups', write: 'record.title == "x"' } } },
    });
    assert.match(String(r.error), /rowFilters/);
    assert.ok(r.errors.some((e) => /role "staff": read: field "amount" cannot be tested with "in"/.test(e)), JSON.stringify(r.errors));
    assert.ok(r.errors.some((e) => /"write" is not a row rule operation/.test(e)), JSON.stringify(r.errors));
    assert.match(r._fixHint, /record\.<text field> in viewer\.groups/);
    assert.strictEqual(state.saveCalls.length, 0);
});

test('viewer.organizationId saves, with the recommendation for viewer.orgId as a hint', async () => {
    const wrap = reset();
    const r = await applyUpsertTable(wrap, {
        key: 'tasks', name: 'Tasks', fields: [{ key: 'title', type: 'text' }],
        access: { default: 'role', roles: { staff: { read: 'all' } }, rowFilters: { staff: 'record.org_id == viewer.organizationId' } },
    });
    assert.ok(!r.error, JSON.stringify(r));
    assert.ok(r._hints.some((h) => /role "staff": viewer\.organizationId .* use viewer\.orgId in a new rule/.test(h)), JSON.stringify(r._hints));
    assert.strictEqual(state.saveCalls.length, 1);
});

const PRICE_FIELDS = [
    { key: 'sku', type: 'text', indexed: true },
    { key: 'description', type: 'text', fulltext: true },
    { key: 'brand', type: 'text' },
    { key: 'price', type: 'number' },
];
const bare = (fields) => fields.map(({ key, type }) => ({ key, type }));

test('indexed and fulltext: given is stored, absent keeps it, null clears it; table indexes are stored by field id', async () => {
    const wrap = reset();
    const r = await applyUpsertTable(wrap, { key: 'price_list', name: 'Price list', fields: PRICE_FIELDS, indexes: [{ fields: ['brand', 'price'] }] });
    assert.ok(!r.error, JSON.stringify(r));
    const table = () => wrap.dataModel.tables[0];
    const by = (key) => table().fields.find((f) => f.key === key);
    assert.deepStrictEqual([by('sku').indexed, by('description').fulltext, by('brand').indexed, by('brand').fulltext], [true, true, undefined, undefined]);
    assert.deepStrictEqual(table().indexes, [{ fields: [by('brand').id, by('price').id] }], 'a key in the call, the field id in the model');

    // app_get_data_model shows the options and the indexes by key; the per-turn block stays as it was.
    const full = renderDataBlock(wrap.dataModel, [], {}, null, { fieldIds: true });
    assert.match(full, /table tbl_\w+ "Price list" key=price_list access=app indexes=\[brand\+price\]/);
    assert.match(full, /sku text id=fld_\w+ indexed$/m);
    assert.match(full, /description text id=fld_\w+ fulltext$/m);
    assert.doesNotMatch(renderDataBlock(wrap.dataModel, [], {}), /indexed|fulltext|indexes=/);

    // A call that says nothing about them changes nothing.
    await applyUpsertTable(wrap, { tableId: r.tableId, fields: bare(PRICE_FIELDS) });
    assert.deepStrictEqual([by('sku').indexed, by('description').fulltext, table().indexes.length], [true, true, 1]);

    // null clears; a field that can no longer carry the option loses it without being asked.
    const next = await applyUpsertTable(wrap, { tableId: r.tableId, fields: [
        { key: 'sku', type: 'text', indexed: null },
        { key: 'description', type: 'number' },
        { key: 'brand', type: 'text' }, { key: 'price', type: 'number' },
    ] });
    assert.ok(!next.error, JSON.stringify(next));
    assert.deepStrictEqual([by('sku').indexed, by('description').fulltext], [undefined, undefined]);

    // An option the call itself gives where it cannot stand is refused by the validator.
    const bad = await applyUpsertTable(wrap, { tableId: r.tableId, fields: [...bare(PRICE_FIELDS).slice(0, 3), { key: 'price', type: 'number', fulltext: true }] });
    assert.ok(bad.errors.some((e) => /fulltext: word search is for a text or richtext field, not a number field/.test(e)), JSON.stringify(bad));
});

test('a mistyped index column is refused; an index that names a removed field loses it, and the result says so', async () => {
    const wrap = reset();
    const r = await applyUpsertTable(wrap, { key: 'price_list', name: 'Price list', fields: bare(PRICE_FIELDS), indexes: [{ fields: ['brand', 'price'] }, { fields: ['brand'] }] });
    assert.ok(!r.error, JSON.stringify(r));
    const typo = await applyUpsertTable(wrap, { tableId: r.tableId, fields: bare(PRICE_FIELDS), indexes: [{ fields: ['brandd'] }] });
    assert.match(typo.error, /indexes names "brandd", which is no field of "price_list"/);
    assert.match(typo._fixHint, /sku, description, brand, price/);

    const removed = await applyUpsertTable(wrap, { tableId: r.tableId, fields: bare(PRICE_FIELDS).filter((f) => f.key !== 'brand') });
    assert.ok(!removed.error, JSON.stringify(removed));
    const table = wrap.dataModel.tables[0];
    assert.deepStrictEqual(table.indexes, [{ fields: [table.fields.find((f) => f.key === 'price').id] }]);
    assert.ok(removed._hints.some((h) => /Removed field\(s\) brand were part of an index/.test(h)), JSON.stringify(removed._hints));
});

test('a dry run and a save list the index builds, and say how a stored computed field is kept', async () => {
    const wrap = reset();
    const first = await applyUpsertTable(wrap, { key: 'price_list', name: 'Price list', fields: bare(PRICE_FIELDS) });
    const withOptions = [
        ...PRICE_FIELDS.slice(0, 3), { key: 'price', type: 'number' },
        { key: 'price_incl', type: 'computed', computed: { expr: 'price * 1.21', type: 'number', stored: true } },
    ];
    state.previewProbed = [0, 1, 2].map((opIndex) => ({ opIndex, n: 120000, bad: 0 }));
    const dry = await applyUpsertTable(wrap, { tableId: first.tableId, dryRun: true, fields: withOptions });
    assert.strictEqual(dry.dryRun, true);
    assert.deepStrictEqual(dry.indexed.map((e) => [e.kind, e.fields, e.rows]), [['index', ['sku'], 120000], ['fulltext', ['description'], 120000]]);
    const [computed] = dry.recomputed;
    assert.ok(['stored', 'virtual'].includes(computed.storage));
    assert.strictEqual(computed.note, computed.storage === 'virtual' ? 'computed on read on this engine' : undefined);
    assert.match(dry.migration, /price_list: index on sku, built over 120000 row\(s\)/);
    assert.match(dry.migration, /price_list: word-search index on description, built over 120000 row\(s\)/);

    const { buildMigrationReport } = require('../../stores/studioAppData/migrationPreview.mts');
    const { planMigration } = require('../dataModel');
    const original = realStore.saveDataModel;
    realStore.saveDataModel = async (appId, ownerId, model) => {
        const report = buildMigrationReport(planMigration(state.meta.model, model, { dialect: 'sqlite' }), []);
        state.meta = { model: clone(model), version: state.meta.version + 1 };
        return { ok: true, version: state.meta.version, report };
    };
    const saved = await applyUpsertTable(wrap, { tableId: first.tableId, fields: withOptions });
    realStore.saveDataModel = original;
    assert.ok(!saved.error, JSON.stringify(saved));
    assert.deepStrictEqual(saved.indexed.map((e) => e.kind), ['index', 'fulltext']);
    assert.deepStrictEqual([saved.recomputed[0].field, saved.recomputed[0].storage, saved.recomputed[0].note], ['price_incl', 'virtual', 'computed on read on this engine']);
});

test('a refused statement outside any step still says which kind of refusal, never the database text', async () => {
    const wrap = reset();
    const first = await tasks(wrap);
    const original = realStore.saveDataModel;
    realStore.saveDataModel = async () => {
        throw Object.assign(new Error('cannot drop column status of table tasks because other objects depend on it: "secret row"'), { code: '2BP01' });
    };
    const refused = await applyUpsertTable(wrap, { tableId: first.tableId, fields: [{ key: 'title', type: 'text' }] });
    realStore.saveDataModel = original;
    assert.match(refused.error, /the database refused the change \(dependent_computed, code 2BP01\)/);
    assert.match(refused.error, /A stored computed field still reads this column/);
    assert.deepStrictEqual([refused.reason, refused.code], ['dependent_computed', '2BP01']);
    assert.doesNotMatch(JSON.stringify(refused), /secret row|other objects/);

    state.nextSave = { ok: false, migrationFailed: true, failure: {
        kind: 'drop', table: 'tasks', field: 'status', reason: 'dependent_computed',
        message: 'A stored computed field still reads this column, so the database will not change or drop it.', dependents: ['total'],
    } };
    const named = await applyUpsertTable(wrap, { tableId: first.tableId, fields: [{ key: 'title', type: 'text' }] });
    assert.match(named.error, /tasks\.status could not be removed\. A stored computed field still reads this column.* The stored computed field\(s\) "total" read it\./);
    assert.match(named._fixHint, /failure\.dependents/);
});

test('app_remove_table refuses the raw table of a source on every path (MCP included), by the table\'s name, and saves nothing', async () => {
    const wrap = reset();
    const { tableId } = await tasks(wrap);
    wrap.dataModel.connectors = [{ id: 'conn_csv', kind: 'file', name: 'Orders export', load: { target: tableId } }];
    const saves = state.saveCalls.length;
    const refused = await applyRemoveTable(wrap, { tableId });
    assert.match(refused.error, /^Not removed: the table "Tasks" is the raw table of the source "Orders export".*Data → Sources/);
    assert.strictEqual(wrap.dataModel.tables.length, 1, 'nothing removed');
    assert.strictEqual(state.saveCalls.length, saves, 'nothing saved');
});
