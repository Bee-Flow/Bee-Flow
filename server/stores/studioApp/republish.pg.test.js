'use strict';

/**
 * Making an older publication live again (./republish.mts) against a REAL Postgres (PGlite): the
 * published pointer moves in one transaction, the draft stays, a checkpoint or another app's row is
 * not a publication, an unpublished app is refused, and so is an app of a Solution stage.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioApp/republish.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pgliteDb, dbFacade } = require('../../testUtils/pgliteDb');
const { GOLIVE_DDL, GOLIVE_COLUMNS } = require('./goLiveSchema.mts');
const { republishVersion } = require('./republish.mts');

const { pg, db } = pgliteDb();
const managedParts = {
    async assertManagedWrite({ projectId }) {
        if (projectId === 'p_stage') throw Object.assign(new Error('managed'), { code: 'managed_part' });
    },
};
const io = { db: dbFacade(db), ready: async () => {}, managedParts };
// Parts of the store read their database from the shared seam (./deps.js): the same one.
require('./deps').install({ db: io.db, log: { info() {}, warn() {}, error() {}, debug() {} } });

before(async () => {
    await pg.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT, name TEXT, description TEXT, icon TEXT,
        accent_color TEXT, category TEXT, organization_id TEXT, definition JSONB NOT NULL DEFAULT '{}'::jsonb, definition_version INT NOT NULL DEFAULT 1,
        published_definition JSONB, published_version INT, is_published BOOLEAN NOT NULL DEFAULT FALSE, shared_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
        nextcloud_menu BOOLEAN NOT NULL DEFAULT FALSE, published_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await pg.exec(`CREATE TABLE studio_app_versions (id TEXT PRIMARY KEY, app_id TEXT NOT NULL, user_id TEXT NOT NULL,
        definition JSONB NOT NULL, summary TEXT, created_at TIMESTAMPTZ DEFAULT clock_timestamp())`);
    // Publications written before the lanes and the version stamp: the newest takes the app's live
    // version when it holds the live definition; one a deploy moved past keeps none.
    await pg.exec(`
        INSERT INTO studio_apps (id, user_id, published_definition, published_version, is_published) VALUES
            ('app_legacy', 'owner', '{"v":"b"}', 5, TRUE), ('app_deployed', 'owner', '{"v":"deployed"}', 7, TRUE);
        INSERT INTO studio_app_versions (id, app_id, user_id, definition, summary, created_at) VALUES
            ('v_leg_a', 'app_legacy', 'owner', '{"v":"a"}', 'Published', '2026-01-01'),
            ('v_leg_b', 'app_legacy', 'owner', '{"v":"b"}', 'Published', '2026-01-02'),
            ('v_dep', 'app_deployed', 'owner', '{"v":"published"}', 'Published', '2026-01-01');
    `);
    await pg.exec(GOLIVE_DDL);
    for (const sql of GOLIVE_COLUMNS) await pg.exec(sql);
    await pg.exec(`
        INSERT INTO studio_apps (id, user_id, definition, definition_version, published_definition, published_version, is_published, project_id, published_snapshot_id)
        VALUES ('app_1', 'owner', '{"draft":true}', 9, '{"v":"new","theme":{"primary":"#123456"}}', 8, TRUE, NULL, 'v_new'),
               ('app_off', 'owner', '{}', 2, '{"v":"old"}', 1, FALSE, NULL, NULL),
               ('app_stage', 'owner', '{}', 2, '{"v":"new"}', 2, TRUE, 'p_stage', NULL);
        INSERT INTO studio_app_versions (id, app_id, user_id, definition, summary, lane, published_version, data_model, report_id) VALUES
            ('v_old', 'app_1', 'owner', '{"v":"old","theme":{"primary":"#abcdef"}}', 'Published', 'published', 4, '{"tables":[]}', 'glr_1'),
            ('v_new', 'app_1', 'owner', '{"v":"new"}', 'Published', 'published', 8, NULL, NULL),
            ('v_cp', 'app_1', 'owner', '{"v":"checkpoint"}', 'AI change', 'checkpoint', NULL, NULL, NULL),
            ('v_off', 'app_off', 'owner', '{"v":"old"}', 'Published', 'published', 1, NULL, NULL),
            ('v_stage', 'app_stage', 'owner', '{"v":"old"}', 'Published', 'published', 1, NULL, NULL);
    `);
});
after(async () => { await pg.close(); });

const appRow = async (id) => (await pg.query('SELECT * FROM studio_apps WHERE id = $1', [id])).rows[0];

test('the published pointer moves back; the draft stays as it is', async () => {
    const out = await republishVersion(io, 'app_1', 'v_old', 'owner');
    assert.equal(out.ok, true);
    assert.deepEqual(out.before, { publishedVersion: 8, publishedAt: null, snapshotId: 'v_new' });
    assert.deepEqual([out.snapshot.id, out.snapshot.publishedVersion, out.snapshot.reportId], ['v_old', 4, 'glr_1']);
    const row = await appRow('app_1');
    assert.deepEqual(row.published_definition, { v: 'old', theme: { primary: '#abcdef' } });
    assert.equal(row.published_version, 4);
    assert.equal(row.published_snapshot_id, 'v_old');
    assert.equal(row.accent_color, '#abcdef', 'the tile follows the live theme');
    assert.ok(row.published_at, 'the go-live is stamped');
    assert.deepEqual(row.definition, { draft: true }, 'the draft is untouched');
    assert.equal(row.definition_version, 9);
});

test('a checkpoint, another owner and another app\'s snapshot are not publications of this app', async () => {
    assert.equal(await republishVersion(io, 'app_1', 'v_cp', 'owner'), null);
    assert.equal(await republishVersion(io, 'app_1', 'v_old', 'someone_else'), null);
    assert.equal(await republishVersion(io, 'app_1', 'v_off', 'owner'), null);
});

test('an unpublished app is refused and keeps its published copy', async () => {
    assert.deepEqual(await republishVersion(io, 'app_off', 'v_off', 'owner'), { refused: 'not_published' });
    assert.equal((await appRow('app_off')).published_snapshot_id, null);
});

test('the lane migration stamps the newest legacy publication with the live version, and only when it is live', async () => {
    const stamped = (await pg.query(`SELECT id, published_version FROM studio_app_versions WHERE id LIKE 'v_leg_%' OR id = 'v_dep' ORDER BY id`)).rows;
    assert.deepEqual(stamped, [
        { id: 'v_dep', published_version: null },
        { id: 'v_leg_a', published_version: null },
        { id: 'v_leg_b', published_version: 5 },
    ]);
});

test('an older publication without a version number is refused; the live version stays known', async () => {
    assert.deepEqual(await republishVersion(io, 'app_legacy', 'v_leg_a', 'owner'), { refused: 'unversioned' });
    const row = await appRow('app_legacy');
    assert.deepEqual([row.published_version, row.published_definition], [5, { v: 'b' }]);
    const out = await republishVersion(io, 'app_legacy', 'v_leg_b', 'owner');
    assert.equal(out.ok, true);
    assert.equal((await appRow('app_legacy')).published_version, 5);
});

test('an app of a Solution stage is refused by the managed-write guard', async () => {
    await assert.rejects(republishVersion(io, 'app_stage', 'v_stage', 'owner'), /managed/);
    assert.deepEqual((await appRow('app_stage')).published_definition, { v: 'new' });
});
