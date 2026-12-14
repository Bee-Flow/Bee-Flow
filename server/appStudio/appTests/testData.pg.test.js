'use strict';

/**
 * The test data of an app on a real Postgres (PGlite behind db.js, the per-app Postgres engine):
 * written and read back per table and as personas, refused with a sentence above
 * STUDIO_APP_TEST_FIXTURE_ROWS, proposed as edge rows from the data model without being saved,
 * and erased: after a person is erased by their value, it is in no test data, no test or kept
 * revision of one, no kept report and no logged test run, and in no seed copy of the test twin (the
 * twin goes with its copies and is seeded again from what is left).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appTests/testData.pg.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { close } = usePglitePool();

const OWNER = 'u-data-owner';
const ORG = 'org-data';
const lit = (value) => ({ kind: 'static', value });

const PEOPLE = {
    id: 'tbl_people', key: 'people', name: 'People',
    fields: [
        { id: 'fld_name', key: 'full_name', name: 'Name', type: 'text', required: true },
        { id: 'fld_kind', key: 'kind', name: 'Kind', type: 'select', options: ['lead', 'client'] },
        { id: 'fld_score', key: 'score', name: 'Score', type: 'number' },
    ],
    access: { default: 'app', roles: {}, rowFilters: {} },
};
const MODEL = { modelVersion: 1, tables: [PEOPLE], roles: [{ key: 'sales', label: 'Sales' }], roleMapping: { default: 'app', byGroup: {} } };
const DEF = {
    schemaVersion: 3, meta: {}, theme: {}, homeScreenId: 's1', screens: [{ id: 's1', name: 'Home', sections: [] }],
    actions: { act_add: { kind: 'sequence', name: 'Add', steps: [{ kind: 'create_record', tableId: 'tbl_people', values: { full_name: lit('New') } }] } },
};

let appId;
let data;
let twinMod;
let runner;

const write = (input) => data.writeTestData(appId, OWNER, input, runner.defaultTestDeps());

before(async () => {
    await require('../../stores/userStore').initDB();
    const appStore = require('../../stores/studioAppStore');
    const dataStore = require('../../stores/studioAppDataStore');
    await appStore.initDB();
    await dataStore.initDB();
    data = require('./testData.mts');
    runner = require('./runTests.mts');
    twinMod = require('../goLive/twin.mts');
    const app = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Data app' });
    appId = app.id;
    assert.ok((await appStore.saveDefinition(appId, OWNER, DEF))?.ok);
    assert.ok((await dataStore.saveDataModel(appId, OWNER, MODEL)).ok);
}, { timeout: 180_000 });
after(close);

test('test data is written per table and as personas, and read back with the fields and the roles', async () => {
    const out = await write({ tables: { people: [{ $key: 'p1', full_name: 'Anna Jansen', kind: 'lead' }] }, personas: [{ key: 'rep', role: 'sales' }] });
    assert.equal(out.ok, true, JSON.stringify(out));
    const people = out.tables.find((t) => t.id === 'tbl_people');
    assert.deepEqual(people.rows, [{ $key: 'p1', full_name: 'Anna Jansen', kind: 'lead' }]);
    assert.deepEqual(people.fields.map((f) => f.key), ['full_name', 'kind', 'score']);
    assert.deepEqual(out.personas, [{ key: 'rep', role: 'sales' }]);
    const byKey = Object.fromEntries(out.roles.map((role) => [role['key'], role]));
    assert.deepEqual(byKey.sales, { key: 'sales', name: 'Sales' });
    assert.deepEqual(byKey.app, { key: 'app', name: '', everyone: true }, 'everyone who opens the app: the screen names it');
    const bad = await write({ tables: { people: [{ full_name: 'X', colour: 'red' }] } });
    assert.match(bad.error, /has no field "colour"/);
    assert.equal(bad.key, 'studio_tests.err_data_field');
    const role = await write({ personas: [{ key: 'boss', role: 'owner' }] });
    assert.match(role.error, /role the app does not have|cannot be the owner/);
});

test('test data above STUDIO_APP_TEST_FIXTURE_ROWS is refused with a sentence that names the limit', async (t) => {
    process.env.STUDIO_APP_TEST_FIXTURE_ROWS = '3';
    t.after(() => { delete process.env.STUDIO_APP_TEST_FIXTURE_ROWS; });
    const four = [1, 2, 3, 4].map((n) => ({ full_name: `Person ${n}` }));
    const refused = await write({ tables: { people: four } });
    assert.equal(refused.status, 413);
    assert.match(refused.error, /at most 3 \(STUDIO_APP_TEST_FIXTURE_ROWS\)/);
    const three = await write({ tables: { people: four.slice(0, 3) } });
    assert.equal(three.ok, true, 'replacing the table\'s rows counts the new rows, not the old ones on top');
});

test('the row limit counts the rows already there, also on an import', async (t) => {
    await write({ tables: { people: [{ full_name: 'One' }, { full_name: 'Two' }] } });
    process.env.STUDIO_APP_TEST_FIXTURE_ROWS = '3';
    t.after(() => { delete process.env.STUDIO_APP_TEST_FIXTURE_ROWS; });
    const { installTestData } = require('./testDataPart.mts');
    const installed = await installTestData(appId, [{ set: 'other', part: 'rows', table: 'tbl_people', data: [{ full_name: 'Three' }, { full_name: 'Four' }] }], OWNER, DEF);
    assert.equal(installed.added, 0, 'two rows already there and two more is above three');
    assert.match(installed.warnings.join(' '), /STUDIO_APP_TEST_FIXTURE_ROWS/);
});

test('one table of test data above STUDIO_APP_TEST_FIXTURE_PART_BYTES is refused with a sentence', async (t) => {
    process.env.STUDIO_APP_TEST_FIXTURE_PART_BYTES = '200';
    t.after(() => { delete process.env.STUDIO_APP_TEST_FIXTURE_PART_BYTES; });
    const refused = await write({ tables: { people: [{ full_name: 'x'.repeat(300) }] } });
    assert.equal(refused.status, 413);
    assert.equal(refused.key, 'studio_tests.err_data_part_bytes');
    assert.match(refused.error, /STUDIO_APP_TEST_FIXTURE_PART_BYTES/);
});

test('edge rows are proposed from the field types, never saved', async () => {
    const before = await data.readTestData(appId, OWNER, undefined, runner.defaultTestDeps());
    const out = await data.proposeTestData(appId, OWNER, { tables: ['people'] }, runner.defaultTestDeps());
    const people = out.tables[0];
    assert.equal(out.saved, false);
    assert.ok(people.edgeRows.length >= 3);
    assert.ok(people.edgeRows.every((r) => r.full_name !== null && r.full_name !== ''), 'a required field is never empty');
    assert.deepEqual([...new Set(people.edgeRows.map((r) => r.kind))].sort((a, b) => String(a).localeCompare(String(b))), ['client', 'lead', null].sort((a, b) => String(a).localeCompare(String(b))), 'every choice, and empty');
    assert.deepEqual((await data.readTestData(appId, OWNER, undefined, runner.defaultTestDeps())).tables, before.tables);
});

test('erasing a person by their value takes it out of the test data, the tests and their revisions, the kept reports and the run log of tests', async () => {
    const ANNA = 'anna.jansen@example.org';
    await write({ tables: { people: [{ $key: 'p1', full_name: ANNA }, { $key: 'p2', full_name: 'Bram Visser' }] }, personas: [{ key: 'rep', role: 'sales', attrs: { email: 'Anna.Jansen@example.org' } }] });
    const saved = await runner.upsertTest({ appId, kind: 'action', target: { actionId: 'act_add' }, name: 'adds', spec: { given: { people: [{ $key: 'g1', full_name: ANNA }] }, expect: [{ path: 'rows.people.count', op: 'eq', value: 4 }] } }, OWNER, runner.defaultTestDeps(), 'person');
    assert.ok(saved.ok, JSON.stringify(saved));
    // A second revision, so a kept revision holds the value too.
    assert.ok((await runner.upsertTest({ appId, kind: 'action', target: { actionId: 'act_add' }, name: 'adds', spec: { given: { people: [{ $key: 'g1', full_name: ANNA }] }, expect: [{ path: 'rows.people.count', op: 'gte', value: 4 }] } }, OWNER, runner.defaultTestDeps(), 'person')).ok);
    assert.equal((await runner.runTests({ appId, only: [saved.test.id] }, OWNER)).tests[0].status, 'passed');
    const twin = await twinMod.fixtureStore().twinOf(appId);
    const dbStore = require('../../stores/studioAppDbStore');
    assert.deepEqual((await dbStore.query(`twin:${appId}`, twin.twinId, 'SELECT full_name FROM "_bf_seed_people" ORDER BY full_name')).rows.map((r) => r.full_name), ['Bram Visser', ANNA], 'the seed copy holds the test data');
    // A kept report of the check and a logged test run that saw the value.
    const db = require('../../db');
    await db.run('INSERT INTO studio_app_golive_reports (id, app_id, fingerprint, tier, verdict, report) VALUES ($1, $2, $3, $4, $5, $6::jsonb)', ['rep_1', appId, 'fp', 'full', 'failed', JSON.stringify({ failures: [{ actual: ANNA, explain: `expected ${ANNA}` }] })]);
    await db.run(`INSERT INTO studio_app_action_runs (id, app_id, owner_user_id, action_id, origin, vars, error) VALUES ('run_t1', $1, $2, 'act_add', 'test', $3::jsonb, $4)`, [appId, OWNER, JSON.stringify({ who: ANNA, n: 1 }), `no row for ${ANNA}`]);
    await db.run(`INSERT INTO studio_app_action_run_steps (run_id, seq, path, kind, status, trace) VALUES ('run_t1', 1, 'steps[0]', 'set_variable', 'ok', $1::jsonb)`, [JSON.stringify({ read: [ANNA] })]);

    // Erase through the warehouse erase path, by the value in the subject field of a raw table.
    const { eraseFromTable } = require('../warehouse/warehouseService.mts');
    const raw = { ...PEOPLE, layer: 'raw', subjectFields: ['full_name'] };
    const deps = { getModel: async () => ({ ...MODEL, tables: [raw] }), transaction: async (_app, fn) => fn(async () => ({ rows: [], changes: 0 })), afterErase: async () => {}, audit: async () => {} };
    await eraseFromTable({ id: appId, userId: OWNER, organizationId: ORG }, 'tbl_people', { subject: ' ANNA.JANSEN@example.org ' }, OWNER, deps);

    const holds = (v) => JSON.stringify(v).toLowerCase().includes(ANNA);
    assert.equal(await twinMod.fixtureStore().twinOf(appId), null, 'the twin went with its seed copies');
    const parts = await twinMod.fixtureStore().listFixtures(appId);
    assert.ok(!holds(parts), 'not in the test data, nor in a persona');
    assert.deepEqual(parts.find((x) => x.tableId === 'tbl_people').data.map((r) => r.full_name), ['Bram Visser'], 'the row of the person goes');
    for (const sql of ['SELECT spec FROM studio_app_tests WHERE app_id = $1', 'SELECT spec FROM studio_app_test_revisions WHERE app_id = $1', 'SELECT report FROM studio_app_golive_reports WHERE app_id = $1', 'SELECT vars, error FROM studio_app_action_runs WHERE app_id = $1', "SELECT s.trace FROM studio_app_action_run_steps s JOIN studio_app_action_runs r ON r.id = s.run_id WHERE r.app_id = $1"]) {
        const { rows } = await db.run(sql, [appId]);
        assert.ok(rows.length > 0 && !holds(rows), `${sql}: ${JSON.stringify(rows).slice(0, 300)}`);
    }
    // The next run makes the twin again from what is left.
    await runner.runTests({ appId, only: [saved.test.id] }, OWNER);
    const again = await twinMod.fixtureStore().twinOf(appId);
    assert.deepEqual((await dbStore.query(`twin:${appId}`, again.twinId, 'SELECT full_name FROM "_bf_seed_people" ORDER BY full_name')).rows.map((r) => r.full_name), ['Bram Visser']);
});

test('the seed copies and the test data are in the erase register', () => {
    const { registeredCopies, phaseGateFindings } = require('../warehouse/erase.mts');
    const names = registeredCopies().map((c) => c.name);
    assert.ok(names.includes('seed_copies') && names.includes('test_data'), names.join(', '));
    assert.deepEqual(phaseGateFindings(['_bf_seed_people', '_bf_seed_h0123456789abcdef'], MODEL), [], 'every seed copy is claimed');
});

test('a template or Solution without tests leaves the test data home; with tests, personas travel without the organisation\'s group ids', async () => {
    const out = await write({ personas: [{ key: 'grouped', groups: ['grp-of-this-org'], attrs: { region: 'north' } }, { key: 'rep', role: 'sales' }] });
    assert.equal(out.ok, true, JSON.stringify(out));
    const { captureAppParts } = require('../appParts.mts');
    const without = await captureAppParts(appId, { tests: false });
    assert.equal('testData' in without.parts, false, 'no test data without the tests');
    const personasOf = (parts) => parts.testData.filter((it) => it.part === 'personas').flatMap((it) => it.data);
    const named = (list, name) => list.find((one) => one['key'] === name);
    const carried = personasOf((await captureAppParts(appId, { tests: true })).parts);
    assert.deepEqual(named(carried, 'grouped'), { key: 'grouped', attrs: { region: 'north' } });
    assert.deepEqual(named(carried, 'rep'), { key: 'rep', role: 'sales' });
    const own = personasOf((await captureAppParts(appId, { tests: true, keepGroups: true })).parts);
    assert.deepEqual(named(own, 'grouped').groups, ['grp-of-this-org'], 'a release to the Solution\'s own stages keeps them');
});
