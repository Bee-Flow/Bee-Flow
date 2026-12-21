'use strict';

/**
 * The check before publication as a job of the data job queue, end to end on a real Postgres
 * (PGlite behind db.js, the per-app Postgres engine): asking for the check queues one job of kind
 * `golive` in the lane `golive` (a second ask answers the first), the worker's pass claims it on
 * the go-live slots only, runs every test of the app in its test twin, keeps the report of the
 * draft's fingerprint and ends the job; a draft that changed before the claim gets no round.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/goLiveJob.pg.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { close } = usePglitePool();

const OWNER = 'u-golive-owner';
const ORG = 'org-golive';
const lit = (value) => ({ kind: 'static', value });

const MODEL = {
    modelVersion: 1, roles: [], roleMapping: { default: 'app', byGroup: {} },
    tables: [{ id: 'tbl_notes', key: 'notes', name: 'Notes', fields: [{ id: 'fld_text', key: 'body', name: 'Text', type: 'text' }], access: { default: 'app', roles: {}, rowFilters: {} } }],
};
const DEF = {
    schemaVersion: 3, meta: {}, theme: {}, homeScreenId: 's1',
    screens: [{ id: 's1', name: 'Home', sections: [{ id: 'sec1', children: [{ id: 'btn_add', type: 'button', props: { label: 'Add' }, onClick: 'act_add' }] }] }],
    actions: { act_add: { kind: 'sequence', name: 'Add note', steps: [{ kind: 'create_record', tableId: 'tbl_notes', values: { body: lit('Hi') } }] } },
};

let appStore;
let gate;
let reports;
let jobs;
let app;
let actionId;

/** The worker's pass with the owner check answered (the account rules are not what this is about). */
function pass() {
    const dataJobs = require('../warehouse/dataJobs.mts');
    return dataJobs.makeDataJobsPass({ ...dataJobs.realPassDeps(), ownerRefusal: async () => null });
}

const input = () => ({ app, def: require('../canonicalize').canonicalizeAppDefinition(app.definition).def, actorId: OWNER });

before(async () => {
    await require('../../stores/userStore').initDB();
    appStore = require('../../stores/studioAppStore');
    const dataStore = require('../../stores/studioAppDataStore');
    await appStore.initDB();
    await dataStore.initDB();
    require('./goLiveJob.mts');
    gate = require('./gate.mts');
    reports = require('../../stores/studioApp/goLiveReports.mts').goLiveReportStore();
    jobs = require('../../stores/studioAppData/tableJobs.mts').tableJobStore();
    const created = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Checked app' });
    // Saved as the editor saves it: canonical (its action gets the id canonical form gives it).
    const canonical = require('../canonicalize').canonicalizeAppDefinition(DEF).def;
    actionId = Object.keys(canonical.actions)[0];
    assert.ok((await appStore.saveDefinition(created.id, OWNER, canonical))?.ok);
    assert.ok((await dataStore.saveDataModel(created.id, OWNER, MODEL)).ok);
    const runner = require('../appTests/runTests.mts');
    const saved = await runner.upsertTest({ appId: created.id, kind: 'action', target: { actionId }, name: 'adds a note', spec: { expect: [{ path: 'rows.notes.count', op: 'eq', value: 1 }] } }, OWNER, runner.defaultTestDeps(), 'person');
    assert.ok(saved.ok, JSON.stringify(saved));
    app = await appStore.getStudioApp(created.id);
}, { timeout: 180_000 });
after(close);

test('the check is queued in the go-live lane once, and the worker runs it in the twin and keeps its report', async () => {
    const first = await gate.requestFullRound(input());
    assert.equal(first.started, true);
    const again = await gate.requestFullRound(input());
    assert.equal(again.started, false, 'a second ask answers the queued check');
    assert.equal(again.jobId, first.jobId);
    assert.equal((await require('./report.mts').runningRound(app.id)).running, true, 'a queued check counts as running');

    const p = pass();
    assert.deepEqual(await p.claim({ data: 1, golive: 0 }), [], 'the write and preview slots never take a check');
    const claimed = await p.claim({ data: 0, golive: 1 });
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].lane, 'golive');
    assert.equal(claimed[0].kind, 'golive');
    await p.run(claimed[0], () => false);

    const job = await jobs.latest(app.id, '_app', 'golive');
    assert.equal(job.status, 'done', JSON.stringify(job));
    assert.deepEqual({ done: job.done, rows: job.rows }, { done: 1, rows: 1 }, 'the job says how far the round got');
    const report = await reports.reportFor(app.id, first.fingerprint, 'passed');
    assert.ok(report, 'the passed report of the draft is kept');
    assert.equal(report.report.tests[0].status, 'passed');
});

test('a draft that changed before the claim gets no round from the old job', async () => {
    const count = async () => (await require('../../db').run('SELECT COUNT(*)::int AS n FROM studio_app_golive_reports WHERE app_id = $1', [app.id])).rows[0].n;
    const reportsBefore = await count();
    const asked = await gate.requestFullRound(input());
    assert.equal(asked.started, true);
    const changed = { ...app.definition, screens: app.definition.screens.map((sc) => ({ ...sc, name: 'Start' })) };
    assert.ok((await appStore.saveDefinition(app.id, OWNER, changed))?.ok);
    app = await appStore.getStudioApp(app.id);
    const p = pass();
    const claimed = await p.claim({ data: 0, golive: 1 });
    await p.run(claimed[0], () => false);
    const job = await jobs.latest(app.id, '_app', 'golive');
    assert.equal(job.status, 'cancelled');
    assert.equal(await count(), reportsBefore, 'no report was kept for either version');
});

test('a group moved to another organisation after queuing retires the check without a report', async () => {
    const db = require('../../db');
    await db.run('INSERT INTO groups(id, name, "organizationId") VALUES ($1,$2,$3)', ['chosen', 'Chosen', ORG]);
    const asked = await gate.requestFullRound({ ...input(), sharedGroups: ['chosen'] });
    assert.equal(asked.started, true);
    await db.run('UPDATE groups SET "organizationId" = $1 WHERE id = $2', ['other', 'chosen']);
    const p = pass();
    const [claimed] = await p.claim({ data: 0, golive: 1 });
    await p.run(claimed, () => false);
    assert.equal((await jobs.latest(app.id, '_app', 'golive')).status, 'cancelled');
    assert.equal(await reports.reportFor(app.id, asked.fingerprint, 'passed'), null);
});

test('a draft that changes while the round runs gets no report under the fingerprint that was checked', async () => {
    const count = async () => (await require('../../db').run('SELECT COUNT(*)::int AS n FROM studio_app_golive_reports WHERE app_id = $1', [app.id])).rows[0].n;
    const reportsBefore = await count();
    const asked = await gate.requestFullRound(input());
    assert.equal(asked.started, true);
    const { runGoLiveJob } = require('./goLiveJob.mts');
    const { runClaimedRound } = require('./report.mts');
    const claimed = await pass().claim({ data: 0, golive: 1 });
    // The round itself changes the draft first: what it reads is no longer what was checked.
    const runRound = async (jobId, req, port) => {
        const changed = { ...app.definition, screens: app.definition.screens.map((sc) => ({ ...sc, name: 'Changed while running' })) };
        assert.ok((await appStore.saveDefinition(app.id, OWNER, changed))?.ok);
        return runClaimedRound(jobId, req, port);
    };
    const deps = {
        getApp: (id) => appStore.getStudioApp(id), canonicalize: (d) => require('../canonicalize').canonicalizeAppDefinition(d).def,
        gate: () => gate, progress: async () => {}, sweepTwins: async () => {}, runRound,
    };
    await runGoLiveJob(claimed[0], { beat: async () => true }, deps);
    assert.equal(await reports.reportFor(app.id, asked.fingerprint, 'passed'), null, 'no report under the checked fingerprint');
    assert.equal(await count(), reportsBefore);
    app = await appStore.getStudioApp(app.id);
});
