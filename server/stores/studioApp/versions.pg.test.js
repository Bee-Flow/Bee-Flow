'use strict';

/**
 * The version-row writer against a REAL Postgres (PGlite, in-process):
 * `skipIfSameAsNewest` compares with jsonb equality, which the in-memory
 * stand-in of studioAppStore.test.js cannot judge (key order). The store's
 * collaborators come in through its own seam (./deps.js install), and the
 * writer runs on the caller's client, as the publish path runs it.
 *
 * Run: cd server && node --test stores/studioApp/versions.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb, dbFacade } = require('../../testUtils/pgliteDb');

const { pg, db } = pgliteDb();
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
require('./deps').install({ db: { ...dbFacade(db), exec: async (sql) => { await pg.exec(sql); } }, log: quiet });
const { createVersionSnapshot } = require('./versions');

const client = { query: db.query };
const write = (appId, definition, summary, opts = {}) => createVersionSnapshot(appId, 'owner', definition, summary, { client, ...opts });

// The column default production has (NOW(), the transaction's start): the writer itself must
// make every row of an app strictly newer than the one before it, also inside one transaction.
before(async () => {
    await pg.exec(`CREATE TABLE studio_app_versions (
        id TEXT PRIMARY KEY, app_id TEXT NOT NULL, user_id TEXT NOT NULL,
        definition JSONB NOT NULL, summary TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        lane TEXT NOT NULL DEFAULT 'checkpoint'
    )`);
});
after(async () => { await pg.close(); });

const rows = async (appId) => (await pg.query(
    'SELECT summary, definition FROM studio_app_versions WHERE app_id = $1 ORDER BY created_at, id', [appId],
)).rows;

test('skipIfSameAsNewest writes nothing when the newest row holds the same definition', async () => {
    const first = await write('app_1', { a: 1, b: { c: 2 } }, 'AI checkpoint — before plan');
    assert.equal(typeof first, 'string');
    // Same content, other key order: jsonb equality calls it the same.
    assert.equal(await write('app_1', { b: { c: 2 }, a: 1 }, 'AI change', { skipIfSameAsNewest: true }), null);
    assert.deepEqual((await rows('app_1')).map((r) => r.summary), ['AI checkpoint — before plan']);
});

test('skipIfSameAsNewest still writes a changed definition, and the first row of an app', async () => {
    assert.equal(typeof await write('app_1', { a: 2 }, 'AI change', { skipIfSameAsNewest: true }), 'string');
    assert.equal(typeof await write('app_2', '{"x":1}', 'AI build finished', { skipIfSameAsNewest: true }), 'string');
    assert.deepEqual((await rows('app_1')).map((r) => r.summary), ['AI checkpoint — before plan', 'AI change']);
    assert.deepEqual((await rows('app_2')).map((r) => r.definition), [{ x: 1 }]);
});

test('without the option an identical row is still written (publish and phase checkpoints unchanged)', async () => {
    await write('app_3', { a: 1 }, 'Published');
    await write('app_3', { a: 1 }, 'Published');
    assert.equal((await rows('app_3')).length, 2);
});

/** STUDIO_APP_MAX_VERSIONS for one test. */
const checkpointCap = (t, value) => {
    process.env.STUDIO_APP_MAX_VERSIONS = value;
    t.after(() => { delete process.env.STUDIO_APP_MAX_VERSIONS; });
};

test('21 checkpoints after two publications keep both publications; the oldest checkpoint goes', async (t) => {
    checkpointCap(t, '20');
    await write('app_4', { v: 'old' }, 'Published');
    await write('app_4', { v: 'live' }, 'Published');
    for (let i = 0; i < 21; i += 1) await write('app_4', { turn: i }, 'AI change');
    const kept = await rows('app_4');
    assert.equal(kept.filter((r) => r.summary === 'AI change').length, 20, 'the checkpoints keep the cap');
    assert.deepEqual(kept.filter((r) => r.summary === 'Published').map((r) => r.definition), [{ v: 'old' }, { v: 'live' }], 'a checkpoint never pushes a publication out');
    assert.deepEqual(kept.filter((r) => r.summary === 'AI change')[0].definition, { turn: 1 }, 'the oldest checkpoint went');
});

const lanes = async (appId) => (await pg.query(
    'SELECT lane, count(*)::int AS n FROM studio_app_versions WHERE app_id = $1 GROUP BY lane ORDER BY lane', [appId],
)).rows;

test('thirty AI turns prune no published snapshot', async (t) => {
    checkpointCap(t, '20');
    for (let i = 0; i < 5; i += 1) await write('app_5', { pub: i }, 'Published');
    for (let i = 0; i < 30; i += 1) await write('app_5', { turn: i }, 'AI change');
    assert.deepEqual(await lanes('app_5'), [{ lane: 'checkpoint', n: 20 }, { lane: 'published', n: 5 }]);
});

test('with STUDIO_APP_MAX_VERSIONS at 500 an app keeps 500 checkpoints, and none pushes a publication out', async (t) => {
    checkpointCap(t, '500');
    await write('app_7', { v: 'live' }, 'Published');
    for (let i = 0; i < 502; i += 1) await write('app_7', { turn: i }, 'AI change');
    assert.deepEqual(await lanes('app_7'), [{ lane: 'checkpoint', n: 500 }, { lane: 'published', n: 1 }]);
    const oldest = (await rows('app_7')).find((r) => r.summary === 'AI change');
    assert.deepEqual(oldest.definition, { turn: 2 }, 'the two oldest checkpoints went');
    const { checkpointVersionsMax } = require('./versions');
    delete process.env.STUDIO_APP_MAX_VERSIONS;
    assert.equal(checkpointVersionsMax(), 200, 'the default');
    process.env.STUDIO_APP_MAX_VERSIONS = '0';
    assert.equal(checkpointVersionsMax(), 0, '0 keeps every checkpoint');
});

test('the published lane keeps STUDIO_APP_PUBLISHED_VERSIONS; 0 keeps every publication', async (t) => {
    t.after(() => { delete process.env.STUDIO_APP_PUBLISHED_VERSIONS; });
    process.env.STUDIO_APP_PUBLISHED_VERSIONS = '3';
    for (let i = 0; i < 5; i += 1) await write('app_6', { pub: i }, 'Published');
    assert.deepEqual((await rows('app_6')).map((r) => r.definition), [{ pub: 2 }, { pub: 3 }, { pub: 4 }], 'the oldest publications went, the newest stays');
    process.env.STUDIO_APP_PUBLISHED_VERSIONS = '0';
    for (let i = 5; i < 130; i += 1) await write('app_6', { pub: i }, 'Published');
    assert.deepEqual(await lanes('app_6'), [{ lane: 'published', n: 128 }], 'with 0 no publication is pruned');
});

// ── Restoring ───────────────────────────────────────────────────────

const { restoreVersion } = require('./versions');
const { classifyVersionSummary } = require('./versionKinds.mts');

/** The io a guarded writer takes: this database, no schema init, no managed parts. */
const io = { ready: async () => {}, db: dbFacade(db), managedParts: { assertManagedWrite: async () => {} } };

const appRow = async (id, definition) => {
    await pg.exec(`CREATE TABLE IF NOT EXISTS studio_apps (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT, definition JSONB NOT NULL,
        definition_version INT NOT NULL DEFAULT 1, updated_at TIMESTAMPTZ
    )`);
    await pg.query('INSERT INTO studio_apps (id, user_id, definition) VALUES ($1, $2, $3::jsonb)', [id, 'owner', JSON.stringify(definition)]);
};

/** The history of an app, newest first, as the kind and step the listing gives each row. */
const history = async (appId) => (await pg.query(
    'SELECT summary, lane, definition FROM studio_app_versions WHERE app_id = $1 ORDER BY created_at DESC, id', [appId],
)).rows.map((r) => ({ ...classifyVersionSummary(r.summary, r.lane), definition: r.definition }));

test('restoring keeps the draft as it was and adds the restored version at the top of the history', async () => {
    await appRow('app_r', { draft: 'mine' });
    const published = await write('app_r', { draft: 'v1' }, 'Published');
    const restored = await restoreVersion(io, 'app_r', published, 'owner');
    assert.deepEqual(restored.definition, { draft: 'v1' });
    assert.deepEqual((await history('app_r')).map((v) => [v.kind, v.step, v.restoredFromId ?? null, v.definition]), [
        ['restore', 'restored', published, { draft: 'v1' }],
        ['autosave', 'before_restore', published, { draft: 'mine' }],
        ['published', 'published', null, { draft: 'v1' }],
    ]);
});

test('the restored version is on top of the draft saved before it, every time', async () => {
    // Both rows are written in one transaction; with equal stamps the random id would decide.
    for (let i = 0; i < 12; i += 1) {
        const appId = `app_order_${i}`;
        await appRow(appId, { draft: `mine ${i}` });
        const published = await write(appId, { draft: 'v1' }, 'Published');
        await restoreVersion(io, appId, published, 'owner');
        assert.deepEqual((await history(appId)).map((v) => v.step), ['restored', 'before_restore', 'published'], appId);
    }
});

test('a draft that the newest entry already holds is not saved twice before a restore', async () => {
    await appRow('app_s', { draft: 'same' });
    const older = await write('app_s', { draft: 'older' }, 'AI change');
    await write('app_s', { draft: 'same' }, 'AI change');
    await restoreVersion(io, 'app_s', older, 'owner');
    assert.deepEqual((await history('app_s')).map((v) => v.step), ['restored', 'change', 'change']);
});

test('a version of another app restores nothing and writes no entry', async () => {
    await appRow('app_t', { draft: 'kept' });
    const elsewhere = await write('app_r', { other: true }, 'Checkpoint');
    assert.equal(await restoreVersion(io, 'app_t', elsewhere, 'owner'), null);
    assert.deepEqual(await history('app_t'), []);
});

const { listVersionsOn } = require('./versions');

test('never published: restoring keeps the draft, and the list the owner sees shows both new entries', async () => {
    await appRow('app_u', { draft: 'unpublished heading' });
    const checkpoint = await write('app_u', { draft: 'start' }, 'AI change');
    // A builder's row holds the same draft: it is not in the owner's list, so it cannot stand in for it.
    await createVersionSnapshot('app_u', 'builder', { draft: 'unpublished heading' }, 'AI change', { client });
    await restoreVersion(io, 'app_u', checkpoint, 'owner');
    const listed = await listVersionsOn(dbFacade(db), 'app_u', 'owner');
    assert.deepEqual(listed.map((v) => [v.step, v.restoredFromId ?? null]), [['restored', checkpoint], ['before_restore', checkpoint], ['change', null]]);
    const kept = await pg.query('SELECT definition FROM studio_app_versions WHERE id = $1', [listed[1].id]);
    assert.deepEqual(kept.rows[0].definition, { draft: 'unpublished heading' }, 'the draft as it was can be restored from the list');
});
