'use strict';

/**
 * The register of personal data (personalRegister.mts) on the real data model save on PGlite:
 *
 *   the register  lists a column a person marked, a column personal by its name, and a model table's
 *                 column that inherits the mark, with where it comes from, who reads it and where it travels
 *   the scan      proposes a column nobody decided about whose values hold people, never a value
 *   a decision    "personal" and "not personal" are saved through the source's settings (the subject fields,
 *                 and `notPersonal`), survive a reload of the model, and stop the scan from proposing the column;
 *                 a column personal by its name can be declared not personal, and that travels to what is made from it
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/privacy/personalRegister.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { pgliteModelGuard } = require('../../../testUtils/pgliteModelGuard');
// A change of the subject fields is warehouse work (saveGate.mts): the real gate runs, with the
// warehouse on and the app on the pg engine, the two facts it would read from the core database.
const cycle = require('../../../stores/studioAppData/cycleDeps');
const { warehouseSaveRefusal } = require('../saveGate.mts');
const gateOn = { availability: async () => ({ ok: true }), appEngine: async () => 'pg', serverEngine: () => 'pg' };
const { wizardSettings } = require('../wizard.mts');
const { settingsWorld } = require('../warehouseTools.testkit.js');
const { personalRegister, scanTable, decideColumn } = require('./personalRegister.mts');

const OWNER = 'owner-pr';
const app = { id: 'pr1', userId: OWNER, organizationId: null };
const RAW = {
    id: 'tbl_pr0001', key: 'visits_raw', name: 'Visits', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} }, subjectFields: ['customer_no'],
    fields: [
        { id: 'fld_pr0001', key: 'ext_id', name: 'Key', type: 'text' },
        { id: 'fld_pr0002', key: 'customer_no', name: 'Customer no.', type: 'text' },
        { id: 'fld_pr0003', key: 'email', name: 'E-mail', type: 'text' },
        { id: 'fld_pr0004', key: 'remark', name: 'Remark', type: 'text' },
        { id: 'fld_pr0005', key: 'region', name: 'Region', type: 'text' },
    ],
};
const SOURCE = { id: 'conn_pr001', name: 'Visits', kind: 'rest', url: 'https://api.example.test/visits', load: { target: RAW.id, strategy: 'full', key: ['ext_id'] } };
const MODEL_TABLE = {
    id: 'tbl_prm001', key: 'visits', name: 'Visit list', layer: 'model', recipe: { steps: [{ from: RAW.id }] },
    fields: [{ id: 'fld_prm001', key: 'customer_no', type: 'text' }, { id: 'fld_prm002', key: 'region', type: 'text' }],
    access: { default: 'role', roles: { staff: { read: 'all' } }, rowFilters: {} },
};

const kit = pgliteModelGuard();
const { world, saved, wizardDeps: wizDeps } = settingsWorld(kit, app.id, OWNER);
const audits = [];
const deps = {
    getModel: async () => (await saved()).model,
    read: (_app, sql) => kit.inSchema(app.id, sql),
    scan: world.deps.scan,
    saveSettings: (a, sourceId, s) => wizardSettings(a, sourceId, s, wizDeps),
    audit: async (event, _t, _u, details) => { audits.push({ event, details }); },
};
const tableOf = async () => (await saved()).model.tables.find((t) => t.id === RAW.id);

before(async () => {
    await kit.init();
    cycle.deps.dataModel = { ...cycle.deps.dataModel, warehouseSaveRefusal: (ctx) => warehouseSaveRefusal(ctx, gateOn) };
    await kit.app(app.id, OWNER, { modelVersion: 2, roles: [{ key: 'staff' }], tables: [RAW, MODEL_TABLE], connectors: [SOURCE] });
    const values = Array.from({ length: 8 }, (_, i) => `('r${i}', 'k${i}', 'C${i}', 'p${i}@example.test', 'Call Person Number${i} back', 'North', 'k${i}', 'h${i}', 1)`).join(', ');
    await kit.inSchema(app.id, `INSERT INTO visits_raw (id, ext_id, customer_no, email, remark, region, _bf_key, _bf_hash, _bf_run) VALUES ${values}`);
});
after(() => kit.close());

test('the register says why each column is personal, who reads it and where it travels', async () => {
    const reg = personalRegister((await saved()).model);
    const at = (table, column) => reg.columns.find((c) => c.tableId === table && c.column === column);
    const marked = at(RAW.id, 'customer_no');
    assert.deepEqual([marked.origin, marked.retention, marked.travelsTo], ['marked', 'with_source', ['Visit list']]);
    assert.deepEqual(marked.seenBy, [], 'loaded data is read by the owner alone');
    assert.equal(at(RAW.id, 'email').origin, 'name');
    assert.equal(at(RAW.id, 'remark'), undefined, 'nobody marked it, and its name says nothing');
    const inherited = at(MODEL_TABLE.id, 'customer_no');
    assert.deepEqual([inherited.origin, inherited.retention, inherited.seenBy], ['inherited', 'until_refresh', ['staff']]);
    assert.deepEqual(inherited.from, [{ table: 'Visits', column: 'Customer no.' }]);
    assert.equal(reg.tables.find((t) => t.tableId === RAW.id).sourceId, SOURCE.id);
});

test('the scan proposes the column whose values hold people, and only that one; never a value', async () => {
    const answer = await scanTable(app, RAW.id, deps);
    assert.equal(answer.sampled, 8);
    assert.deepEqual(answer.proposals.map((p) => p.column), ['remark']);
    assert.ok(!JSON.stringify(answer).includes('Number'), 'kinds and counts, never a value');
});

test('without the guard the scan says which columns it could not read, and still proposes a column of e-mail addresses', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ ext_id: `k${i}`, remark: `p${i}@example.test`, region: 'North' }));
    const answer = await scanTable(app, RAW.id, { ...deps, scan: async () => null, read: async () => rows });
    assert.deepEqual(answer.proposals.map((p) => [p.column, p.kind, p.confidence]), [['remark', 'email', 'pattern']]);
    assert.deepEqual([...answer.unchecked].sort(), ['ext_id', 'region', 'remark'], 'no guard: no column was read by its values');
    assert.ok(!JSON.stringify(answer).includes('example.test'), 'kinds and counts, never a value');
});

test('"personal" is saved as a subject field and survives a reload; "not personal" stops the proposal', async () => {
    await decideColumn(app, { tableId: RAW.id, column: 'remark', decision: 'personal' }, OWNER, deps);
    assert.deepEqual((await tableOf()).subjectFields, ['customer_no', 'remark']);
    assert.equal(personalRegister((await saved()).model).columns.find((c) => c.column === 'remark' && c.tableId === RAW.id).origin, 'marked');
    await decideColumn(app, { tableId: RAW.id, column: 'remark', decision: 'not_personal' }, OWNER, deps);
    const table = await tableOf();
    assert.deepEqual([table.subjectFields, table.notPersonal], [['customer_no'], ['remark']]);
    assert.deepEqual((await scanTable(app, RAW.id, deps)).proposals, [], 'a column decided about is not proposed again');
    assert.deepEqual(audits.map((a) => a.details), [
        { tableId: RAW.id, column: 'remark', decision: 'personal' },
        { tableId: RAW.id, column: 'remark', decision: 'not_personal' },
    ]);
});

test('marking a column personal again takes it off the not-personal list; a column personal by its name can be declared not personal', async () => {
    await decideColumn(app, { tableId: RAW.id, column: 'remark', decision: 'personal' }, OWNER, deps);
    const table = await tableOf();
    assert.deepEqual([table.subjectFields, table.notPersonal], [['customer_no', 'remark'], []]);
    // A name can be wrong: the decision overrules it here, and in what is made from the column.
    await decideColumn(app, { tableId: RAW.id, column: 'email', decision: 'not_personal' }, OWNER, deps);
    const model = (await saved()).model;
    assert.equal(personalRegister(model).columns.find((c) => c.tableId === RAW.id && c.column === 'email'), undefined);
    const { personalFieldsOf } = require('../personalKeys.mts');
    const copy = { id: 'tbl_prm002', key: 'mails', layer: 'model', recipe: { steps: [{ from: RAW.id }] }, fields: [{ id: 'fld_prm003', key: 'email', type: 'text' }] };
    assert.equal(personalFieldsOf({ ...model, tables: [...model.tables, copy] }, copy).email, undefined, 'the decision travels to a column made from it');
    assert.equal(personalFieldsOf({ tables: [copy] }, copy).email, 'email', 'without the decision the name still says personal');
    await assert.rejects(decideColumn(app, { tableId: RAW.id, column: 'nope', decision: 'personal' }, OWNER, deps), (e) => e.status === 404);
    await assert.rejects(decideColumn(app, { tableId: MODEL_TABLE.id, column: 'region', decision: 'personal' }, OWNER, deps), (e) => e.status === 404, 'a model table inherits; decisions are taken on loaded data');
});
