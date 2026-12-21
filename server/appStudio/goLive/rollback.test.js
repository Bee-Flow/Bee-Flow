'use strict';

/**
 * Making an older publication live again (rollback.mts): the model check and its sentence, the
 * order of what follows the pointer move, the report label, and the smoke tests that run against
 * the live definition. Every collaborator is a fake; the transaction itself is in
 * stores/studioApp/republish.pg.test.js.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/rollback.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { variant, sampleDef, sampleModel } = require('./goLive.testkit');
const { missingFields, missingFieldsMsgs, missingFieldsSentence, reportLabel, republish, runSmokeTests } = require('./rollback.mts');

const keysOf = (msgs) => msgs.map((m) => m.key);

const APP = { id: 'app_1', userId: 'owner', name: 'Orders', organizationId: 'org_1', isPublished: true };

/** A model without orders.note, as after a data model save that removed it. */
const withoutNote = () => variant((_d, m) => { m.tables[0].fields = m.tables[0].fields.filter((f) => f.key !== 'note'); }).model;

test('a field the old version reads that the model of now lacks is named', () => {
    assert.deepEqual(missingFields(sampleDef(), sampleModel(), withoutNote()), [{ table: 'orders', field: 'note' }]);
    assert.deepEqual(missingFields(sampleDef(), sampleModel(), sampleModel()), []);
    // A publication without a stamped model is read against the model of now; system columns are not fields.
    assert.deepEqual(missingFields(sampleDef(), null, withoutNote()), [{ table: 'orders', field: 'note' }]);
    assert.match(missingFieldsSentence([{ table: 'orders', field: 'note' }]), /“orders › note”.*Add it back to the data model first/);
    assert.match(missingFieldsSentence([{ table: 'orders', field: 'note' }], sampleModel()), /“Orders › note”/);
});

test('the label of a report says the date, and when the model changed since', () => {
    const report = { id: 'glr_1', verdict: 'passed', checkedAt: '2026-11-30T10:00:00.000Z' };
    assert.equal(reportLabel({ report, sameModel: true }), 'checked on 2026-11-30');
    assert.equal(reportLabel({ report, sameModel: false }), 'checked on 2026-11-30, different model');
    assert.equal(reportLabel({ report: null, sameModel: false }), null);
});

function world(o = {}) {
    const w = { calls: [], model: o.model || sampleModel() };
    const snap = { id: 'v_old', definition: sampleDef(), dataModel: sampleModel(), publishedVersion: 4, reportId: 'glr_1', createdAt: null };
    const row = { id: 'v_old', publishedVersion: 4, createdAt: null, live: true, sameModel: false, report: { id: 'glr_1', verdict: 'passed', checkedAt: '2026-11-30T10:00:00.000Z' } };
    w.deps = {
        reports: () => ({
            publicationById: async (_a, id) => (id === 'v_old' ? snap : null),
            publishedRows: async () => [row],
            publishedTables: async (_a, ids) => { w.tableReads = (w.tableReads ?? 0) + 1; return new Map(ids.filter((id) => id === 'v_old').map((id) => [id, snap.dataModel.tables])); },
            saveReport: async () => { throw new Error('not here'); },
        }),
        loadModel: async () => w.model,
        schemaRefusal: () => null,
        republish: async (appId, versionId) => { w.calls.push(['republish', appId, versionId]); return o.republished ?? { ok: true, app: {}, snapshot: snap, before: { publishedVersion: 7, publishedAt: '2026-12-09T08:00:00.000Z', snapshotId: 'v_new' } }; },
        syncTriggers: async (id) => { w.calls.push(['triggers', id]); },
        syncWebhooks: async (id) => { w.calls.push(['webhooks', id]); },
        audit: async (e) => { w.calls.push(['audit', e.details]); },
        startWatch: async (_app, live) => { w.calls.push(['watch', live]); },
        runSmoke: () => { w.calls.push(['smoke']); return { tests: Promise.resolve(2), done: Promise.resolve(null) }; },
    };
    return w;
}

test('rolling back moves the pointer, arms the old triggers and webhooks, audits, watches and runs the smoke tests', async () => {
    const w = world();
    const out = await republish({ app: APP, versionId: 'v_old', actorId: 'owner' }, w.deps);
    assert.deepEqual(out, { ok: true, publishedVersion: 4, snapshotId: 'v_old', report: { verdict: 'passed', label: 'checked on 2026-11-30, different model' }, smoke: { tests: 2 } });
    assert.deepEqual(w.calls, [
        ['republish', 'app_1', 'v_old'], ['triggers', 'app_1'], ['webhooks', 'app_1'],
        ['audit', { fromVersion: 7, toVersion: 4, snapshotId: 'v_old' }],
        ['watch', { version: 4, previousVersion: 7, previousLiveAt: '2026-12-09T08:00:00.000Z' }],
        ['smoke'],
    ]);
});

test('an old version that reads a removed field is refused with the field in the sentence, and nothing moves', async () => {
    const w = world({ model: withoutNote() });
    const out = await republish({ app: APP, versionId: 'v_old', actorId: 'owner' }, w.deps);
    assert.equal(out.ok, false);
    assert.equal(out.status, 409);
    assert.equal(out.code, 'golive.model_mismatch');
    assert.match(out.error, /“Orders › note”/);
    assert.deepEqual(keysOf(out.msgs), ['studio_golive.rollback_missing_one', 'studio_golive.rollback_add_back_one']);
    assert.deepEqual(out.missingFields, [{ table: 'orders', field: 'note' }]);
    assert.deepEqual(w.calls, []);
});

test('a removed field a restore point still holds is named with the restore point', async () => {
    const w = world({ model: withoutNote() });
    const asked = [];
    w.deps.restorePoint = async (appId, tableId, fieldId) => { asked.push([appId, tableId, fieldId]); return { expiresAt: '2027-01-09T10:00:00.000Z' }; };
    const out = await republish({ app: APP, versionId: 'v_old', actorId: 'owner' }, w.deps);
    const note = sampleModel().tables[0].fields.find((f) => f.key === 'note');
    assert.deepEqual(asked, [['app_1', sampleModel().tables[0].id, note.id]]);
    assert.equal(out.error, 'This version reads a field the data model no longer has: “Orders › note”. '
        + '“Orders › note” is still kept with its values: put it back with “Restore removed field” under the fields of its table in the tables panel. '
        + 'That is possible until 2027-01-09. Then make this version live.');
    assert.deepEqual(out.missingFields[0].restorePoint, { tableId: sampleModel().tables[0].id, fieldId: note.id, until: '2027-01-09T10:00:00.000Z', kind: 'field' });
});

test('a field of a removed table a restore point still holds names the table and how to put it back', async () => {
    const w = world({ model: { ...sampleModel(), tables: [] } });
    w.deps.restorePoint = async () => ({ expiresAt: '2027-01-09T10:00:00.000Z', kind: 'table' });
    const out = await republish({ app: APP, versionId: 'v_old', actorId: 'owner' }, w.deps);
    assert.equal(out.code, 'golive.model_mismatch');
    assert.match(out.error, /The table “Orders” was removed and is still kept with its rows: put it back with “Restore removed table” under “Removed tables” in the tables panel\./);
    assert.doesNotMatch(out.error, /Restore removed field/);
    assert.ok(out.missingFields.every((m) => m.restorePoint.kind === 'table'));
    // The button and the part of the panel are the editor's own words, said in the person's language.
    const held = out.msgs.find((m) => m.key === 'studio_golive.rollback_held_table_one');
    assert.deepEqual(keysOf([held.values.button, held.values.place]), ['studio_golive.removed_table_restore', 'studio_golive.removed_tables_title']);
});

test('fields held by their own restore point and by a removed table each get their own way back', () => {
    const point = (kind) => ({ tableId: 't', fieldId: 'f', until: null, kind });
    const msgs = missingFieldsMsgs([
        { table: 'orders', field: 'note', restorePoint: point('field') },
        { table: 'customers', field: 'email', restorePoint: point('table') },
        { table: 'customers', field: 'name', restorePoint: point('table') },
        { table: 'orders', field: 'total' },
    ], sampleModel());
    assert.deepEqual(keysOf(msgs), [
        'studio_golive.rollback_missing_many', 'studio_golive.rollback_held_field_one', 'studio_golive.rollback_held_table_one',
        'studio_golive.rollback_kept_days', 'studio_golive.rollback_others_by_hand', 'studio_golive.rollback_then_live',
    ]);
    const sentence = missingFieldsSentence([
        { table: 'orders', field: 'note', restorePoint: point('field') },
        { table: 'customers', field: 'email', restorePoint: point('table') },
    ], sampleModel());
    assert.match(sentence, /“Orders › note” is still kept with its values: put it back with “Restore removed field”/);
    assert.match(sentence, /The table “customers” was removed and is still kept with its rows/);
});

test('a checkpoint, an unknown version and an unpublished app are refused', async () => {
    assert.equal((await republish({ app: APP, versionId: 'v_checkpoint', actorId: 'owner' }, world().deps)).status, 404);
    const w = world({ republished: { refused: 'not_published' } });
    const out = await republish({ app: APP, versionId: 'v_old', actorId: 'owner' }, w.deps);
    assert.deepEqual([out.status, out.code], [409, 'not_published']);
    assert.deepEqual(w.calls.map((c) => c[0]), ['republish'], 'no trigger, audit or watch for a refusal');
    const legacy = await republish({ app: APP, versionId: 'v_old', actorId: 'owner' }, world({ republished: { refused: 'unversioned' } }).deps);
    assert.deepEqual([legacy.status, legacy.code], [409, 'golive.unversioned']);
    assert.match(legacy.error, /before version numbers were kept/);
});

test('the smoke tests run against the live definition, keep their own report and leave the test statuses alone', async () => {
    const live = variant((d) => { d.meta.name = 'Live'; }).def;
    const seen = { saved: null, recorded: 0, ran: null };
    const tests = [
        { id: 't_smoke', kind: 'action', revision: 2, spec: { expect: [{ path: 'ok', op: 'eq', value: true }] } },
        { id: 't_real', kind: 'action', revision: 1, spec: { expect: [{ path: 'rows.orders.count', op: 'eq', value: 1 }] } },
    ];
    const store = { listTests: async () => tests, recordTestStatuses: async () => { seen.recorded += 1; } };
    const deps = {
        tests: () => ({
            defaultStore: () => store,
            defaultTestDeps: () => ({ audit: async () => {} }),
            runTests: async (args, userId, d, pinned) => {
                seen.ran = { args, pinned, userId, def: (await d.run.getApp('app_1')).definition };
                await d.store().recordTestStatuses('app_1', []);
                return { verdict: 'passed', tests: [{ id: 't_smoke', name: 'Smoke', status: 'passed' }] };
            },
        }),
        runDeps: () => ({ getApp: async (id) => ({ id, userId: 'owner', definition: { draft: true } }) }),
        reports: () => ({ saveReport: async (_appId, r) => { seen.saved = r; return { id: 'glr_smoke' }; } }),
        platform: () => 'v1',
        log: { warn() {} },
    };
    const run = runSmokeTests(APP, live, sampleModel(), deps);
    assert.equal(await run.tests, 1, 'only the smoke test runs');
    assert.deepEqual(await run.done, { tests: 1, verdict: 'passed', reportId: 'glr_smoke' });
    assert.deepEqual(seen.ran.args, { appId: 'app_1', tier: 'full' });
    assert.deepEqual([...seen.ran.pinned.revisions], [['t_smoke', 2]]);
    assert.equal(seen.ran.def.meta.name, 'Live', 'the live definition, not the draft');
    assert.equal(seen.recorded, 0);
    assert.equal(seen.saved.tier, 'smoke');
    assert.match(seen.saved.fingerprint, /^smoke:/, 'never the fingerprint a publication looks up');
});

test('the history names the tables an older publication knew that the data model of now lacks', async () => {
    const { publishedHistory } = require('./rollback.mts');
    const w = world({ model: { ...sampleModel(), tables: [] } });
    const [row] = await publishedHistory(APP, w.deps);
    assert.deepEqual([row.sameModel, row.goneTables], [false, ['Orders']]);
    assert.equal(w.tableReads, 1, 'one read of the table names, no snapshot per row');
    const same = world();
    same.deps.loadModel = async () => sampleModel();
    assert.equal((await publishedHistory(APP, same.deps))[0].goneTables, undefined, 'no table is gone');
});

test('a version that gives more access than the live one stops at the access check, and nothing moves', async () => {
    const w = world();
    const seen = [];
    w.deps.accessGate = async (input) => { seen.push(input); return { status: 409, body: { code: 'golive.needs_ack', error: 'Acknowledge first.', goLive: { missingAcks: ['k1'] } } }; };
    const out = await republish({ app: { ...APP, publishedDefinition: { live: true } }, versionId: 'v_old', actorId: 'owner', acks: ['k0'] }, w.deps);
    assert.deepEqual([out.ok, out.status, out.code, out.goLive.missingAcks], [false, 409, 'golive.needs_ack', ['k1']]);
    assert.deepEqual(w.calls, [], 'the pointer did not move');
    assert.deepEqual([seen[0].liveDef, seen[0].acks, seen[0].snapshotId], [{ live: true }, ['k0'], 'v_old']);
});
