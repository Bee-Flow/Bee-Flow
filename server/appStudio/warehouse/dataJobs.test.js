'use strict';

/**
 * What the worker may claim (dataJobs.mts), on the real queue and source states over PGlite: the
 * warehouse switch, the zero-knowledge declaration, the owner of the app at the moment of the
 * claim, the caps per app and organisation, and the go-live lane that is outside all of them.
 *
 * Run: cd server && node --test appStudio/warehouse/dataJobs.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { TABLE_JOBS_DDL } = require('../../stores/studioAppData/tableJobs.mts');
const { makeDataJobQueue } = require('../../stores/studioAppData/dataJobQueue.mts');
const { makeSourceStates } = require('./sourceState.mts');
const { makeDataJobsPass } = require('./dataJobs.mts');
const { warehouseAvailability, warehouseSwitch, DECLARATION_VERSION } = require('./warehouseSwitch.mts');
const { switchMatrix, withSwitchCase, SWITCH_CASES, TEST_ORG_ID } = require('../featureSwitch.testkit.mts');

const { pg, close } = usePglitePool();
const run = (sql, params) => pg.query(sql, params);
const queue = makeDataJobQueue({ query: run });
const states = makeSourceStates(run);
const ON = SWITCH_CASES.find((c) => c.on);

const model = {
    tables: [{ id: 'tbl_raw', key: 'raw', layer: 'raw', fields: [] }],
    connectors: [{ id: 'src_a', kind: 'rest', load: { target: 'tbl_raw', strategy: 'full', key: ['id'], schedule: { everyMinutes: 5 } } }],
};
const world = { tier: 'managed', consent: null, owner: 'owner-1' };
const ran = [];
const modelReads = [];
const KINDS = {
    load: { kind: 'load', lane: 'write', needsWarehouse: true, run: async (job) => { ran.push(job.jobId); return { status: 'done', rowsIn: 1 }; } },
    preview: { kind: 'preview', lane: 'preview', needsWarehouse: true, run: async () => ({ status: 'done' }) },
    golive: { kind: 'golive', lane: 'golive', needsWarehouse: true, run: async () => ({ status: 'done' }) },
    retry: { kind: 'retry', lane: 'write', needsWarehouse: false, run: async () => ({ requeue: true, delayMs: 60_000, errorCode: 'source_busy' }) },
    broken: { kind: 'broken', lane: 'write', needsWarehouse: false, run: async () => { throw new Error('a value 4711 that must not reach the log'); } },
};

const passDeps = {
    queue, states,
    availability: (orgId) => warehouseAvailability(orgId, {
        switchState: (id) => warehouseSwitch.state(id),
        tier: async () => world.tier,
        consent: async () => world.consent,
    }),
    getApp: async (id) => ({ id, userId: world.owner, organizationId: TEST_ORG_ID }),
    ownerRefusal: async () => null,
    appEngine: async () => 'pg',
    getModel: async (app) => { modelReads.push(app.id); return model; },
    kind: (k) => KINDS[k] || null,
    staleSeconds: 60,
};
const pass = makeDataJobsPass(passDeps);

before(async () => {
    // twin_of: the schedule leaves an app's test copy out (stores/studioApp/testFixtures.mts TWIN_COLUMNS).
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT, organization_id TEXT, twin_of TEXT)');
    await pg.query('INSERT INTO studio_apps (id, user_id, organization_id) VALUES ($1, $2, $3)', ['app-1', 'owner-1', TEST_ORG_ID]);
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
});
after(close);
beforeEach(async () => {
    await pg.exec('DELETE FROM studio_app_table_jobs; DELETE FROM studio_app_wh_sources');
    Object.assign(world, { tier: 'managed', consent: null, owner: 'owner-1' });
    await pg.query("UPDATE studio_apps SET user_id = 'owner-1'");
    await states.confirm('app-1', 'owner-1', ['src_a']);
    await states.syncSchedules('app-1', model);
    ran.length = 0;
    modelReads.length = 0;
});

const job = (over = {}) => queue.enqueue({ appId: 'app-1', orgId: TEST_ORG_ID, tableId: 'tbl_raw', kind: 'load', lane: 'write', sourceId: 'src_a', ...over });
const golive = () => job({ kind: 'golive', lane: 'golive', tableId: '_app', sourceId: null });
const statusOf = async (id) => (await queue.getRun('app-1', id));
const kindsOf = (claimed) => claimed.map((j) => j.kind).sort();
const wakeAll = () => pg.exec('UPDATE studio_app_table_jobs SET not_before = NOW() WHERE status = \'queued\'');

switchMatrix(test, warehouseSwitch, async ({ on }) => {
    await pg.exec('DELETE FROM studio_app_table_jobs');
    const load = await job();
    await job({ kind: 'preview', lane: 'preview', tableId: 'tbl_p' });
    await golive();
    const claimed = await pass.claim({ data: 4, golive: 1 });
    assert.deepEqual(kindsOf(claimed), on ? ['golive', 'load', 'preview'] : ['golive'], 'with the switch off only the go-live lane is claimed');
    if (!on) {
        const waiting = await statusOf(load.jobId);
        assert.deepEqual([waiting.status, waiting.errorCode], ['queued', 'warehouse_off'], 'the run log says why it waits');
    }
});

test('the go-live lane counts in no cap; a second go-live check of the app waits for the first', async () => {
    const before = { app: process.env.STUDIO_WH_JOBS_PER_APP, org: process.env.STUDIO_WH_JOBS_PER_ORG };
    process.env.STUDIO_WH_JOBS_PER_APP = '1';
    process.env.STUDIO_WH_JOBS_PER_ORG = '1';
    try {
        await withSwitchCase(warehouseSwitch, ON, async () => {
            await job();
            await job({ tableId: 'tbl_second', sourceId: 'src_b' });
            await golive();
            const first = await pass.claim({ data: 4, golive: 2 });
            assert.deepEqual(kindsOf(first), ['golive', 'load'], 'one load (the caps), and the go-live check beside it');
            await job({ kind: 'golive_again', lane: 'golive', tableId: '_app2', sourceId: null });
            KINDS.golive_again = { ...KINDS.golive, kind: 'golive_again' };
            assert.deepEqual(await pass.claim({ data: 4, golive: 2 }), [], 'the cap holds the second load; the app\'s go-live check runs already');
            delete KINDS.golive_again;
        });
    } finally {
        for (const [k, v] of [['STUDIO_WH_JOBS_PER_APP', before.app], ['STUDIO_WH_JOBS_PER_ORG', before.org]]) {
            if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
    }
});

test('a zero-knowledge organisation: nothing in the write lane is claimed until the declaration is accepted', async () => {
    await withSwitchCase(warehouseSwitch, ON, async () => {
        world.tier = 'zk';
        const load = await job();
        await golive();
        assert.deepEqual(kindsOf(await pass.claim({ data: 4, golive: 1 })), ['golive']);
        assert.equal((await statusOf(load.jobId)).errorCode, 'warehouse_consent_required');
        world.consent = { orgId: TEST_ORG_ID, acceptedBy: 'admin-1', acceptedAt: new Date().toISOString(), statementVersion: DECLARATION_VERSION };
        await wakeAll();
        assert.deepEqual(kindsOf(await pass.claim({ data: 4, golive: 1 })), ['load']);
    });
});

test('after a transfer of the app no load is claimed until the new owner confirms the source', async () => {
    await withSwitchCase(warehouseSwitch, ON, async () => {
        world.owner = 'owner-2';
        await pg.query("UPDATE studio_apps SET user_id = 'owner-2'");
        const load = await job();
        assert.deepEqual(await pass.claim({ data: 4, golive: 1 }), []);
        assert.equal((await statusOf(load.jobId)).errorCode, 'awaiting_confirmation');
        assert.equal((await pass.sweep()).scheduled, 0, 'the schedule queues nothing for a source of the old owner');
        await states.confirm('app-1', 'owner-2', ['src_a']);
        await wakeAll();
        assert.deepEqual(kindsOf(await pass.claim({ data: 4, golive: 1 })), ['load']);
    });
});

test('a paused source loads nothing until its owner resumes it', async () => {
    await withSwitchCase(warehouseSwitch, ON, async () => {
        await states.setPaused('app-1', ['src_a'], true, 'installed');
        const load = await job();
        assert.deepEqual(await pass.claim({ data: 4, golive: 1 }), []);
        assert.equal((await statusOf(load.jobId)).errorCode, 'source_paused');
    });
});

test('the schedule queues a confirmed source once per interval', async () => {
    await withSwitchCase(warehouseSwitch, ON, async () => {
        assert.equal((await pass.sweep()).scheduled, 1);
        assert.equal((await pass.sweep()).scheduled, 0);
        const runs = await queue.listRuns('app-1');
        assert.deepEqual(runs.map((r) => [r.status, r.trigger, r.sourceId]), [['queued', 'schedule', 'src_a']]);
    });
});

test('the clock reads no data model for a source without a schedule or one queued within its interval', async () => {
    await withSwitchCase(warehouseSwitch, ON, async () => {
        assert.equal((await pass.sweep()).scheduled, 1);
        assert.deepEqual(modelReads, ['app-1'], 'the due source: its model is read once');
        await pass.sweep();
        await pass.sweep();
        assert.deepEqual(modelReads, ['app-1'], 'queued a moment ago: the database leaves it out');
        await states.syncSchedules('app-1', { ...model, connectors: [{ ...model.connectors[0], load: { ...model.connectors[0].load, schedule: undefined } }] });
        await pg.exec(`UPDATE studio_app_wh_sources SET last_queued_at = NULL`);
        assert.equal((await pass.sweep()).scheduled, 0);
        assert.deepEqual(modelReads, ['app-1'], 'without a schedule it is not read either');
    });
});

test('a row whose schedule no longer matches the model is corrected from it', async () => {
    await withSwitchCase(warehouseSwitch, ON, async () => {
        await pg.exec(`UPDATE studio_app_wh_sources SET schedule_minutes = 5, last_queued_at = NOW() - INTERVAL '6 minutes'`);
        const slower = { ...model, connectors: [{ ...model.connectors[0], load: { ...model.connectors[0].load, schedule: { everyMinutes: 60 } } }] };
        const own = makeDataJobsPass({ ...passDeps, getModel: async () => slower });
        assert.equal((await own.sweep()).scheduled, 0, 'the model says every hour: not due yet');
        const row = (await pg.query('SELECT schedule_minutes FROM studio_app_wh_sources')).rows[0];
        assert.equal(row.schedule_minutes, 60);
    });
});

test('a run ends in the log: done, back in the queue after a wait, or failed without its error text', async () => {
    await withSwitchCase(warehouseSwitch, ON, async () => {
        const ok = await job();
        const retry = await job({ kind: 'retry', tableId: 'tbl_r' });
        const broken = await job({ kind: 'broken', tableId: 'tbl_b' });
        for (let round = 0; round < 2; round++) {      // two rounds: the app's cap (STUDIO_WH_JOBS_PER_APP, 2) holds the third
            const claimed = await pass.claim({ data: 4, golive: 1 });
            await Promise.all(claimed.map((j) => pass.run(j, () => false)));
        }
        assert.deepEqual(ran, [ok.jobId]);
        assert.equal((await statusOf(ok.jobId)).status, 'done');
        assert.deepEqual([(await statusOf(retry.jobId)).status, (await statusOf(retry.jobId)).errorCode], ['queued', 'source_busy']);
        const failed = await statusOf(broken.jobId);
        assert.deepEqual([failed.status, failed.errorCode, failed.error], ['failed', 'job_failed', 'The job failed.']);
    });
});

test('the poll floor holds however short a source asks: a source every minute loads once a minute at most, and the operator can raise or lift the floor', async () => {
    await withSwitchCase(warehouseSwitch, ON, async () => {
        const minute = { ...model, connectors: [{ ...model.connectors[0], load: { ...model.connectors[0].load, schedule: { everyMinutes: 1 } } }] };
        const own = makeDataJobsPass({ ...passDeps, getModel: async () => minute });
        await states.syncSchedules('app-1', minute);
        const queuedAgo = async (seconds) => { await pg.query(`UPDATE studio_app_wh_sources SET last_queued_at = NOW() - ($1 || ' seconds')::interval`, [String(seconds)]); };
        const saved = process.env.STUDIO_WH_MIN_POLL_SECONDS;
        try {
            delete process.env.STUDIO_WH_MIN_POLL_SECONDS;
            await queuedAgo(30);
            assert.equal((await own.sweep()).scheduled, 0, 'within a minute: not due');
            await queuedAgo(65);
            assert.equal((await own.sweep()).scheduled, 1, 'a minute has passed: due, so the table is never more than the interval plus the run behind');
            process.env.STUDIO_WH_MIN_POLL_SECONDS = '300';
            await queuedAgo(120);
            assert.equal((await own.sweep()).scheduled, 0, 'the operator\'s floor of five minutes holds over a schedule of one');
            process.env.STUDIO_WH_MIN_POLL_SECONDS = '0';
            await queuedAgo(61);
            assert.equal((await own.sweep()).scheduled, 1);
        } finally {
            if (saved === undefined) delete process.env.STUDIO_WH_MIN_POLL_SECONDS; else process.env.STUDIO_WH_MIN_POLL_SECONDS = saved;
        }
    });
});

test('every sweep asks for the freshness goals of the tables (they run at most once a minute themselves)', async () => {
    let asked = 0;
    const own = makeDataJobsPass({ ...passDeps, freshness: async () => { asked++; } });
    await own.sweep();
    await own.sweep();
    assert.equal(asked, 2);
});
