'use strict';

/** Actual PostgreSQL row and advisory locks. Each case owns a fresh, disposable schema. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { pgRacePool, waitForLock } = require('../../testUtils/pgRace.mts');
const { runTransaction } = require('../../utils/txRollback');
const { CODE_DDL } = require('../ddl/studio-app-code-2026-12');
const { makeCodeStore } = require('../studioAppCode/codeStore.mts');
const { makeStudioAppWriters } = require('../studioAppStore');
const { mapAppRow } = require('./rowMappers');
const { GOLIVE_DDL, GOLIVE_COLUMNS } = require('./goLiveSchema.mts');
const { goLiveGate } = require('../../appStudio/goLive/gate.mts');
const { gateWorld } = require('../../appStudio/goLive/goLive.testkit');
const { orgKey } = require('../../appStudio/goLive/policy.mts');

const APP = 'release';
const OWNER = 'owner';
const ORG = 'team';

async function setup(a) {
    await a.query(`
        CREATE TABLE studio_apps (
            id TEXT PRIMARY KEY, user_id TEXT, organization_id TEXT, project_id TEXT, shared_groups JSONB,
            definition JSONB, definition_version INT, published_definition JSONB, is_published BOOLEAN,
            published_at TIMESTAMPTZ, updated_at TIMESTAMPTZ, accent_color TEXT
        );
        CREATE TABLE studio_app_versions (
            id TEXT PRIMARY KEY, user_id TEXT, app_id TEXT REFERENCES studio_apps(id),
            definition JSONB, summary TEXT, created_at TIMESTAMPTZ
        );
        CREATE TABLE config (key TEXT PRIMARY KEY, value JSONB);
        CREATE TABLE studio_app_data_meta (app_id TEXT PRIMARY KEY, owner_user_id TEXT, model JSONB);
    `);
    const ddl = [
        GOLIVE_DDL, ...GOLIVE_COLUMNS, require('./schema').APP_TESTS_DDL,
        require('./testFixtures.mts').FIXTURES_DDL, require('./testBaselines.mts').BASELINES_DDL, ...CODE_DDL,
    ];
    for (const statement of ddl) await a.query(statement);
    const result = await a.query(`INSERT INTO studio_apps (id, user_id, organization_id, definition, definition_version, is_published)
        VALUES ($1, $2, $3, '{}', 7, false) RETURNING *`, [APP, OWNER, ORG]);
    await a.query("INSERT INTO studio_app_data_meta VALUES ($1, $2, '{}')", [APP, OWNER]);
    return mapAppRow(result.rows[0]);
}

async function pair(t, pool) {
    const schema = '"release_' + randomUUID() + '"';
    const a = await pool.connect();
    const b = await pool.connect();
    t.after(async () => {
        await a.query('ROLLBACK');
        await b.query('ROLLBACK');
        await a.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
        a.release(true);
        b.release(true);
    });
    await a.query('CREATE SCHEMA ' + schema);
    for (const client of [a, b]) await client.query(`SET search_path TO ${schema}; SET lock_timeout TO '8s'`);
    const app = await setup(a);
    const db = { query: b.query.bind(b), withTransaction: fn => runTransaction({ query: b.query.bind(b), release() {} }, fn) };
    const writers = makeStudioAppWriters(db, { managedParts: { assertManagedWrite() {} } });
    async function afterCommit(pending) {
        const outcome = pending.then(value => ({ value }), error => ({ error }));
        try {
            await waitForLock(pool, a.processID, b.processID);
            await a.query('COMMIT');
        } catch (error) {
            await a.query('ROLLBACK');
            const earlier = await outcome;
            throw earlier.error || error;
        }
        const result = await outcome;
        if (result.error) throw result.error;
        return result.value;
    }
    return { a, app, store: makeCodeStore(db), writers, afterCommit };
}

async function approved({ app, writers }) {
    const world = gateWorld({ published: false });
    world.model = {};
    const verdict = await goLiveGate({ app, def: app.definition, actorId: OWNER }, world.deps);
    assert.ok(verdict.ok, JSON.stringify(verdict));
    return () => writers.setStudioAppPublished(APP, true, OWNER, [], ORG, app.definition, app.definitionVersion, verdict.guard);
}

test('Studio release changes under concurrent writers', async t => {
    const pool = await pgRacePool(t, 'Studio release');
    if (!pool) return;

    await t.test('a model update already in flight invalidates the previously approved publication', async t => {
        const ctx = await pair(t, pool);
        const publish = await approved(ctx);
        await ctx.a.query('BEGIN');
        await ctx.a.query('SELECT id FROM studio_apps WHERE id = $1 FOR KEY SHARE', [APP]);
        await ctx.a.query('UPDATE studio_app_data_meta SET model = $1', [{ businessRules: { active: [], activeVersion: 3 } }]);
        assert.equal(await ctx.afterCommit(publish()), false);
        const snapshots = await ctx.a.query('SELECT id FROM studio_app_versions');
        assert.equal(snapshots.rowCount, 0);
    });

    await t.test('a newly created organisation policy is visible before a waiting publication commits', async t => {
        const ctx = await pair(t, pool);
        const publish = await approved(ctx);
        const key = orgKey(ORG);
        await ctx.a.query('BEGIN');
        await ctx.a.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
        await ctx.a.query('INSERT INTO config VALUES ($1,$2)', [key, { minimum: 'block' }]);
        assert.equal(await ctx.afterCommit(publish()), false);
        const app = await ctx.a.query('SELECT is_published FROM studio_apps');
        assert.equal(app.rows[0].is_published, false);
        await ctx.a.query('DELETE FROM config');
        assert.equal(await publish(), true);
        const attached = await ctx.a.query(`SELECT r.verdict FROM studio_apps a
            JOIN studio_app_versions v ON v.id = a.published_snapshot_id
            JOIN studio_app_golive_reports r ON r.id = v.report_id`);
        assert.deepEqual(attached.rows, [{ verdict: 'passed' }]);
    });

    await t.test('cleanup refreshes version references after an in-flight checkpoint', async t => {
        const { a, store, afterCommit } = await pair(t, pool);
        const sha256 = await store.putBlob(ORG, APP, 'export const total = 4');
        const { treeHash } = await store.snapshotVariant(APP, [{ path: 'src/amount.ts', sha256 }]);
        const stale = await store.pinnedRefs(APP);
        await a.query('BEGIN');
        await a.query('SELECT id FROM studio_apps WHERE id = $1 FOR UPDATE', [APP]);
        await a.query("INSERT INTO studio_app_versions (id, user_id, app_id, definition) VALUES ('old',$1,$2,$3)",
            [OWNER, APP, { code: { tree: treeHash } }]);
        assert.deepEqual(await afterCommit(store.prune(APP, stale)), { builds: 0, trees: 0, blobs: 0 });
        assert.ok(await store.treeTexts(APP, treeHash));
    });

    await t.test('a late restore leaves a newer file edit and its definition untouched', async t => {
        const { a, store, writers, afterCommit } = await pair(t, pool);
        const source = { appId: APP, orgId: ORG, path: 'src/amount.ts', userId: OWNER, origin: 'person' };
        await store.writeFile({ ...source, text: 'export const n = 1' });
        const { treeHash } = await store.snapshotTree(APP);
        await a.query("INSERT INTO studio_app_versions (id, user_id, app_id, definition) VALUES ('first',$1,$2,$3)",
            [OWNER, APP, { code: { tree: treeHash } }]);
        await store.writeFile({ ...source, text: 'export const n = 2' });
        const draft = { code: { tree: (await store.snapshotTree(APP)).treeHash } };
        await a.query('UPDATE studio_apps SET definition = $1', [draft]);
        const changed = await store.putBlob(ORG, APP, 'export const n = 3');
        await a.query('BEGIN');
        await a.query('UPDATE studio_app_code_files SET sha256 = $1, file_version = 3', [changed]);
        const restore = writers.restoreVersion(APP, 'first', OWNER, { expectedVersion: 7 });
        assert.deepEqual(await afterCommit(restore), { refused: 'project_changed' });
        assert.equal((await store.readFile(APP, source.path)).sha256, changed);
        const updated = await a.query('SELECT definition FROM studio_apps');
        assert.deepEqual(updated.rows, [{ definition: draft }]);
    });
});
