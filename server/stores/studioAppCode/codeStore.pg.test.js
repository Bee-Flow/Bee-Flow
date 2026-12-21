'use strict';

/**
 * The code store against a REAL Postgres (PGlite, in-process), with the DDL the server ships.
 *
 * Run: cd server && node --test stores/studioAppCode/codeStore.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb } = require('../../testUtils/pgliteDb');
const { makeCodeStore, treeHashOf } = require('./codeStore.mts');
const { CODE_DDL } = require('../ddl/studio-app-code-2026-12.js');

const { pg, db } = pgliteDb();
const store = makeCodeStore({ query: db.query, withTransaction: db.tx });
const write = (appId, path, text, extra = {}) => store.writeFile({ orgId: 'org_a', appId, path, text, userId: 'u_owner', origin: 'ai', ...extra });
const build = (treeHash, buildId) => ({ buildId, treeHash, status: 'ok', diagnostics: [], artifacts: {}, sourcemaps: {}, imports: {}, toolchain: 't', createdBy: 'u_owner' });

before(async () => {
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, definition JSONB, published_definition JSONB)');
    await pg.exec('CREATE TABLE studio_app_versions (app_id TEXT NOT NULL, definition JSONB NOT NULL)');
    await pg.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_a', 'owner'), ('app_b', 'owner')");
    for (const sql of CODE_DDL) await pg.exec(sql);
});
after(async () => { await pg.close(); });

test('a file is written, read back, and versioned per file; an unchanged write keeps its version', async () => {
    const first = await write('app_a', 'components/A/index.tsx', 'export default 1;', { expectedVersion: 0 });
    assert.equal(first.ok, true);
    assert.equal(first.fileVersion, 1);
    const read = await store.readFile('app_a', 'components/A/index.tsx');
    assert.equal(read.text, 'export default 1;');
    assert.equal(read.origin, 'ai');
    const same = await write('app_a', 'components/A/index.tsx', 'export default 1;', { expectedVersion: 1 });
    assert.equal(same.fileVersion, 1, 'the same bytes are no new version');
    const next = await write('app_a', 'components/A/index.tsx', 'export default 2;', { expectedVersion: 1 });
    assert.equal(next.fileVersion, 2);
});

test('compare and set per file: a stale version or a second create is a conflict that changes nothing', async () => {
    await write('app_a', 'lib/x.ts', 'export const x = 1;', { expectedVersion: 0 });
    const twice = await write('app_a', 'lib/x.ts', 'export const x = 9;', { expectedVersion: 0 });
    assert.deepEqual(twice, { ok: false, conflict: true, current: 1 });
    const stale = await write('app_a', 'lib/x.ts', 'export const x = 9;', { expectedVersion: 7 });
    assert.equal(stale.ok, false);
    assert.equal((await store.readFile('app_a', 'lib/x.ts')).text, 'export const x = 1;');
    // A builder on another file is not in the way.
    assert.equal((await write('app_a', 'lib/y.ts', 'export const y = 1;', { expectedVersion: 0 })).ok, true);
});

test('another app never sees the files, trees or builds of this one', async () => {
    assert.equal(await store.readFile('app_b', 'lib/x.ts'), null);
    assert.deepEqual(await store.listFiles('app_b'), []);
    const tree = await store.snapshotTree('app_a');
    assert.equal(await store.getTree('app_b', tree.treeHash), null);
    await store.saveBuild('app_a', build(tree.treeHash, 'sha256:build_a'));
    assert.equal(await store.getBuild('app_b', 'sha256:build_a'), null);
    const blob = (await store.listFiles('app_a'))[0].sha256;
    assert.equal(await store.getBlob('app_b', blob), null);
});

test('a tree is the working tree by hash; restoring it puts the files back', async () => {
    const tree = await store.snapshotTree('app_a');
    assert.equal(tree.treeHash, treeHashOf(tree.entries));
    await write('app_a', 'lib/x.ts', 'export const x = 2;');
    await write('app_a', 'lib/new.ts', 'export {};');
    assert.equal(await store.restoreTree('app_a', tree.treeHash, 'u_owner'), true);
    assert.equal((await store.readFile('app_a', 'lib/x.ts')).text, 'export const x = 1;');
    assert.equal(await store.readFile('app_a', 'lib/new.ts'), null);
    assert.deepEqual(Object.keys(await store.treeTexts('app_a', tree.treeHash)).sort(), ['components/A/index.tsx', 'lib/x.ts', 'lib/y.ts']);
    assert.ok(await store.totalBytes('app_a') > 0);
});

test('prune keeps every build a stored version pins, and the bytes it needs', async () => {
    const kept = await store.snapshotTree('app_a');
    const bundle = await store.putBlob('org_a', 'app_a', 'bundle-kept');
    await store.saveBuild('app_a', { ...build(kept.treeHash, 'sha256:kept'), artifacts: { bundle } });
    await write('app_a', 'lib/x.ts', 'export const x = 3;');
    const dropped = await store.snapshotTree('app_a');
    const gone = await store.putBlob('org_a', 'app_a', 'bundle-dropped');
    await store.saveBuild('app_a', { ...build(dropped.treeHash, 'sha256:dropped'), artifacts: { bundle: gone } });

    const out = await store.prune('app_a', { builds: ['sha256:kept'], trees: [kept.treeHash] });
    assert.ok(out.builds >= 1);
    assert.ok(await store.getBuild('app_a', 'sha256:kept'), 'the pinned build stays');
    assert.equal(await store.getBuild('app_a', 'sha256:dropped'), null);
    assert.ok(await store.getBlob('app_a', bundle), 'its bundle stays');
    assert.equal(await store.getBlob('app_a', gone), null, 'an unreferenced bundle goes');
    assert.ok(await store.treeTexts('app_a', kept.treeHash), 'the pinned tree is whole');
});

test('a late failed build cannot displace a green one, content-addressed repair restores identical bytes only', async () => {
    const source = 'export const page = 2;';
    const { sha256 } = await write('app_b', 'page.ts', source);
    const tree = await store.snapshotTree('app_b');
    const good = { ...build(tree.treeHash, 'sha256:concurrent'), artifacts: { bundle: sha256 } };
    await store.saveBuild('app_b', good);
    await store.saveBuild('app_b', { ...good, status: 'failed', artifacts: {} });
    const different = await store.putBlob('org_a', 'app_b', 'different output');
    assert.equal(await store.saveBuild('app_b', { ...good, artifacts: { bundle: different } }), false);
    assert.equal((await store.getBuild('app_b', good.buildId)).artifacts.bundle, sha256);
    await pg.query('UPDATE studio_app_code_blobs SET content = $1 WHERE app_id = $2 AND sha256 = $3', [Buffer.from('damaged'), 'app_b', sha256]);
    assert.equal(await store.treeTexts('app_b', tree.treeHash), null);
    await store.putBlob('org_a', 'app_b', source);
    assert.deepEqual(await store.treeTexts('app_b', tree.treeHash), { 'page.ts': source });
    await pg.query('UPDATE studio_app_code_trees SET entries = $1 WHERE app_id = $2 AND tree_hash = $3', ['[]', 'app_b', tree.treeHash]);
    assert.equal(await store.treeTexts('app_b', tree.treeHash), null);
});

test('history protects the newest 51 green builds and five failed attempts plus all older pins', async () => {
    const id = 'app_history';
    await pg.query('INSERT INTO studio_apps (id, user_id) VALUES ($1,$2)', [id, 'owner']);
    const main = await store.snapshotTree(id);
    await pg.query(`INSERT INTO studio_app_code_builds (app_id, tree_hash, build_id, status, toolchain, created_at)
        SELECT $1, $2, status || n, status, 'compiler', NOW() - n * INTERVAL '1 hour'
        FROM generate_series(1,60) n CROSS JOIN (VALUES ('ok'), ('failed')) s(status)`, [id, main.treeHash]);
    await pg.query('INSERT INTO studio_app_versions (app_id, definition) VALUES ($1,$2)', [id, { code: { build: 'ok60' } }]);
    const out = await store.prune(id, { builds: [], trees: [], history: true });
    assert.equal(out.builds, 120 - 51 - 5 - 1);
    for (const key of ['ok1', 'ok51', 'ok60', 'failed5']) assert.ok(await store.getBuild(id, key), key);
    for (const key of ['ok52', 'failed6']) assert.equal(await store.getBuild(id, key), null);
});

test('an error reading history cancels cleanup instead of treating retained builds as abandoned', async () => {
    const id = 'app_retained';
    await pg.query('INSERT INTO studio_apps (id, user_id) VALUES ($1,$2)', [id, 'owner']);
    const tree = await store.snapshotTree(id);
    await store.saveBuild(id, build(tree.treeHash, 'saved'));
    const unavailable = makeCodeStore({ query: db.query, withTransaction: fn => db.tx(client => fn({
        query: (sql, params) => {
            if (sql.includes('studio_app_versions')) throw Error('History unavailable');
            return client.query(sql, params);
        },
    })) });
    await assert.rejects(unavailable.prune(id, { builds: [], trees: [] }), /History unavailable/);
    assert.ok(await store.getBuild(id, 'saved'));
    assert.ok(await store.getTree(id, tree.treeHash));
});
