// @typecheck
/**
 * Studio App data store cross-tenant IDOR regression tests, against a real
 * Postgres (PGlite behind db.js's pool, testUtils/pglitePool.js).
 *
 * Every mutation of App Studio data metadata is owner-scoped, so a foreign
 * app, dataset or attachment id can never be written through by guessing it:
 *   • studio_app_data_meta / _datasets / _attachments are matched on
 *     owner_user_id;
 *   • studio_app_members has no owner column, so its mutations are gated by
 *     an ownsApp() check on studio_apps.user_id.
 *
 * saveDataModel's owner path runs through makeDataModelSaver with the real
 * client and a no-op migration (testUtils/pgliteDataModelSaver.js) (the per-app engine is not under test here; an
 * unchanged model plans no DDL).
 *
 * Run: cd server && node --test stores/studioAppDataStore.idor.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { pg, close, saveDataModel, init } = require('../testUtils/pgliteDataModelSaver').pgliteDataModelSaver();
const store = require('./studioAppDataStore');

const VALID_MODEL = {
    modelVersion: 1,
    tables: [{
        id: 'tbl_aaaaaa', key: 'people', name: 'People', icon: null,
        fields: [{ id: 'fld_aaaaaa', key: 'title', type: 'text', required: false, unique: false }],
        access: { default: 'app', roles: {}, rowFilters: {} },
    }],
    roles: [], roleMapping: { default: 'app', byGroup: {} },
};
const incoming = () => structuredClone(VALID_MODEL);

test.before(async () => {
    await init();
    await pg.query("INSERT INTO studio_apps (id, user_id, name) VALUES ('app-alice', 'alice', 'A'), ('app-bob', 'bob', 'B')");
    await pg.query(
        `INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version)
         VALUES ('app-alice', 'alice', $1::jsonb, 1)`,
        [JSON.stringify(VALID_MODEL)],
    );
    await pg.query("INSERT INTO studio_app_table_stats (app_id, table_key, data_version, row_count) VALUES ('app-alice', 'people', 3, 2)");
    await pg.exec(`
        INSERT INTO studio_app_datasets (id, app_id, owner_user_id, name) VALUES ('ds-alice', 'app-alice', 'alice', 'A'), ('ds-bob', 'app-bob', 'bob', 'B');
        INSERT INTO studio_app_members (app_id, user_id, role_key) VALUES ('app-alice', 'm1', 'editor');
        INSERT INTO studio_app_attachments (id, app_id, owner_user_id, record_id, field_key, mime_type, sha256, size) VALUES
            ('att-alice', 'app-alice', 'alice', 'r1', 'f', 'image/png', 'x', 1),
            ('att-bob', 'app-bob', 'bob', 'r2', 'f', 'image/png', 'y', 1);
    `);
});
test.after(close);

const one = async (sql, params) => (await pg.query(sql, params)).rows[0];
const meta = (appId) => one(`SELECT owner_user_id, model_version,
    (SELECT jsonb_object_agg(table_key, data_version) FROM studio_app_table_stats WHERE app_id = m.app_id) AS data_versions,
    (SELECT jsonb_object_agg(table_key, row_count) FROM studio_app_table_stats WHERE app_id = m.app_id) AS row_counts
    FROM studio_app_data_meta m WHERE app_id = $1`, [appId]);

// ── saveDataModel ─────────────────────────────────────────────────

test('saveDataModel: a foreign app with no meta is refused and no meta row appears', async () => {
    assert.deepStrictEqual(await saveDataModel('app-bob', 'alice', incoming()), { ok: false, notFound: true });
    assert.deepStrictEqual(await store.saveDataModel('app-bob', 'alice', incoming()), { ok: false, notFound: true });
    assert.strictEqual(await meta('app-bob'), undefined);
});

test('saveDataModel: a meta row owned by another user is refused (no clobber)', async () => {
    const before = await meta('app-alice');
    assert.deepStrictEqual(await saveDataModel('app-alice', 'bob', incoming()), { ok: false, notFound: true });
    assert.deepStrictEqual(await meta('app-alice'), before);
});

test('saveDataModel: a reserved role mapping cannot change the stored model or version', async () => {
    const before = await meta('app-alice');
    const model = { ...incoming(), roles: [{ key: 'owner', label: 'Owner' }] };
    for (const roleMapping of [{ default: 'owner' }, { byGroup: { staff: 'owner' } }]) {
        const result = await saveDataModel('app-alice', 'alice', { ...model, roleMapping });
        assert.ok(!result.ok && result.invalid);
    }
    assert.deepStrictEqual(await meta('app-alice'), before);
    assert.deepStrictEqual((await one("SELECT model FROM studio_app_data_meta WHERE app_id = 'app-alice'")).model, VALID_MODEL);
});

test('saveDataModel: the owner saves; the meta row and the studio_apps mirror move', async () => {
    const res = await saveDataModel('app-alice', 'alice', incoming());
    assert.strictEqual(res.ok, true);
    assert.strictEqual((await meta('app-alice')).model_version, res.version);
    assert.strictEqual((await one("SELECT data_model_version FROM studio_apps WHERE id = 'app-alice'")).data_model_version, res.version);
    assert.notStrictEqual((await one("SELECT data_model_version FROM studio_apps WHERE id = 'app-bob'")).data_model_version, res.version);
});

// ── bumpDataVersion / setRowCount ─────────────────────────────────

test('bumpDataVersion and setRowCount for a foreign owner answer null and write nothing', async () => {
    const before = await meta('app-alice');
    assert.strictEqual(await store.bumpDataVersion('app-alice', 'people', 'bob'), null);
    assert.strictEqual(await store.setRowCount('app-alice', 'people', 5, 'bob'), null);
    assert.deepStrictEqual(await meta('app-alice'), before);
});

test('bumpDataVersion and setRowCount for the owner write their counter', async () => {
    const before = await meta('app-alice');
    await store.bumpDataVersion('app-alice', 'people', 'alice');
    await store.setRowCount('app-alice', 'people', 5, 'alice');
    const after = await meta('app-alice');
    assert.ok(Number(after.data_versions.people) > Number(before.data_versions.people || 0));
    assert.strictEqual(Number(after.row_counts.people), 5);
});

// ── Datasets ──────────────────────────────────────────────────────

test('createDataset records the caller as owner', async () => {
    const ds = await store.createDataset('app-alice', 'alice', { name: 'X' });
    assert.strictEqual((await one('SELECT owner_user_id FROM studio_app_datasets WHERE id = $1', [ds.id])).owner_user_id, 'alice');
});

test("a dataset of another owner can't be read, renamed or deleted", async () => {
    assert.strictEqual(await store.getDataset('ds-bob', 'app-bob', 'alice'), null);
    assert.strictEqual(await store.getDataset('ds-bob', 'app-alice', 'alice'), null, 'nor through an app the caller owns');
    assert.strictEqual(await store.updateDataset('ds-bob', 'app-bob', 'alice', { name: 'hax' }), null);
    assert.strictEqual(await store.deleteDataset('ds-bob', 'app-bob', 'alice'), false);
    assert.strictEqual(await store.deleteDataset('ds-bob', 'app-alice', 'alice'), false);
    assert.deepStrictEqual(await one("SELECT name FROM studio_app_datasets WHERE id = 'ds-bob'"), { name: 'B' });
});

test('the owner reads, renames and deletes their own dataset', async () => {
    assert.ok(await store.getDataset('ds-alice', 'app-alice', 'alice'));
    assert.ok(await store.updateDataset('ds-alice', 'app-alice', 'alice', { name: 'Y' }));
    assert.deepStrictEqual(await one("SELECT name FROM studio_app_datasets WHERE id = 'ds-alice'"), { name: 'Y' });
    const extra = await store.createDataset('app-alice', 'alice', { name: 'Z' });
    assert.strictEqual(await store.deleteDataset(extra.id, 'app-alice', 'alice'), true);
    assert.strictEqual(await one('SELECT 1 FROM studio_app_datasets WHERE id = $1', [extra.id]), undefined);
});

// ── Members (ownsApp-gated) ───────────────────────────────────────

test('member mutations by someone who does not own the app change nothing', async () => {
    assert.strictEqual(await store.addMember('app-alice', 'bob', 'evil', 'admin'), null);
    assert.strictEqual(await store.removeMember('app-alice', 'bob', 'm1'), false);
    const members = (await pg.query("SELECT user_id, role_key FROM studio_app_members WHERE app_id = 'app-alice' ORDER BY user_id")).rows;
    assert.deepStrictEqual(members, [{ user_id: 'm1', role_key: 'editor' }]);
});

test('membership writes cannot grant ownership to a new or existing member', async () => {
    for (const id of ['newuser', 'm1']) {
        assert.strictEqual(await store.addMember('app-alice', 'alice', id, 'owner'), null);
    }
    assert.strictEqual(await store.getMemberRole('app-alice', 'newuser'), null);
    assert.strictEqual(await store.getMemberRole('app-alice', 'm1'), 'editor');
});

test('the owner can correct a legacy membership without ever granting it ownership', async () => {
    const app = { id: 'app-alice', userId: 'alice' };
    const { resolveViewerRole } = require('../appStudio/rlsGateway');
    await pg.query("INSERT INTO studio_app_members (app_id, user_id, role_key) VALUES ('app-alice', 'legacy', 'owner')");
    assert.strictEqual(await resolveViewerRole(app, 'legacy', VALID_MODEL), null);
    assert.strictEqual(await resolveViewerRole(app, 'alice', VALID_MODEL), 'owner');
    await store.addMember(app.id, app.userId, 'legacy', 'editor');
    assert.strictEqual(await resolveViewerRole(app, 'legacy', VALID_MODEL), 'editor');
    await store.removeMember(app.id, app.userId, 'legacy');
    assert.strictEqual(await resolveViewerRole(app, 'legacy', VALID_MODEL), 'app');
});

test('the owner adds and removes members', async () => {
    await store.addMember('app-alice', 'alice', 'newuser', 'viewer');
    assert.deepStrictEqual(await one("SELECT role_key FROM studio_app_members WHERE app_id = 'app-alice' AND user_id = 'newuser'"), { role_key: 'viewer' });
    assert.strictEqual(await store.removeMember('app-alice', 'alice', 'newuser'), true);
    assert.strictEqual(await one("SELECT 1 FROM studio_app_members WHERE user_id = 'newuser'"), undefined);
});

// ── Attachments ───────────────────────────────────────────────────

test("an attachment of another owner can't be read, marked or deleted", async () => {
    assert.strictEqual(await store.getAttachment('att-bob', 'app-bob', 'alice'), null);
    assert.strictEqual(await store.setAttachmentScan('att-bob', 'app-bob', 'alice', { scanned: true }), null);
    assert.strictEqual(await store.deleteAttachment('att-bob', 'app-bob', 'alice'), false);
    assert.strictEqual(await store.deleteAttachment('att-bob', 'app-alice', 'alice'), false);
    assert.deepStrictEqual(await one("SELECT scanned FROM studio_app_attachments WHERE id = 'att-bob'"), { scanned: false });
});

test('the owner adds, marks and deletes their own attachment', async () => {
    const att = await store.addAttachment('app-alice', 'alice', { recordId: 'r', fieldKey: 'f', mimeType: 'image/png', sha256: 'z', size: 2 });
    assert.strictEqual((await one('SELECT owner_user_id FROM studio_app_attachments WHERE id = $1', [att.id])).owner_user_id, 'alice');
    assert.ok(await store.setAttachmentScan(att.id, 'app-alice', 'alice', { scanned: true }));
    assert.deepStrictEqual(await one('SELECT scanned FROM studio_app_attachments WHERE id = $1', [att.id]), { scanned: true });
    assert.strictEqual(await store.deleteAttachment(att.id, 'app-alice', 'alice'), true);
    assert.strictEqual(await one('SELECT 1 FROM studio_app_attachments WHERE id = $1', [att.id]), undefined);
});

test('retention retries reservations active during the scan or completed before deletion', async () => {
    const app = 'app-alice';
    const owner = 'alice';
    const { id } = await store.addAttachment(app, owner, { scanned: true, sha256: 'reserved' });
    const stage = read => store.stageRetentionAttachments(app, owner, [id], read);
    assert.equal(await store.reserveUploads([id], app, owner), true);
    assert.deepEqual(await stage(async () => new Set()), [id]);
    await store.releaseUploads([id], app, owner);
    assert.deepEqual(await stage(async () => {
        assert.equal(await store.reserveUploads([id], app, owner), true);
        await store.releaseUploads([id], app, owner);
        return new Set();
    }), [id]);
    assert.ok(await store.getAttachment(id, app, owner));
    assert.deepEqual(await stage(async () => new Set([id])), []);
    assert.ok(await store.getAttachment(id, app, owner));
    assert.deepEqual(await stage(async () => new Set()), []);
    assert.equal(await store.getAttachment(id, app, owner), null);
});

test('retention stages only scoped ledger IDs, protects assets and rechecks SHA references', async () => {
    const sha = 'a'.repeat(64);
    const otherSha = 'b'.repeat(64);
    await pg.query(
        `INSERT INTO studio_app_attachments (id, app_id, owner_user_id, field_key, sha256) VALUES
         ('retire-alice', 'app-alice', 'alice', NULL, $1),
         ('asset-alice', 'app-alice', 'alice', 'app:asset', $1),
         ('retire-bob', 'app-bob', 'bob', NULL, $2),
         ('invalid-sha', 'app-alice', 'alice', NULL, '../invalid')`,
        [sha, otherSha],
    );
    await store.stageRetentionAttachments('app-alice', 'bob', ['retire-alice'], async () => new Set());
    await store.stageRetentionAttachments('app-alice', 'alice', ['retire-alice', 'asset-alice', 'retire-bob', 'invalid-sha'], async () => new Set());
    assert.equal(await store.getAttachment('retire-alice', 'app-alice', 'alice'), null);
    assert.ok(await store.getAttachment('asset-alice', 'app-alice', 'alice'));
    assert.ok(await store.getAttachment('retire-bob', 'app-bob', 'bob'));
    assert.deepEqual(await store.listRetentionBlobShas('app-alice', 'bob', 10), []);
    const [marker] = await store.listRetentionBlobShas('app-alice', 'alice', 10);
    assert.equal(marker.sha, sha);
    const deleted = [];
    const deleteBlob = async () => { deleted.push(sha); };
    await store.finalizeRetentionBlob('app-alice', 'bob', sha, marker.revision, deleteBlob);
    await store.finalizeRetentionBlob('app-alice', 'alice', sha, 'stale-revision', deleteBlob);
    assert.deepEqual(await store.listRetentionBlobShas('app-alice', 'alice', 10), [marker]);
    await store.finalizeRetentionBlob('app-alice', 'alice', sha, marker.revision, deleteBlob);
    assert.deepEqual(deleted, []);
    assert.deepEqual(await store.listRetentionBlobShas('app-alice', 'alice', 10), []);

    await store.stageRetentionAttachments('app-alice', 'alice', [], async () => new Set());
    const duplicate = await store.addAttachment('app-alice', 'alice', { sha256: sha });
    await store.stageRetentionAttachments('app-alice', 'alice', [duplicate.id], async () => new Set());
    const [retried] = await store.listRetentionBlobShas('app-alice', 'alice', 10);
    await store.deleteAttachment('asset-alice', 'app-alice', 'alice');
    await store.finalizeRetentionBlob('app-alice', 'alice', sha, retried.revision, deleteBlob);
    assert.deepEqual(deleted, [sha]);
    assert.deepEqual(await store.listRetentionBlobShas('app-alice', 'alice', 10), []);
});

test('retention of a transaction file leaves identical shared and isolated files usable', async () => {
    const { attachmentObjectName } = require('../utils/studioAttachmentObject.mts');
    const app = 'app-alice';
    const owner = 'alice';
    const sha = 'd'.repeat(64);
    const shared = await store.addAttachment(app, owner, { sha256: sha });
    const addPrivate = () => store.addAttachment(app, owner, { sha256: sha, isolatedObject: true });
    const expired = await addPrivate();
    const kept = await addPrivate();

    await store.stageRetentionAttachments(app, owner, [expired.id], async () => new Set());
    const [marker] = await store.listRetentionBlobShas(app, owner, 10);
    assert.equal(marker.sha, attachmentObjectName(sha, expired.id));
    assert.notEqual(marker.sha, sha);
    const deleted = [];
    await store.finalizeRetentionBlob(app, owner, marker.sha, marker.revision, async () => { deleted.push(marker.sha); });
    assert.deepEqual(deleted, [attachmentObjectName(sha, expired.id)]);
    assert.ok(await store.getAttachment(shared.id, app, owner));
    assert.ok(await store.getAttachment(kept.id, app, owner));

    await store.stageRetentionAttachments(app, owner, [shared.id], async () => new Set());
    const [sharedMarker] = await store.listRetentionBlobShas(app, owner, 10);
    await store.finalizeRetentionBlob(app, owner, sharedMarker.sha, sharedMarker.revision, async () => { deleted.push(sharedMarker.sha); });
    assert.deepEqual(deleted, [marker.sha, sha]);
    assert.ok(await store.getAttachment(kept.id, app, owner));
});

test('publishing a replacement SHA protects a pending candidate and rolls back a failed publish', async () => {
    const sha = 'c'.repeat(64);
    const old = await store.addAttachment('app-alice', 'alice', { sha256: sha });
    await store.stageRetentionAttachments('app-alice', 'alice', [old.id], async () => new Set());
    const [marker] = await store.listRetentionBlobShas('app-alice', 'alice', 10);
    await assert.rejects(store.addAttachment('app-alice', 'alice', { sha256: sha }, async () => {
        throw new Error('upload interrupted');
    }), /upload interrupted/);
    assert.equal(await store.countAttachmentsBySha('app-alice', 'alice', sha), 0);
    let published = false;
    await store.addAttachment('app-alice', 'alice', { sha256: sha, scanned: true }, async () => {
        published = true;
    });
    let deleted = false;
    await store.finalizeRetentionBlob('app-alice', 'alice', marker.sha, marker.revision, async () => {
        deleted = true;
    });
    assert.equal(published, true);
    assert.equal(deleted, false);
    assert.equal(await store.countAttachmentsBySha('app-alice', 'alice', sha), 1);
    assert.deepEqual(await store.listRetentionBlobShas('app-alice', 'alice', 10), []);
});
