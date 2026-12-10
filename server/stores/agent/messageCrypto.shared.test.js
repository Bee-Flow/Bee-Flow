// @typecheck
/**
 * Shared project conversations on the project's STORED key (security/scopeKeys.mts), on a real Postgres (PGlite)
 * with the real user store, encryption policy and organisation root keys.
 *
 *   - Alice writes, Bob reads, a 3am job with no session reads: on `managed` and on `zk` for a project whose key the
 *     server holds (escrow on, as every project that existed before keys were stored).
 *   - The key is the project's, from the project's own organisation, never the asker's.
 *   - Removing a member rotates the key: new messages name the new version, older ones keep opening.
 *   - A project with escrow off on `zk`: a job without a session gets `scope_automations_off`, never a key.
 *   - Private conversations stay private; a member who belongs through a group only is encrypted too; a zk write
 *     without a content key is refused (503), never stored in the clear.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/agent/messageCrypto.shared.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'msgcrypto-shared-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../userStore');
const { resolveCrypto } = require('./messageCrypto');
const { messagesToRows, rowToMessage, _refuseSilentDowngrade } = require('./conversationMessages');
const { invalidatePolicyCache } = require('../encryptionPolicy');
const { invalidateOrgKeyCache } = require('../../auth/orgEscrow');
const { scopeKeys } = require('../../security/scopeKeys.mts');
const { runWithoutScopeSession, runWithScopeSession } = require('../../security/scopeSession.mts');

const ALICE_DEK = crypto.randomBytes(32).toString('base64');
const BOB_DEK = crypto.randomBytes(32).toString('base64');
const MSG = [{ role: 'user', content: 'Q3 severance figures' }];
const keys = scopeKeys();

/** @param {string} org @param {string} tier */
async function setTier(org, tier) {
    await pg.query('UPDATE organizations SET encryption_tier = $1 WHERE id = $2', [tier, org]);
    invalidatePolicyCache(undefined);
}

before(async () => {
    await userStore.initDB();
    for (const id of ['org-a', 'org-b']) await userStore.createOrganization({ id, name: id }, { autoGrantTrial: false });
    await userStore.createGroup({ id: 'grp-a', organizationId: 'org-a', name: 'Team A' });
    for (const [id, org, groups] of [['alice', 'org-a', []], ['bob', 'org-a', []], ['carol', '', ['grp-a']], ['dave', 'org-b', []]]) {
        await userStore.createUser({ id, username: id, email: `${id}@shared.test`, passwordHash: 'x', role: 'user', organizationId: org, groups });
    }
    await pg.exec(`CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, organization_id TEXT DEFAULT '');
        INSERT INTO projects (id, organization_id) VALUES ('proj-1', 'org-a'), ('proj-2', 'org-a'), ('proj-zk', 'org-a')`);
    await require('../scopeKeyStore.mts').initDB();
}, { timeout: 120_000 });
after(close);
beforeEach(() => { invalidatePolicyCache(undefined); invalidateOrgKeyCache(); keys.forgetKeys(); });

const SHARED = { projectId: 'proj-1' };

for (const tier of ['managed', 'zk']) {
    test(`${tier}: Alice writes a shared thread, Bob and a keyless job read it`, async () => {
        await setTier('org-a', tier);
        const aliceCtx = await resolveCrypto({ userId: 'alice', encryptionKey: ALICE_DEK, projectKeyFor: SHARED });
        assert.strictEqual(aliceCtx.encryptMessages, true);
        assert.strictEqual(aliceCtx.sharedProject, true);
        const rows = messagesToRows('conv-1', 'direct', MSG, aliceCtx);
        assert.ok(!String(rows[0].content).includes('severance'), 'not stored in the clear');
        assert.match(String(rows[0].content), /"kid":"p:proj-1:1"/, 'the value names the project key version');

        const bobCtx = await resolveCrypto({ userId: 'bob', encryptionKey: BOB_DEK, projectKeyFor: SHARED });
        assert.strictEqual(rowToMessage(rows[0], bobCtx).content, 'Q3 severance figures');
        const jobCtx = await runWithoutScopeSession(() => resolveCrypto({ userId: null, orgId: 'org-a', projectKeyFor: SHARED }));
        assert.strictEqual(rowToMessage(rows[0], jobCtx).content, 'Q3 severance figures');
    });
}

test('the stored key of a project is the key its content was sealed under before keys were stored', async () => {
    await setTier('org-a', 'managed');
    const { getDerivedProjectKey } = require('../../auth/projectEscrow');
    const { conversationKey, messageAad } = require('./messageCrypto');
    const { encryptField } = require('../lib/fieldEnvelope');
    const derived = await getDerivedProjectKey('proj-2', 'org-a');
    // A row as the old code wrote it: no key id.
    const legacy = { conversation_id: 'conv-old', conversation_type: 'direct', seq: 0, role: 'user', meta_json: null,
        content: encryptField('old text', { key: conversationKey(derived, 'conv-old'), aad: messageAad('conv-old', 'direct', 'content'), encrypt: true }) };
    const ctx = await resolveCrypto({ userId: 'bob', projectKeyFor: { projectId: 'proj-2' } });
    assert.strictEqual(rowToMessage(legacy, ctx).content, 'old text');
});

test('the key of a project is the project\'s own, whatever organisation the asker is in', async () => {
    await setTier('org-a', 'managed');
    await setTier('org-b', 'managed');
    const a = await resolveCrypto({ userId: 'alice', projectKeyFor: SHARED });
    const d = await resolveCrypto({ userId: 'dave', projectKeyFor: { projectId: 'proj-1', orgId: 'org-b' } });
    assert.ok(a.key && d.key && a.key.equals(d.key), 'one project, one key');
    const rows = messagesToRows('conv-x', 'direct', MSG, a);
    assert.strictEqual(rowToMessage(rows[0], d).content, 'Q3 severance figures');
});

test('removing a member rotates the key: new messages name version 2, older ones keep opening', async () => {
    await setTier('org-a', 'managed');
    const before1 = messagesToRows('conv-r', 'direct', MSG, await resolveCrypto({ userId: 'alice', projectKeyFor: SHARED }));
    await keys.addMember({ type: 'p', id: 'proj-1', userId: 'bob' });
    const out = await keys.removeMember({ type: 'p', id: 'proj-1', userId: 'bob' });
    assert.strictEqual(out.kid, 'p:proj-1:2');
    keys.forgetKeys();
    const ctx = await resolveCrypto({ userId: 'alice', projectKeyFor: SHARED });
    const after2 = messagesToRows('conv-r', 'direct', [{ role: 'assistant', content: 'new' }], ctx, 1);
    assert.match(String(after2[0].content), /"kid":"p:proj-1:2"/);
    assert.strictEqual(rowToMessage(before1[0], ctx).content, 'Q3 severance figures');
    assert.strictEqual(rowToMessage(after2[0], ctx).content, 'new');
});

test('zk, escrow off: a job without a session is told automations are off; a member with a grant reads', async () => {
    await setTier('org-a', 'zk');
    const alice = { userId: 'alice', encryptionKey: Buffer.from(ALICE_DEK, 'base64') };
    await keys.ensureUserKemKey('alice', alice.encryptionKey);
    const created = await keys.createScope({ type: 'p', id: 'proj-zk', orgId: 'org-a', members: ['alice'], creatorSession: alice });
    assert.strictEqual(created.escrow, false);
    const job = runWithoutScopeSession(() => resolveCrypto({ userId: null, orgId: 'org-a', projectKeyFor: { projectId: 'proj-zk' } }));
    await assert.rejects(job, (err) => /** @type {any} */ (err).code === 'scope_automations_off' && /** @type {any} */ (err).status === 423);
    const mine = await runWithScopeSession({ user: { id: 'alice' }, encryptionKey: ALICE_DEK },
        () => resolveCrypto({ userId: 'alice', encryptionKey: ALICE_DEK, projectKeyFor: { projectId: 'proj-zk' } }));
    const rows = messagesToRows('conv-zk', 'direct', MSG, mine);
    assert.strictEqual(rowToMessage(rows[0], mine).content, 'Q3 severance figures');
});

test('zk: Bob cannot read Alice\'s private conversation, and the project key does not open it', async () => {
    await setTier('org-a', 'zk');
    const aliceCtx = await resolveCrypto({ userId: 'alice', encryptionKey: ALICE_DEK });
    assert.ok(!aliceCtx.sharedProject);
    const rows = messagesToRows('conv-private', 'direct', MSG, aliceCtx);
    const bobCtx = await resolveCrypto({ userId: 'bob', encryptionKey: BOB_DEK });
    assert.throws(() => rowToMessage(rows[0], bobCtx));
    const projectCtx = await resolveCrypto({ userId: 'bob', projectKeyFor: SHARED });
    assert.throws(() => rowToMessage(rows[0], projectCtx));
});

test('two projects in one organisation do not share a key', async () => {
    await setTier('org-a', 'managed');
    const p1 = await resolveCrypto({ userId: 'alice', projectKeyFor: { projectId: 'proj-1' } });
    const p2 = await resolveCrypto({ userId: 'alice', projectKeyFor: { projectId: 'proj-2' } });
    assert.ok(p1.key && p2.key && !p1.key.equals(p2.key));
    const rows = messagesToRows('conv-1', 'direct', MSG, p1);
    assert.throws(() => rowToMessage(rows[0], p2));
});

test('a member who belongs only through a group gets ciphertext, under their group\'s organisation', async () => {
    await setTier('org-a', 'managed');
    const ctx = await resolveCrypto({ userId: 'carol' });
    assert.strictEqual(ctx.encryptMessages, true, 'the policy of the group\'s organisation applies');
    const rows = messagesToRows('conv-carol', 'direct', MSG, ctx);
    assert.ok(!String(rows[0].content).includes('severance'));
    assert.strictEqual(rowToMessage(rows[0], ctx).content, 'Q3 severance figures');
});

test('zk: writing message content without a content key is refused with 503, never stored in the clear', async () => {
    await setTier('org-a', 'zk');
    const ctx = await resolveCrypto({ userId: 'alice', purpose: 'write' });
    assert.strictEqual(ctx.encryptMessages, false, 'no session key, no content key');
    await assert.rejects(() => _refuseSilentDowngrade('conv-new', ctx), (err) => {
        assert.strictEqual(/** @type {any} */ (err).status, 503);
        assert.strictEqual(/** @type {any} */ (err).code, 'ENCRYPTION_KEY_UNAVAILABLE');
        return true;
    });
});

test('encryption off: a shared thread is plaintext, like everything else', async () => {
    await setTier('org-a', 'none');
    const ctx = await resolveCrypto({ userId: 'alice', projectKeyFor: SHARED });
    assert.strictEqual(ctx.encryptMessages, false);
    const rows = messagesToRows('conv-1', 'direct', MSG, ctx);
    assert.strictEqual(rowToMessage(rows[0], ctx).content, 'Q3 severance figures');
    await assert.doesNotReject(() => _refuseSilentDowngrade('conv-none', ctx));
});

test('zk: a message written in the Nextcloud embed under the server-derived key opens with the member\'s own key, and is counted', async () => {
    await setTier('org-a', 'zk');
    await pg.query(`UPDATE users SET nc_uid = 'alice-nc' WHERE id = 'alice'`);
    const { getFallbackEncryptionKey } = require('../../auth/encryptionCompat');
    const { conversationKey, messageAad } = require('./messageCrypto');
    const { encryptField } = require('../lib/fieldEnvelope');
    const derived = Buffer.from(getFallbackEncryptionKey('alice'), 'base64');
    const embedRow = { conversation_id: 'conv-nc', conversation_type: 'direct', seq: 0, role: 'user', meta_json: null,
        content: encryptField('written in the embed', { key: conversationKey(derived, 'conv-nc'), aad: messageAad('conv-nc', 'direct', 'content'), encrypt: true }) };
    const transition = require('../../security/cryptoTransition.mts');
    const before1 = (await transition.counters()).fallback_key_read.total;

    const ctx = await resolveCrypto({ userId: 'alice', encryptionKey: ALICE_DEK });
    assert.strictEqual(rowToMessage(embedRow, ctx).content, 'written in the embed');
    assert.strictEqual((await transition.counters()).fallback_key_read.total, before1 + 1);
    // New content goes under her own key only.
    const fresh = messagesToRows('conv-nc', 'direct', MSG, ctx);
    const own = { ...fresh[0], conversation_id: 'conv-nc' };
    assert.ok(!String(own.content).includes('"kid"'), 'no key id: her own key, as before');
    const derivedOnly = await resolveCrypto({ userId: 'bob', encryptionKey: derived.toString('base64') });
    assert.throws(() => rowToMessage(own, derivedOnly), 'the derived key does not open what she writes now');
});
