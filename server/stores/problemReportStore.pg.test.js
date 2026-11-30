'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pgliteDb } = require('../testUtils/pgliteDb');
const { makeProblemReportStore, PROBLEM_REPORT_DDL } = require('./problemReportStore.mts');
const { makePrivacyTimingStore, PRIVACY_TIMING_DDL } = require('./privacyTimingStore.mts');

const { pg, db } = pgliteDb();
const facade = {
    getAll: async (sql, params) => (await db.query(sql, params)).rows,
    getOne: async (sql, params) => (await db.query(sql, params)).rows[0] || null,
    run: async (sql, params) => db.query(sql, params),
};
const reports = makeProblemReportStore({ db: facade });
const timings = makePrivacyTimingStore({ db: facade });

before(async () => {
    await pg.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL, "displayName" TEXT, role TEXT DEFAULT 'user',
        "orgRole" TEXT DEFAULT '', "organizationId" TEXT DEFAULT '', status TEXT DEFAULT 'active')`);
    await pg.exec(`CREATE TABLE ai_usage_log (id SERIAL PRIMARY KEY, timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(), organization_id TEXT,
        tool_name TEXT, duration_ms INTEGER)`);
    for (const sql of [...PROBLEM_REPORT_DDL, ...PRIVACY_TIMING_DDL]) await pg.exec(sql);
    await pg.exec(`INSERT INTO users (id, username, "displayName", "orgRole", "organizationId", status) VALUES
        ('m1', 'member', 'Mia Member', 'member', 'org-a', 'active'),
        ('a1', 'admin', 'Ada Admin', 'org_admin', 'org-a', 'active'),
        ('a2', 'gone', null, 'org_admin', 'org-a', 'disabled'),
        ('b1', 'other', null, 'org_admin', 'org-b', 'active')`);
});
after(() => pg.close());

test('a report is listed for its own organisation only, with the reporter name', async () => {
    const { id } = await reports.create({ organizationId: 'org-a', userId: 'm1', comment: 'The quote does not open', conversationId: 'c1', snapshot: '[]', context: { screen: '/app/chat' } });
    const mine = await reports.listForOrg('org-a');
    assert.equal(mine.length, 1);
    assert.equal(mine[0].userName, 'Mia Member');
    assert.equal(mine[0].status, 'new');
    assert.equal(mine[0].hasSnapshot, true);
    assert.deepEqual(mine[0].context, { screen: '/app/chat' });
    assert.deepEqual(await reports.listForOrg('org-b'), []);
    assert.equal(await reports.getForOrg('org-b', id), null);
    assert.equal((await reports.getForOrg('org-a', id)).snapshot, '[]');
});

test('solving a report stamps the moment, reopening clears it, another organisation changes nothing', async () => {
    const { id } = await reports.create({ organizationId: 'org-a', userId: 'm1', comment: 'x', context: {} });
    assert.equal(await reports.setStatus('org-b', id, 'solved'), null);
    const solved = await reports.setStatus('org-a', id, 'solved');
    assert.equal(solved.status, 'solved');
    assert.ok(solved.solvedAt);
    const reopened = await reports.setStatus('org-a', id, 'looking');
    assert.equal(reopened.solvedAt, null);
    assert.equal((await reports.listForOrg('org-a', { status: 'looking' })).length, 1);
});

test('the attached conversation goes after the retention, the report stays', async () => {
    const { id } = await reports.create({ organizationId: 'org-a', userId: 'm1', comment: 'old', snapshot: '[{"role":"user"}]', context: {} });
    await pg.query(`UPDATE problem_reports SET created_at = NOW() - INTERVAL '40 days' WHERE id = $1`, [id]);
    const n = await reports.dropSnapshotsBefore(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
    assert.equal(n, 1);
    const row = await reports.getForOrg('org-a', id);
    assert.equal(row.snapshot, null);
    assert.equal(row.comment, 'old');
});

test('only the active administrators of the organisation are told', async () => {
    assert.deepEqual(await reports.orgAdminIds('org-a'), ['a1']);
});

test('the privacy timing summary sets the checks next to the answers, per organisation', async () => {
    for (const ms of [100, 200, 300]) await timings.record('org-a', 'message', ms);
    await timings.record('org-a', 'tool_results', 900);
    await timings.record('org-b', 'message', 99999);
    await pg.exec(`INSERT INTO ai_usage_log (organization_id, tool_name, duration_ms) VALUES ('org-a', NULL, 4000), ('org-a', 'web_search', 50), ('org-b', NULL, 1)`);
    const s = await timings.summary('org-a');
    assert.equal(s.message.count, 3);
    assert.equal(s.message.medianMs, 200);
    assert.equal(s.toolResults.medianMs, 900);
    assert.equal(s.answer.count, 1);
    assert.equal(s.answer.medianMs, 4000);
    await pg.exec(`UPDATE privacy_check_timings SET created_at = NOW() - INTERVAL '60 days' WHERE duration_ms = 100`);
    await timings.pruneBefore(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
    assert.equal((await timings.summary('org-a')).message.count, 2);
});
