// @typecheck
/**
 * Rotating an organisation's root key, on a real Postgres (PGlite): everything wrapped under the key (member keys,
 * the transcript key, the scope keys held in escrow) moves to the new key in one transaction, and a wrap that does
 * not open leaves the organisation exactly as it was.
 *
 * Run: cd server && node --test auth/orgEscrow.rotation.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'orgescrow-rotation-test-master-key-0123456789';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const escrow = require('./orgEscrow');
const transcriptEscrow = require('./transcriptEscrow');
const { initDB, scopeKeyStore } = require('../stores/scopeKeyStore.mts');
const { makeScopeKeys } = require('../security/scopeKeys.mts');
const { sealEscrow } = require('../security/scopeEscrow.mts');

const keys = makeScopeKeys({ tierOf: async () => 'managed', audit: () => {}, log: { warn: () => {} } });

before(async () => {
    await pg.exec(`
        CREATE TABLE organizations (id TEXT PRIMARY KEY, "org_root_key" TEXT, "org_key_version" INTEGER, org_transcript_dek TEXT);
        CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT, "orgWrappedDEK" TEXT);
    `);
    await initDB();
});
after(close);

/** Everything of one organisation that a rotation may touch, as stored. */
async function stored(/** @type {string} */ orgId) {
    const org = (await pg.query('SELECT "org_root_key", "org_key_version", org_transcript_dek FROM organizations WHERE id = $1', [orgId])).rows[0];
    const members = (await pg.query('SELECT id, "orgWrappedDEK" FROM users WHERE "organizationId" = $1 ORDER BY id', [orgId])).rows;
    const scopes = (await pg.query('SELECT kid, escrow_wrap FROM scope_keys WHERE org_id = $1 ORDER BY kid', [orgId])).rows;
    return { org, members, scopes };
}

/** An organisation with two members, a transcript key and two scope keys in escrow. */
async function seed(/** @type {string} */ orgId) {
    await pg.query('INSERT INTO organizations (id, "org_key_version") VALUES ($1, 1)', [orgId]);
    /** @type {Record<string, Buffer>} */
    const deks = {};
    for (const userId of [`${orgId}-ann`, `${orgId}-bob`]) {
        deks[userId] = crypto.randomBytes(32);
        await pg.query('INSERT INTO users (id, "organizationId", "orgWrappedDEK") VALUES ($1, $2, $3)', [userId, orgId, await escrow.wrapUserDek(deks[userId], orgId, userId)]);
    }
    const transcriptDek = Buffer.from(/** @type {Buffer} */ (await transcriptEscrow.getTranscriptDek(orgId)));
    const scopes = [{ type: /** @type {const} */ ('p'), id: `${orgId}-project` }, { type: /** @type {const} */ ('o'), id: orgId }];
    /** @type {Buffer[]} */
    const scopeKeys = [];
    for (const scope of scopes) {
        await keys.createScope({ ...scope, orgId });
        scopeKeys.push((await keys.getScopeKey(scope)).key);
    }
    await keys.rotate(scopes[0]); // a retired version is in escrow too
    scopeKeys.push((await keys.getScopeKey(scopes[0])).key);
    return { deks, transcriptDek, scopes, scopeKeys };
}

test('rotation moves member keys, the transcript key and the scope keys in escrow to the new root key; none of those keys change', async () => {
    const orgId = 'org-rotate';
    const { deks, transcriptDek, scopes, scopeKeys } = await seed(orgId);
    const rootBefore = await escrow.getOrgRootKey(orgId);
    const before = await stored(orgId);

    assert.deepStrictEqual(await escrow.rotateOrgRootKey(orgId), { rotated: 2, skipped: 0, scopeKeys: 3 });

    const now = await stored(orgId);
    assert.strictEqual(now.org.org_key_version, 2);
    assert.notStrictEqual(now.org.org_root_key, before.org.org_root_key);
    assert.ok(!(await escrow.getOrgRootKey(orgId)).equals(rootBefore), 'a new root key');
    for (const [i, m] of now.members.entries()) {
        assert.notStrictEqual(m.orgWrappedDEK, before.members[i].orgWrappedDEK, 'rewrapped');
        assert.ok(/** @type {Buffer} */ (await escrow.unwrapUserDek(m.orgWrappedDEK, orgId, m.id)).equals(deks[m.id]), `${m.id} keeps their key`);
    }
    assert.ok(/** @type {Buffer} */ (await transcriptEscrow.getTranscriptDek(orgId)).equals(transcriptDek));

    assert.strictEqual(now.scopes.length, 3);
    for (const [i, s] of now.scopes.entries()) assert.notStrictEqual(s.escrow_wrap, before.scopes[i].escrow_wrap, `${s.kid} rewrapped`);
    keys.forgetKeys();
    assert.ok((await keys.getScopeKey(scopes[1])).key.equals(scopeKeys[1]));
    assert.ok((await keys.getScopeKey(scopes[0])).key.equals(scopeKeys[2]));
    assert.ok(/** @type {Buffer} */ (await keys.resolveKid(`p:${orgId}-project:1`)).equals(scopeKeys[0]), 'the retired version still opens');
});

test('a scope key that does not open under the old root key stops the rotation, and nothing of it is kept', async () => {
    const orgId = 'org-scope-stuck';
    const { deks } = await seed(orgId);
    const kid = `p:${orgId}-project:1`;
    const foreign = sealEscrow({ rootKey: crypto.randomBytes(32), orgId, kid, scopeKey: crypto.randomBytes(32) });
    await scopeKeyStore().setEscrowWrap(kid, foreign);
    const before = await stored(orgId);

    await assert.rejects(() => escrow.rotateOrgRootKey(orgId), /does not open under the current root key.*nothing was changed/);

    assert.deepStrictEqual(await stored(orgId), before, 'the root key, every member key and every scope wrap are as they were');
    const ann = before.members[0];
    assert.ok(/** @type {Buffer} */ (await escrow.unwrapUserDek(ann.orgWrappedDEK, orgId, ann.id)).equals(deks[ann.id]));
    keys.forgetKeys();
    assert.ok((await keys.getScopeKey({ type: 'o', id: orgId })).key, 'the other scope keys still open');
});

test('a member key that does not open stops the rotation, and nothing of it is kept', async () => {
    const orgId = 'org-member-stuck';
    await seed(orgId);
    await pg.query(`INSERT INTO users (id, "organizationId", "orgWrappedDEK") VALUES ($1, $2, '{"iv":"AA","authTag":"AA","data":"AA"}')`, [`${orgId}-cas`, orgId]);
    const before = await stored(orgId);

    await assert.rejects(() => escrow.rotateOrgRootKey(orgId), /Aborting rotation.*1 member DEK/);
    assert.deepStrictEqual(await stored(orgId), before);
});

test('an organisation whose root key is not on its own row is refused', async () => {
    await assert.rejects(() => escrow.rotateOrgRootKey('org-without-a-row'), /Aborting rotation.*not on its organisation row/);
    await pg.query(`INSERT INTO organizations (id, "org_root_key") VALUES ('org-unreadable', '{"iv":"00","authTag":"00","data":"00"}')`);
    await assert.rejects(() => escrow.rotateOrgRootKey('org-unreadable'), /Aborting rotation.*does not open/);
});

test('shared project content sealed under the derived key stays readable across a rotation', async () => {
    const orgId = 'org-shared';
    const projectEscrow = require('./projectEscrow');
    const { makeChatCrypto } = require('../projects/chatCrypto');
    await pg.exec(`CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, organization_id TEXT DEFAULT '');
        CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT)`);
    await pg.query('INSERT INTO organizations (id, "org_key_version") VALUES ($1, 1)', [orgId]);
    await pg.query('INSERT INTO projects (id, organization_id) VALUES ($1, $2)', ['proj-shared', orgId]);
    const project = { id: 'proj-shared', organizationId: orgId };

    // A team chat message as written before keys were stored: under the derived key, no key id.
    const derived = await projectEscrow.getDerivedProjectKey('proj-shared', orgId);
    const old = (await makeChatCrypto({ getProjectKey: async () => derived }).forProject(project)).sealContent('chat-1', 'm1', 'hello');

    await escrow.rotateOrgRootKey(orgId);
    projectEscrow.invalidateProjectKeyCache();
    require('../security/scopeKeys.mts').scopeKeys().forgetKeys();

    const box = await makeChatCrypto().forProject(project);
    assert.strictEqual(box.openContent('chat-1', 'm1', old), 'hello', 'the stored version 1 is the derived key, rewrapped under the new root key');
    const fresh = box.sealContent('chat-1', 'm2', 'after');
    assert.match(fresh, /"kid":"p:proj-shared:1"/, 'new content names the stored version');
    assert.strictEqual(box.openContent('chat-1', 'm2', fresh), 'after');
});
