// @typecheck strict
'use strict';

/**
 * The executions table's keyset cursor and its server-side filters. The
 * cursor helpers are pure; the filters run against a real Postgres (the boot
 * ladder's schema on PGlite, testUtils/pgliteTemplate.js ladderPglite, behind
 * db.js's pool) through the store's list functions, and the scope builder's
 * clause through the same joins the list uses.
 *
 * Run: cd server && node --test stores/automationStore.runsFilter.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');

const { usePglitePool } = require('../testUtils/pglitePool');
const { ladderPglite } = require('../testUtils/pgliteTemplate');

const { pg, close } = usePglitePool(ladderPglite());
const store = require('./automationStore');
const { encodeRunCursor, decodeRunCursor, buildRunFilterWhere } = store;
const { JOURNEY_LATERAL, ORG_SCOPE_JOIN } = require('./automationStore/runsFilter');

before(async () => {
    // The store's init backfills automations.organization_id; the rows below come after it, so a
    // NULL there is what the list has to cope with.
    await store.initDB();
    await pg.exec(`
        INSERT INTO users (id, username, "organizationId") VALUES ('u1', 'u1', 'org-9'), ('u2', 'u2', 'org-9'), ('u3', 'u3', 'org-other');
        INSERT INTO automations (id, user_id, title, definition_json, organization_id, kind, deleted_at) VALUES
            ('a1', 'u1', 'Mine', '{}', 'org-9', 'automation', NULL),
            ('a-legacy', 'u2', 'Before the column', '{}', NULL, 'automation', NULL),
            ('a-orphan', 'gone', 'Owner deleted', '{}', 'org-9', 'block', NULL),
            ('a-trash', 'u1', 'Trashed', '{}', 'org-9', 'automation', NOW()),
            ('a-other', 'u3', 'Other org', '{}', 'org-other', 'automation', NULL);
        INSERT INTO automation_runs (id, automation_id, version, user_id, trigger_kind, mode, status, started_at, root_run_id) VALUES
            ('r1', 'a1', 1, 'u1', 'manual', 'live', 'error', '2026-06-26T10:00:00Z', NULL),
            ('r2', 'a1', 1, 'u1', 'form', 'live', 'success', '2026-06-26T11:00:00Z', 'r2'),
            ('r2-leg', 'a1', 1, 'u1', 'form', 'live', 'awaiting_form', '2026-06-26T11:05:00Z', 'r2'),
            ('r3', 'a1', 1, 'u1', 'manual', 'test', 'success', '2026-06-28T10:00:00Z', NULL),
            ('r-legacy', 'a-legacy', 1, 'u2', 'manual', 'live', 'success', '2026-06-26T12:00:00Z', NULL),
            ('r-orphan', 'a-orphan', 1, 'gone', 'schedule', 'live', 'success', '2026-06-26T13:00:00Z', NULL),
            ('r-trash', 'a-trash', 1, 'u1', 'manual', 'live', 'success', '2026-06-26T14:00:00Z', NULL),
            ('r-other', 'a-other', 1, 'u3', 'manual', 'live', 'success', '2026-06-26T15:00:00Z', NULL);
    `);
});
after(close);

/** @param {{ runs: Array<{ id: string }> }} out */
const ids = (out) => out.runs.map((r) => r.id).sort();

/**
 * The scope builder's clause through the list's own joins.
 * @param {any} scope
 */
async function idsFor(scope, filters = {}) {
    const w = buildRunFilterWhere(scope, filters, 1);
    const { rows } = await pg.query(
        `SELECT r.id FROM automation_runs r JOIN automations a ON a.id = r.automation_id${w.joinUsers ? ORG_SCOPE_JOIN : ''}${JOURNEY_LATERAL}
          WHERE ${w.clause} ORDER BY r.id`, w.params);
    return { rows: rows.map((x) => x.id), params: w.params };
}

test('only personal history shortcuts a still-owned automation, never a transfer', async () => {
    const owned = await store.listRunsForUser('u1');
    assert.ok(owned.runs.every(r => r.canStart === true && !('still_owned' in r)));
    await pg.exec(`UPDATE automations SET user_id = 'u2' WHERE id = 'a1'`);
    try {
        const previous = await store.listRunsForUser('u1');
        assert.ok(previous.runs.length);
        assert.ok(previous.runs.every(r => !('canStart' in r)));
    } finally {
        await pg.exec(`UPDATE automations SET user_id = 'u1' WHERE id = 'a1'`);
    }
});

test('a library row omits the private editor session, leaving the editor intact', async () => {
    await pg.exec(`UPDATE automations SET builder_session = '{"messages":["draft"]}' WHERE id = 'a1'`);
    const all = await store.getAutomationsForUser('u1', { library: true });
    const row = all.find(a => a?.id === 'a1');
    assert.ok(row);
    assert.deepStrictEqual(row.builderSession, null);
    const detail = await store.getAutomation('a1');
    assert.deepStrictEqual(detail?.builderSession, { messages: ['draft'] });
    assert.deepStrictEqual(detail?.definition, row.definition);
    assert.strictEqual(detail?.pendingChanges, row.pendingChanges);
});

test('the draft library shows the latest whole test and only its final status, version, time, mode and link', async () => {
    const find = async () => (await store.getAutomationsForUser('u1', { library: true })).find(a => a?.id === 'draft');
    await pg.exec(`
        INSERT INTO automations (id, user_id, title, definition_json) VALUES ('draft', 'u1', 'Draft', '{}');
        INSERT INTO automation_runs (id, automation_id, user_id, version, trigger_kind, mode, status, started_at, root_run_id, is_test, run_profile) VALUES
          ('draft1', 'draft', 'u1', 1, 'manual', 'live', 'error', '2026-06-26T09:00Z', NULL, true, NULL),
          ('draft2', 'draft', 'u1', 2, 'form', 'dry_run', 'success', '2026-06-26T10:00Z', 'draft2', false, NULL),
          ('draft3', 'draft', 'u1', 2, 'form', 'dry_run', 'awaiting_form', '2026-06-26T11:00Z', 'draft2', false, NULL),
          ('draft4', 'draft', 'u1', 3, 'manual_step', 'live', 'error', '2026-06-26T12:00Z', NULL, true, NULL),
          ('draft5', 'draft', 'u1', 3, 'manual', 'dry_run', 'success', '2026-06-26T13:00Z', NULL, true, '{"stopAfterStepId":"a"}'),
          ('draft6', 'draft', 'u2', 3, 'manual', 'live', 'success', '2026-06-26T14:00Z', NULL, true, NULL);
        UPDATE automation_runs SET summary = 'private', trigger_payload = '{"value":42}' WHERE id = 'draft2';
    `);
    try {
        const row = await find();
        assert.ok(row);
        const test = row.draftTest;
        assert.deepStrictEqual({ ...test, startedAt: new Date(test.startedAt).toISOString() },
            { id: 'draft2', version: 2, mode: 'dry_run', status: 'awaiting_form', startedAt: '2026-06-26T10:00:00.000Z' });
        assert.equal(row.lastStatus, null, 'a test must not become a live run');
        assert.ok(!('draftTest' in (await store.getAutomation('draft') || {})));
        await pg.exec("UPDATE automation_runs SET status = 'error' WHERE id = 'draft3'");
        assert.equal((await find())?.draftTest.status, 'error');
        await pg.exec("UPDATE automations SET live_version = 3 WHERE id = 'draft'");
        assert.ok(!('draftTest' in ((await find()) || {})));
    } finally {
        await pg.exec("DELETE FROM automations WHERE id = 'draft'");
    }
});

test('run cursor round-trips (started_at, id)', () => {
    const row = { started_at: '2026-06-27T10:00:00.000Z', id: 'run-123' };
    const cur = encodeRunCursor(row);
    assert.equal(typeof cur, 'string');
    const back = decodeRunCursor(cur);
    assert.ok(back);
    assert.equal(back.startedAt, '2026-06-27T10:00:00.000Z');
    assert.equal(back.id, 'run-123');
});

test('encodeRunCursor keeps a boundary within the undated tail', () => {
    assert.deepStrictEqual(decodeRunCursor(encodeRunCursor({ id: 'x', started_at: null })), { startedAt: null, id: 'x' });
    assert.equal(encodeRunCursor(null), null);
});

test('paging at individual microseconds continues into and through the undated tail', async () => {
    await pg.exec(`
        INSERT INTO automation_runs (id, automation_id, user_id, version, trigger_kind, mode, status, started_at) VALUES
          ('p-a', 'a1', 'u1', 1, 'manual', 'live', 'success', '2026-06-26T10:00:00.999999Z'),
          ('p-b', 'a1', 'u1', 1, 'manual', 'live', 'success', '2026-06-26T10:00:00.999998Z'),
          ('p-c', 'a1', 'u1', 1, 'manual', 'live', 'queued', NULL),
          ('p-d', 'a1', 'u1', 1, 'manual', 'live', 'queued', NULL);
    `);
    try {
        /** @type {string | null} */
        let cursor = null;
        const seen = [];
        for (let n = 0; n < 8; n++) {
            const page = await store.listRunsForUser('u1', { cursor, limit: 1 });
            seen.push(...ids(page));
            cursor = page.nextCursor;
            if (!cursor) break;
        }
        assert.deepStrictEqual(seen, ['r3', 'r2', 'p-a', 'p-b', 'r1', 'p-d', 'p-c']);
        assert.equal(cursor, null);
    } finally {
        await pg.exec("DELETE FROM automation_runs WHERE id LIKE 'p-%'");
    }
});

test('active includes only visible library rows and the viewer’s own starts on current shares', async () => {
    const scope = { orgId: 'org-9', groupIds: ['project'] };
    await pg.exec(`
        INSERT INTO automation_runs (id, automation_id, user_id, version, trigger_kind, mode, status, started_by_user_id) VALUES
          ('active-a', 'a-legacy', 'u2', 1, 'manual', 'live', 'running', 'u1'),
          ('active-b', 'a-legacy', 'u2', 1, 'manual', 'live', 'running', 'u2'),
          ('active-c', 'a-trash', 'u1', 1, 'manual', 'live', 'queued', 'u1'),
          ('active-d', 'a-other', 'u3', 1, 'manual', 'live', 'queued', 'u1'),
          ('active-e', 'a-legacy', 'u1', 1, 'manual', 'live', 'running', 'u1');
        INSERT INTO automation_shares (id, automation_id, principal_type, principal_id, role) VALUES
          ('s1', 'a-legacy', 'group', 'project', 'edit'), ('s2', 'a-other', 'user', 'u1', 'run');
    `);
    try {
        const listing = async (opts = {}) => (await store.getActiveRunsForUser('u1', opts)).map(row => row.runId).sort();
        assert.deepStrictEqual(await listing(), ['r2-leg']);
        assert.deepStrictEqual(await listing(scope), ['active-a', 'r2-leg']);
        assert.deepStrictEqual(await listing({ orgId: 'org-9', groupIds: [] }), ['r2-leg']);
        await pg.exec("UPDATE automation_shares SET principal_type = 'user', principal_id = 'u1' WHERE id = 's1'");
        assert.deepStrictEqual(await listing({ orgId: 'org-9' }), ['active-a', 'r2-leg']);
        await pg.exec("DELETE FROM automation_shares WHERE id = 's1'");
        assert.deepStrictEqual(await listing(scope), ['r2-leg']);
    } finally {
        await pg.exec("DELETE FROM automation_runs WHERE id LIKE 'active-%'; DELETE FROM automation_shares WHERE id IN ('s1', 's2')");
    }
});

test('decodeRunCursor tolerates garbage → null (falls back to page 1)', () => {
    for (const o of [
        { s: 'bad', i: 'x' }, { s: '2026-02-30T00:00:00.123456Z', i: 'x' },
        { s: '0000-01-01T00:00:00.000Z', i: 'x' }, { s: 1, i: 'x' },
        { s: null, i: { foo: true } }, { s: null, i: 'x\u0000' },
    ]) assert.equal(decodeRunCursor(Buffer.from(JSON.stringify(o)).toString('base64url')), null);
    assert.equal(decodeRunCursor('not-base64!!'), null);
    assert.equal(decodeRunCursor(''), null);
    assert.equal(decodeRunCursor(undefined), null);
    assert.equal(decodeRunCursor(Buffer.from('{"nope":1}').toString('base64url')), null);
});

test("the user scope lists that user's runs, journey heads only, never the trash", async () => {
    assert.deepStrictEqual(ids(await store.listRunsForUser('u1', {})), ['r1', 'r2', 'r3']);
    assert.deepStrictEqual(ids(await store.listRunsForUser('u2', {})), ['r-legacy']);
    // The user scope reads automation_runs.user_id alone: a deleted owner row does not drop their own runs.
    assert.deepStrictEqual(ids(await store.listRunsForUser('gone', {})), ['r-orphan']);
});

test("the org scope: COALESCE over the automation AND its owner's org, and a missing owner row loses nothing", async () => {
    // `a.organization_id = $1` alone would drop every automation created before
    // that column was written; an INNER users join would drop one whose owner is gone.
    assert.deepStrictEqual(ids(await store.listRunsForOrg('org-9', {})), ['r-legacy', 'r-orphan', 'r1', 'r2', 'r3']);
    assert.deepStrictEqual(ids(await store.listRunsForOrg('org-other', {})), ['r-other']);
});

test('the scope builder fails CLOSED for every scope it cannot prove', async () => {
    // Each of these is one missing null-check upstream away from "every run in the database".
    const denied = [
        undefined, null, {}, { user: {} }, { org: {} },
        { user: { userId: null }, org: { orgId: null } },
        { org: { orgId: '' } }, { user: { userId: '' } },
        // Both at once is a caller bug, and "org wins" would be the widening reading.
        { user: { userId: 'u1' }, org: { orgId: 'org-9' } },
    ];
    for (const scope of denied) {
        const out = await idsFor(scope);
        assert.deepStrictEqual(out.rows, [], `scope ${JSON.stringify(scope)} must match nothing`);
        assert.deepStrictEqual(out.params, [], 'a refused scope binds no parameters');
    }
});

test('array and scalar filters narrow the list; status is the JOURNEY status', async () => {
    // A head reads 'success' the moment it hands off: filtering on its own status
    // would file a still-paused form under 'Success'.
    assert.deepStrictEqual(ids(await store.listRunsForUser('u1', { status: ['awaiting_form'] })), ['r2']);
    assert.deepStrictEqual(ids(await store.listRunsForUser('u1', { status: ['success'] })), ['r3']);
    assert.deepStrictEqual(ids(await store.listRunsForUser('u1', { triggerKind: 'manual' })), ['r1', 'r3']);
    assert.deepStrictEqual(ids(await store.listRunsForUser('u1', { mode: ['test'] })), ['r3']);
    assert.deepStrictEqual(ids(await store.listRunsForUser('u1', { sinceTs: '2026-06-26T00:00:00Z', untilTs: '2026-06-27T00:00:00Z' })), ['r1', 'r2']);
    assert.deepStrictEqual(ids(await store.listRunsForOrg('org-9', { kind: 'block' })), ['r-orphan']);
});

test('the org scope INTERSECTS its filters: automationId narrows, it never replaces', async () => {
    assert.deepStrictEqual(ids(await store.listRunsForOrg('org-9', { automationId: 'a1' })), ['r1', 'r2', 'r3']);
    assert.deepStrictEqual(ids(await store.listRunsForOrg('org-9', { automationId: 'a-other' })), [], "another organisation's automation stays out");
});

test('empty or blank filter values are ignored', async () => {
    assert.deepStrictEqual(ids(await store.listRunsForUser('u1', { status: [], triggerKind: '', automationId: null })), ['r1', 'r2', 'r3']);
});

test('runs of automations in the trash are left out, except in the one-automation scope', async () => {
    assert.ok(!ids(await store.listRunsForOrg('org-9', {})).includes('r-trash'));
    assert.deepStrictEqual(ids(await store.listRunsForAutomation('a-trash', {})), ['r-trash']);
});

test('only journey heads are listed, whatever else is filtered, in both scopes', async () => {
    for (const list of [(/** @type {any} */ f) => store.listRunsForUser('u1', f), (/** @type {any} */ f) => store.listRunsForOrg('org-9', f)]) {
        for (const filters of [{}, { status: ['awaiting_form'] }, { automationId: 'a1', triggerKind: 'form' }]) {
            assert.ok(!ids(await list(filters)).includes('r2-leg'), JSON.stringify(filters));
        }
    }
});

test('the runs of Cowork\'s own steps: not in the person\'s list, labelled in the organisation\'s log', async () => {
    await pg.exec(`
        INSERT INTO users (id, username, "organizationId") VALUES ('u-cw', 'u-cw', 'org-cw');
        INSERT INTO cowork_schedules (id, user_id, title, prompt, next_run_at) VALUES ('item-cw', 'u-cw', 'Item', 'p', NOW());
        INSERT INTO automations (id, user_id, title, definition_json, organization_id, cowork_schedule_id) VALUES
            ('a-cw-mine', 'u-cw', 'Mine', '{}', 'org-cw', NULL),
            ('a-cw-steps', 'u-cw', 'Steps', '{}', 'org-cw', 'item-cw');
        INSERT INTO automation_runs (id, automation_id, version, user_id, trigger_kind, mode, status, started_at) VALUES
            ('r-cw-mine', 'a-cw-mine', 1, 'u-cw', 'manual', 'live', 'success', '2026-06-27T10:00:00Z'),
            ('r-cw-steps', 'a-cw-steps', 1, 'u-cw', 'manual', 'live', 'success', '2026-06-27T11:00:00Z');
    `);
    assert.deepStrictEqual(ids(await store.listRunsForUser('u-cw', {})), ['r-cw-mine']);
    const org = await store.listRunsForOrg('org-cw', {});
    assert.deepStrictEqual(org.runs.map((r) => [r.id, r.automationCoworkOwned]).sort(), [['r-cw-mine', false], ['r-cw-steps', true]]);
    assert.deepStrictEqual(ids(await store.listRunsForAutomation('a-cw-steps', {})), ['r-cw-steps'], 'by its own id, as Cowork reads it, the run is there');
});
