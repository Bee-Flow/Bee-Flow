'use strict';

/**
 * The register of app parts (appParts.mts) and its first part, the tests (appTests/portable.mts):
 * what travels, what never does, and that an export carries the tests as they are now (never their
 * earlier revisions), and a template or a Solution only on the person's choice. The store on
 * PGlite; the rest pure.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appParts.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb } = require('../testUtils/pgliteDb');
const { makeTestStore } = require('../stores/studioApp/tests.mts');
// The studio-app store modules get their database through the barrel; loading it installs that.
require('../stores/studioAppStore');
const { APP_TESTS_DDL } = require('../stores/studioApp/schema');
const { PART_KEYS, captureAppParts, pickParts, sanitizeAppParts } = require('./appParts.mts');
const { captureTests, sanitizeTests, installTests } = require('./appTests/portable.mts');
const { emptyDefinition } = require('./componentSpecs');

const { pg, db } = pgliteDb();
const store = makeTestStore(db, { revisionsMax: () => 50 });

const ACTION = { kind: 'sequence', steps: [{ kind: 'set_variable', name: 'who', value: { kind: 'formula', expr: "'ACME'" } }] };
const definition = () => ({ ...emptyDefinition('Parts app'), actions: { act_note: ACTION } });
const spec = (value) => ({ expect: [{ path: 'vars.who', op: 'is', value }] });
const carried = (over = {}) => ({ kind: 'action', target: { actionId: 'act_note' }, name: 'names the customer', spec: spec('ACME'), intent: 'It names the customer.', origin: 'person', revision: 1, revisions: [], ...over });

before(async () => {
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL)');
    await pg.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_src', 'author'), ('app_dst', 'importer'), ('app_cap', 'author')");
    await pg.exec(APP_TESTS_DDL);
});
after(async () => { await pg.close(); });

test('a test travels as it is now: without its earlier revisions, its ids, its people or its run state', async () => {
    const base = { kind: 'action', target: { actionId: 'act_note' }, targetKey: 'act_note', name: 'names the customer', origin: 'person', userId: 'author' };
    await store.upsertTest('app_src', { ...base, spec: spec('ACME') });
    await store.upsertTest('app_src', { ...base, spec: spec('ACME BV'), intent: 'It names the customer.' });
    const saved = (await store.listTests('app_src'))[0];
    await store.confirmTest('app_src', saved.id, 'author', 'It names the customer.');
    await store.recordTestStatuses('app_src', [{ id: saved.id, status: 'passed', runId: 'run_1', touch: { steps: 1 } }]);

    const out = await captureTests('app_src', store);
    assert.equal(out.length, 1);
    const [t] = out;
    assert.deepEqual(Object.keys(t).sort(), ['intent', 'kind', 'name', 'origin', 'revision', 'revisions', 'spec', 'target']);
    assert.equal(t.revision, 2);
    assert.deepEqual(t.spec, spec('ACME BV'));
    // A value the author later took out of the test (revision 1 said 'ACME') stays in this app.
    assert.deepEqual(t.revisions, []);
    assert.doesNotMatch(JSON.stringify(out), /"ACME"|author|run_1|passed|sat_|str_/);

    // Through a file: JSON, decided again, into another app.
    const { tests, warnings } = sanitizeTests(JSON.parse(JSON.stringify(out)), definition());
    assert.deepEqual(warnings, []);
    assert.equal(await installTests('app_dst', tests, 'importer', store), 1);
    const [arrived] = await store.listTests('app_dst');
    assert.deepEqual([arrived.name, arrived.revision, arrived.intent, arrived.spec], ['names the customer', 2, 'It names the customer.', spec('ACME BV')]);
    assert.equal(arrived.confirmedBy, null, 'a confirmation is a person here, not a field in a file');
    assert.equal(arrived.lastStatus, null);
    assert.equal(arrived.createdBy, 'importer');
    assert.deepEqual((await store.listRevisions('app_dst', arrived.id)).map((r) => [r.revision, r.spec.expect[0].value]), [[2, 'ACME BV']]);
    // A second install (an upgrade) leaves the test the app already has as it is.
    assert.equal(await installTests('app_dst', tests, 'importer', store), 0);
});

test('a test that starts from a row of the app travels without that row', async () => {
    const base = { kind: 'action', target: { actionId: 'act_note' }, targetKey: 'act_note', name: 'starts from a row', origin: 'person', userId: 'author' };
    const fromRow = (name) => ({ ...spec('ACME'), scope: { form: { note: 'kept' }, item: { id: 'rec_9', name } } });
    await store.upsertTest('app_cap', { ...base, spec: fromRow('First customer') });
    await store.upsertTest('app_cap', { ...base, spec: fromRow('Second customer') });
    const [t] = await captureTests('app_cap', store);
    assert.deepEqual(t.spec.scope, { form: { note: 'kept' } });
    assert.doesNotMatch(JSON.stringify(t), /rec_9|First customer|Second customer/);
});

test('a file made before tests travelled without their history is still read: STUDIO_APP_TEST_REVISIONS caps it, newest first', () => {
    const before = process.env.STUDIO_APP_TEST_REVISIONS;
    process.env.STUDIO_APP_TEST_REVISIONS = '2';
    try {
        const revisions = [1, 2, 3, 4].map((n) => ({ revision: n, spec: spec(`v${n}`), intent: null, origin: 'ai' }));
        const { tests } = sanitizeTests([carried({ revision: 5, spec: spec('v5'), revisions })], definition());
        assert.deepEqual(tests[0].revisions.map((r) => r.revision), [5, 4]);
        assert.deepEqual(tests[0].revisions[0].spec, spec('v5'));
    } finally {
        if (before === undefined) delete process.env.STUDIO_APP_TEST_REVISIONS;
        else process.env.STUDIO_APP_TEST_REVISIONS = before;
    }
});

test('a file is a claim: what is not a test is dropped and named, and a test on a missing action is kept and said', () => {
    const { tests, warnings } = sanitizeTests([
        carried({ id: 'sat_x', confirmedBy: 'someone', lastStatus: 'passed', createdBy: 'someone' }),
        carried(),
        carried({ kind: 'robot' }),
        carried({ name: '' }),
        carried({ name: 'no spec', spec: 'expect ok' }),
        carried({ name: 'gone', target: { actionId: 'act_gone' } }),
        'not a test',
    ], definition());
    assert.deepEqual(tests.map((t) => t.name), ['names the customer', 'gone']);
    assert.deepEqual(Object.keys(tests[0]).sort(), ['intent', 'kind', 'name', 'origin', 'revision', 'revisions', 'spec', 'target']);
    const text = warnings.join('\n');
    assert.match(text, /a second test of the same name/);
    assert.match(text, /unknown kind "robot"/);
    assert.match(text, /without a usable name/);
    assert.match(text, /"no spec": no spec/);
    assert.match(text, /not an object/);
    assert.match(text, /1 test\(s\) do not fit this app as it is/);
});

test('a template or a Solution without the choice leaves the saved tests out', async () => {
    const { parts, warnings } = await captureAppParts('app_src', { tests: false });
    assert.equal('tests' in parts, false);
    assert.equal(warnings.some((w) => /saved test/i.test(w)), false);
});

test('pickParts copies the non-empty parts only, so a payload without tests stays the bytes it was', () => {
    assert.deepEqual(PART_KEYS, ['tests', 'baselines', 'code', 'warehouseSources', 'warehouseModels', 'testData']);
    assert.deepEqual(pickParts({ tests: [], definition: {} }), {});
    assert.deepEqual(pickParts({ tests: 'x' }), {});
    assert.deepEqual(pickParts({ tests: [1], other: [2] }), { tests: [1] });
    assert.deepEqual(sanitizeAppParts({}, definition()), { parts: {}, warnings: [], counts: {} });
});

test('a template capture, a template file and an app archive carry the code tree, decided again on the way in', () => {
    const code = [{ path: 'components/Probe/index.tsx', text: 'export default function Probe() { return null; }\n' }];
    const { captureTemplate } = require('./templateCapture');
    const captured = captureTemplate({ definition: definition(), meta: { title: 'With code' }, parts: { code } });
    assert.equal(captured.ok, true, JSON.stringify(captured.errors));
    assert.deepEqual(captured.template.code, code);

    const { buildExport, sanitizeImport } = require('./templatePortability');
    const file = JSON.parse(JSON.stringify(buildExport(captured.template).envelope));
    assert.deepEqual(sanitizeImport(file).template.code, code);

    const { sanitizeAppImport, APP_FORMAT, APP_SCHEMA_VERSION } = require('./appPortability');
    const hostile = [...code, { path: '../escape.ts', text: 'x' }, { path: 'run.sh', text: 'x' }, { path: 'components/Probe/index.tsx', text: 'twice' }];
    const archive = sanitizeAppImport({ format: APP_FORMAT, schemaVersion: APP_SCHEMA_VERSION, app: { name: 'A' }, template: { definition: definition(), code: hostile } });
    assert.deepEqual(archive.template.code, code);
});

test('a template capture, a template file and an app archive carry the tests', () => {
    const { captureTemplate } = require('./templateCapture');
    const captured = captureTemplate({ definition: definition(), meta: { title: 'With tests' }, parts: { tests: [carried()] } });
    assert.equal(captured.ok, true, JSON.stringify(captured.errors));
    assert.equal(captured.template.tests.length, 1);
    assert.deepEqual(captured.report.parts, { tests: 1 });

    const { buildExport, sanitizeImport } = require('./templatePortability');
    const file = JSON.parse(JSON.stringify(buildExport(captured.template).envelope));
    assert.equal(file.template.tests[0].name, 'names the customer');
    assert.equal(sanitizeImport(file).template.tests.length, 1);

    const { sanitizeAppImport, APP_FORMAT, APP_SCHEMA_VERSION } = require('./appPortability');
    const archive = sanitizeAppImport({ format: APP_FORMAT, schemaVersion: APP_SCHEMA_VERSION, app: { name: 'A' }, template: { definition: definition(), tests: [carried()] } });
    assert.equal(archive.template.tests.length, 1);

    // Without tests, nothing changes: no key, no report entry.
    const plain = captureTemplate({ definition: definition(), meta: { title: 'Plain' } });
    assert.equal('tests' in plain.template, false);
    assert.equal('parts' in plain.report, false);
});

test('the template store hands back every part of the register', () => {
    const { _mapRow } = require('../stores/studioAppTemplateStore');
    const payload = { definition: definition(), ...Object.fromEntries(PART_KEYS.map((k) => [k, [{ marker: k }]])) };
    const row = _mapRow({ id: 'utpl_1', title: 'T', payload });
    for (const key of PART_KEYS) assert.deepEqual(row[key], [{ marker: key }], `studioAppTemplateStore mapRow drops "${key}"`);
});

test('a Solution app carries its tests in and out, and a part that fails to install is said, never fatal', async () => {
    const { registerFeatureModules, _featureModuleGetter } = require('../core/featureModules');
    const real = _featureModuleGetter('appStudio/appParts');
    const calls = [];
    registerFeatureModules({
        'appStudio/appParts': () => ({
            installAppParts: async (appId, raw, def, userId) => {
                calls.push({ appId, tests: raw.tests.length, def: !!def, userId });
                if (appId === 'boom') throw new Error('database away');
                return { installed: { tests: 1 }, warnings: ['1 test(s) arrived unconfirmed'] };
            },
            captureAppParts: async (appId, choice) => {
                calls.push({ capture: appId, choice });
                return appId === 'app_a'
                    ? { parts: { tests: [carried()] }, warnings: [] }
                    : { parts: {}, warnings: ['The tests of this app could not be read; they are not included.'] };
            },
        }),
    });
    try {
        // Out: each captured app gets its own parts, in the order of the apps read.
        const { addAppParts } = require('../projects/packaging/appPartsCapture.mts');
        const captured = [{ ref: 'app:1' }, { ref: 'app:2' }];
        const captureWarnings = [];
        // Without the person's choice the tests stay home; with it they travel.
        await addAppParts([{ id: 'app_a' }], [{}], []);
        assert.deepEqual(calls.splice(0), [{ capture: 'app_a', choice: { tests: false, keepGroups: false } }]);
        await addAppParts([{ id: 'app_a' }, { id: 'app_b' }], captured, captureWarnings, { tests: true });
        assert.deepEqual(calls.splice(0).map((c) => c.choice), [{ tests: true, keepGroups: false }, { tests: true, keepGroups: false }]);
        assert.equal(captured[0].tests.length, 1);
        assert.equal(captured[1].tests, undefined);
        assert.deepEqual(captureWarnings, ['The tests of this app could not be read; they are not included.']);

        // In.
        const { installAppPartsOf } = require('../projects/packaging/install/parts/apps');
        const report = { warnings: [] };
        const entity = { name: 'Intake', definition: definition(), tests: [carried()] };
        await installAppPartsOf('app_new', entity, { ownerId: 'owner' }, report);
        await installAppPartsOf('boom', entity, { ownerId: 'owner' }, report);
        assert.deepEqual(calls, [{ appId: 'app_new', tests: 1, def: true, userId: 'owner' }, { appId: 'boom', tests: 1, def: true, userId: 'owner' }]);
        assert.deepEqual(report.warnings, ['"Intake": 1 test(s) arrived unconfirmed', 'The tests of "Intake" could not be installed: database away']);
    } finally {
        registerFeatureModules({ 'appStudio/appParts': real });
    }
});
