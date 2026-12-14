'use strict';

/**
 * The Activity list (activity.mts, activityHeld.mts, activityWords.mts) against a real Postgres
 * (PGlite): the run log of the real queue, the app's tables in the same session. The list pages
 * across loads and refreshes newest first, filters by table, kind and problems, and puts what waits
 * on top: held rows with their counts and patterns (example rows only without personal columns),
 * quarantine per raw table, failed runs. Every problem class has its sentence in English and Dutch.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/activity.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { TABLE_JOBS_DDL } = require('../../stores/studioAppData/tableJobs.mts');
const { makeDataJobQueue } = require('../../stores/studioAppData/dataJobQueue.mts');
const { activityView } = require('./activity.mts');
const { HEADLINES, headlinesByReason } = require('./activityWords.mts');
const { HIDDEN_TABLE_DDL } = require('./hiddenTables.mts');

const { pg, close } = usePglitePool();
const db = { query: (sql, params) => pg.query(sql, params) };
const queue = makeDataJobQueue(db);
const APP = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1', definition: { screens: [{ name: 'Overview', sections: [{ tableId: 'tbl_inv' }] }] } };

const MODEL = {
    connectors: [
        { id: 'src_bank', name: 'Bank feed', load: { target: 'tbl_pay' } },
        { id: 'src_crm', name: 'CRM', load: { target: 'tbl_crm' } },
    ],
    tables: [
        { id: 'tbl_pay', key: 'payments_raw', name: 'Payments', layer: 'raw', fields: [{ key: 'invoice_ref', name: 'Invoice ref', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }] },
        { id: 'tbl_crm', key: 'crm_raw', name: 'Companies', layer: 'raw', fields: [{ key: 'company_id', name: 'Company ID', type: 'text' }] },
        {
            id: 'tbl_inv', key: 'invoices', name: 'Invoices', layer: 'model', recipe: { steps: [{ from: 'tbl_pay' }] }, keys: [['invoice_no']],
            fields: [{ key: 'invoice_no', name: 'Invoice no.', type: 'text' }, { key: 'project_code', name: 'Project code', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }],
            checks: [{ kind: 'unique', fields: ['invoice_no'], severity: 'warn' }, { kind: 'not_null', field: 'project_code', severity: 'block' }],
        },
        {
            id: 'tbl_ppl', key: 'people', name: 'People', layer: 'model', recipe: { steps: [{ from: 'tbl_crm' }] }, subjectFields: ['email'],
            fields: [{ key: 'email', name: 'E-mail', type: 'text' }, { key: 'region', name: 'Region', type: 'text' }],
            checks: [{ kind: 'not_null', field: 'region', severity: 'block' }],
        },
    ],
    measures: [{ id: 'm1', key: 'revenue', name: 'Revenue', table: 'tbl_inv' }],
};

/** `?` placeholders as the app's database store takes them, numbered for Postgres. */
const numbered = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
const deps = {
    getModel: async () => MODEL,
    read: async (_app, sql, params) => (await pg.query(numbered(sql), params)).rows,
    availability: async () => ({ ok: true, tier: 'managed', consent: null }),
    appEngine: async () => 'pg', serverEngine: () => 'pg',
    queue,
};

let tokens = 0;
/** One finished run in the log. */
async function ran(kind, tableId, outcome, sourceId = null) {
    const { jobId } = await queue.enqueue({ appId: APP.id, orgId: 'org-1', tableId, kind, lane: 'write', sourceId });
    const token = `tok-${++tokens}`;
    await queue.claim(jobId, token);
    await queue.finish(jobId, token, { rowsIn: 0, ...outcome });
    return jobId;
}

before(async () => {
    await pg.exec("CREATE TABLE studio_apps (id TEXT PRIMARY KEY); INSERT INTO studio_apps (id) VALUES ('app-1'), ('app-2')");
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
});
after(close);
beforeEach(async () => {
    await pg.exec('DELETE FROM studio_app_table_jobs');
    await pg.exec('DROP TABLE IF EXISTS invoices, "_bf_next_tbl_inv", people, "_bf_next_tbl_ppl", "_bf_rejects"');
});

test('the list pages newest first across loads and refreshes, and filters by kind, table and problems', async () => {
    const ids = [];
    ids.push(await ran('load', 'tbl_pay', { status: 'done', rowsIn: 40, inserted: 40 }, 'src_bank'));
    ids.push(await ran('refresh', 'tbl_inv', { status: 'done', rowsIn: 40, inserted: 40 }));
    ids.push(await ran('load', 'tbl_crm', { status: 'failed', errorCode: 'connector_failed', error: 'connector fetch failed (401)' }, 'src_crm'));
    ids.push(await ran('refresh', 'tbl_inv', { status: 'done', rowsIn: 41, inserted: 41, errorCode: 'check_warned', error: '1 check(s) failed.' }));
    ids.push(await ran('load', 'tbl_pay', { status: 'done', rowsIn: 3, inserted: 2, updated: 1, rejected: 1 }, 'src_bank'));
    const newest = [...ids].reverse();

    const first = await activityView(APP, { limit: 2 }, deps);
    assert.deepEqual(first.items.map((i) => i.id), newest.slice(0, 2));
    assert.ok(first.next, 'a next page');
    assert.ok(Array.isArray(first.waiting), 'the first page says what waits');
    const second = await activityView(APP, { limit: 2, before: first.next }, deps);
    assert.deepEqual(second.items.map((i) => i.id), newest.slice(2, 4));
    assert.equal(second.waiting, null, 'a later page leaves what waits out');
    const third = await activityView(APP, { limit: 2, before: second.next }, deps);
    assert.deepEqual(third.items.map((i) => i.id), newest.slice(4));
    assert.equal(third.next, null);

    const [latest] = first.items;
    assert.deepEqual([latest.kind, latest.outcome, latest.table, latest.source, latest.rows, latest.inserted, latest.updated, latest.rejected], ['load', 'done', 'Payments', 'Bank feed', 3, 2, 1, 1]);
    const warned = first.items[1];
    assert.deepEqual([warned.kind, warned.outcome, warned.headline], ['refresh', 'warned', 'warned']);

    assert.deepEqual((await activityView(APP, { kind: 'load' }, deps)).items.map((i) => i.kind), ['load', 'load', 'load']);
    const problems = (await activityView(APP, { problems: true }, deps)).items;
    assert.deepEqual(problems.map((i) => i.outcome), ['warned', 'failed']);
    assert.equal(problems[1].headline, 'sign_in', 'a 401 of the source reads as a sign-in that no longer works');
    assert.equal(problems[1].problem.reason, 'access_denied');
    // A source brings its raw table along, and the other way round.
    assert.deepEqual((await activityView(APP, { tableId: 'src_bank' }, deps)).items.map((i) => i.id), [ids[4], ids[0]]);
    assert.deepEqual((await activityView(APP, { tableId: 'tbl_inv' }, deps)).items.map((i) => i.id), [ids[3], ids[1]]);
});

test('what waits: a failed source on top, filtered by table and kind', async () => {
    await ran('load', 'tbl_crm', { status: 'done', rowsIn: 5, inserted: 5 }, 'src_crm');
    await ran('load', 'tbl_crm', { status: 'failed', errorCode: 'connector_failed', error: 'connector fetch failed (timeout)' }, 'src_crm');
    await ran('load', 'tbl_pay', { status: 'failed', errorCode: 'header_missing', error: 'no header' }, 'src_bank');
    await ran('load', 'tbl_pay', { status: 'done', rowsIn: 3, inserted: 3 }, 'src_bank');
    const { waiting } = await activityView(APP, {}, deps);
    assert.deepEqual(waiting.map((w) => [w.kind, w.source, w.headline]), [['failed', 'CRM', 'no_answer']], 'a source that loaded again no longer waits');
    assert.deepEqual((await activityView(APP, { tableId: 'tbl_pay' }, deps)).waiting, []);
    assert.deepEqual((await activityView(APP, { kind: 'held' }, deps)).waiting, []);
});

test('held rows carry their counts, the pattern of the failing check, examples, and the figures that read the table', async () => {
    await pg.exec(`CREATE TABLE invoices (invoice_no TEXT, project_code TEXT, amount NUMERIC);
        INSERT INTO invoices VALUES ('A-1', 'C1', 10), ('A-2', 'C2', 20), ('A-3', 'C3', 30);
        CREATE TABLE "_bf_next_tbl_inv" (invoice_no TEXT, project_code TEXT, amount NUMERIC);
        INSERT INTO "_bf_next_tbl_inv" VALUES ('A-1', 'C1', 10), ('A-2', NULL, 25), ('A-4', NULL, 40), ('A-4', 'C9', 1)`);
    const jobId = await ran('refresh', 'tbl_inv', { status: 'failed', errorCode: 'check_held', error: '1 check(s) failed: not null (check 2): 2 row(s). The table keeps its previous rows until its owner lets the new rows through or not.', rowsIn: 4 });
    const { waiting, items } = await activityView(APP, {}, deps);
    const held = waiting.find((w) => w.kind === 'held');
    assert.ok(held, 'the held refresh waits');
    assert.deepEqual([held.table, held.jobId], ['Invoices', jobId]);
    assert.deepEqual(held.detail.counts, { rowsLive: 3, rowsNext: 4, changed: 1, added: 2, removed: 1 });
    assert.deepEqual(held.detail.patterns, [
        { kind: 'not_null', n: 2, field: 'Project code' },
        { kind: 'unique', n: 2, field: 'Invoice no.' },
    ], 'the blocking check first');
    assert.equal(held.detail.examplesHidden, false);
    assert.deepEqual(held.detail.examples.columns.map((c) => c.name), ['Invoice no.', 'Project code', 'Amount']);
    assert.deepEqual(held.detail.examples.rows.map((r) => r.invoice_no), ['A-2', 'A-4'], 'the rows the first failing check names');
    assert.deepEqual([held.detail.measures, held.detail.screens], [['Revenue'], ['Overview']]);
    assert.equal(items[0].waiting, true, 'the run in the list says its rows still wait');
    assert.equal(items[0].outcome, 'held');
});

test('held rows of a table with a personal column: counts and patterns, no example rows', async () => {
    await pg.exec(`CREATE TABLE people (email TEXT, region TEXT); INSERT INTO people VALUES ('a@example.test', 'North');
        CREATE TABLE "_bf_next_tbl_ppl" (email TEXT, region TEXT); INSERT INTO "_bf_next_tbl_ppl" VALUES ('a@example.test', NULL), ('b@example.test', NULL)`);
    await ran('refresh', 'tbl_ppl', { status: 'failed', errorCode: 'check_held', error: 'held', rowsIn: 2 });
    const held = (await activityView(APP, { tableId: 'tbl_ppl' }, deps)).waiting.find((w) => w.kind === 'held');
    assert.deepEqual(held.detail.patterns, [{ kind: 'not_null', n: 2, field: 'Region' }]);
    assert.equal(held.detail.examplesHidden, true);
    assert.equal(held.detail.examples, null);
    assert.equal(JSON.stringify(held).includes('example.test'), false, 'no value of a person anywhere in the answer');
});

test('quarantine waits per raw table, with a pattern per column and reason and example values', async () => {
    await pg.exec(HIDDEN_TABLE_DDL._bf_rejects);
    await pg.query(`INSERT INTO "_bf_rejects" (run, source_id, table_id, row_key, field, cell_text, reason) VALUES
        (1, 'src_bank', 'tbl_pay', 'k1', 'amount', 'n.v.t.', 'not a number'), (1, 'src_bank', 'tbl_pay', 'k2', 'amount', 'n.v.t.', 'not a number'),
        (1, 'src_bank', 'tbl_pay', 'k3', 'invoice_ref', '', 'the key is empty')`);
    const q = (await activityView(APP, { kind: 'load' }, deps)).waiting.find((w) => w.kind === 'quarantine');
    assert.deepEqual([q.table, q.sourceId, q.total], ['Payments', 'src_bank', 3]);
    assert.deepEqual(q.patterns.map((p) => [p.n, p.field, p.code]), [[2, 'Amount', 'not_number'], [1, 'Invoice ref', 'key_empty']]);
    assert.deepEqual(q.examples.rows, [{ amount: 'n.v.t.' }, { amount: 'n.v.t.' }]);
    assert.deepEqual((await activityView(APP, { kind: 'refresh' }, deps)).waiting, [], 'quarantine is a load\'s');
});

test('every problem of the run log leads with a sentence in English and in Dutch', () => {
    const en = require('../../i18n/defaults/en/studio_activity.js');
    const nl = require('../../i18n/defaults/nl/studio_activity.json');
    for (const h of HEADLINES) {
        const key = `studio_activity.problem.${h}`;
        assert.ok(en[key], `English for ${key}`);
        assert.ok(nl.translations[key] && nl.translations[key] !== en[key], `Dutch for ${key}`);
    }
    const map = new Map(headlinesByReason());
    assert.equal(map.get('keys_not_unique'), 'key_not_unique');
    assert.equal(map.get('recipe_invalid'), 'formula');
    assert.equal(map.get('key_missing'), 'column_gone');
    assert.equal(map.get('access_denied'), 'sign_in');
    assert.equal(map.get('check_held'), 'held');
    assert.equal(map.get('unknown'), 'failed');
});

test('the route answers the owner and gives anyone else, of this organisation or another, the app\'s 404', async () => {
    const h = require('../../testUtils/routeHarness');
    const { warehouseActivityRouter } = require('../../routes/studioWarehouseActivity.mts');
    await ran('load', 'tbl_pay', { status: 'done', rowsIn: 1, inserted: 1 }, 'src_bank');
    const router = warehouseActivityRouter({ gates: [], deps: { getApp: async (id) => (id === APP.id ? APP : null), service: {}, activityDeps: deps } });
    const api = h.serve('/api/studio-apps', router, { user: { id: 'owner-1', organizationId: 'org-1', role: 'user' } });
    try {
        const own = await api.call('GET', '/api/studio-apps/app-1/warehouse/activity?kind=load&limit=5');
        assert.equal(own.status, 200, JSON.stringify(own.body));
        assert.deepEqual(own.body.items.map((i) => i.table), ['Payments']);
        const stranger = await api.call('GET', '/api/studio-apps/app-1/warehouse/activity', { user: { id: 'other-1', organizationId: 'org-2', role: 'admin' } });
        assert.equal(stranger.status, 404);
        assert.equal(JSON.stringify(stranger.body).includes('Payments'), false);
        assert.equal((await api.call('GET', '/api/studio-apps/app-1/warehouse/activity?kind=nope')).status, 400);
    } finally {
        await api.close();
    }
});
