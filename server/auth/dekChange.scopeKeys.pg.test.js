// @typecheck
/**
 * A member's project key after every path that touches their content key (DEK), on the real user store, the real
 * key primitives and the real scope keys (PGlite).
 *
 * A member reaches a project key through a grant wrapped to their ML-KEM key pair, whose private half is wrapped
 * under their DEK (security/scopeKeyCore.mts). So each path either keeps the DEK (the pair still opens) or replaces
 * it; a replaced DEK whose old value is gone (an administrator's reset, a first PIN after the account had a key)
 * makes the old pair useless, and the sign-in that brings the new DEK must replace the pair so the grant can be
 * made again (by the escrow, or by a member who holds the key).
 *
 *   - password change (legacy route):       same DEK
 *   - OPAQUE move and OPAQUE password change: same DEK (the client wraps the session's DEK; the server stores it)
 *   - PIN change, recovery-key reset:         same DEK
 *   - tier switch:                            the DEK is not touched (only the escrow of the org changes)
 *   - administrator reset, then sign-in:      a fresh DEK, the pair is replaced, the grant comes back
 *   - first PIN after an earlier key:         a fresh DEK, the pair is replaced, the grant comes back
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test auth/dekChange.scopeKeys.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY ??= 'ci-master-encryption-key-for-tests-only!!';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { initDB } = require('../stores/user/schema');
const { initDB: initScopeKeys } = require('../stores/scopeKeyStore.mts');
const scopeKeys = require('../security/scopeKeys.mts');
const { afterKeyInSession } = require('./opaqueAccount.mts');
const {
    createUserDEK, unlockUserDEK, rewrapUserDEKCompat, adminResetUser, getOrCreateUserDEKCompat,
    setupSSOUserDEK, unlockSSOUserDEK, unlockWithRecoveryKey,
} = require('./encryption');

const PW = 'Birch-tunnel-3381!';
const NEW_PW = 'Velvet-signal-7745!';
const PIN = 'amber-1984';
const NEW_PIN = 'cobalt-2077';

before(async () => {
    await initDB();
    await initScopeKeys();
    // The sign-in also starts the conversion of private messages (stores/privateContentConversion.mts): empty here.
    await pg.exec(`
        CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, organization_id TEXT DEFAULT '');
        CREATE TABLE IF NOT EXISTS agent_conversations (id TEXT PRIMARY KEY, user_id TEXT, crypto_scope TEXT, project_id TEXT);
        CREATE TABLE IF NOT EXISTS direct_conversations (id TEXT PRIMARY KEY, user_id TEXT, crypto_scope TEXT, project_id TEXT);
        CREATE TABLE IF NOT EXISTS conversation_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, conversation_type TEXT NOT NULL DEFAULT 'agent',
            role TEXT NOT NULL, content TEXT, tool_name TEXT, meta_json TEXT DEFAULT '{}', seq INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW());
    `);
    for (const [id, tier] of [['org-zk', 'zk'], ['org-managed', 'managed']]) {
        await pg.query('INSERT INTO organizations (id, name, encryption_tier) VALUES ($1, $1, $2)', [id, tier]);
    }
}, { timeout: 120_000 });
after(close);
beforeEach(() => scopeKeys.scopeKeys().forgetKeys());

let n = 0;
const fresh = (/** @type {string} */ prefix) => `${prefix}-${++n}`;

/** @param {string} id @param {string} orgId */
async function insertUser(id, orgId) {
    await pg.query(`INSERT INTO users (id, username, email, "organizationId", "passwordHash") VALUES ($1, $1, $2, $3, 'hash')`, [id, `${id}@example.test`, orgId]);
}

/** What a sign-in with this key does after it (auth/login/finalizeLogin.js and the PIN routes). */
async function signIn(/** @type {string} */ userId, /** @type {Buffer | string} */ dek, /** @type {{ freshKey?: boolean }} */ opts = {}) {
    const encryptionKey = Buffer.isBuffer(dek) ? dek.toString('base64') : dek;
    await afterKeyInSession({ user: { id: userId }, encryptionKey }, opts);
    return { userId, encryptionKey };
}

/** A project in `orgId` whose members are `members`, each signed in once. Escrow follows the tier unless set. */
async function project(/** @type {string} */ orgId, /** @type {string[]} */ members, /** @type {{ escrow?: boolean }} */ o = {}) {
    const scope = { type: /** @type {const} */ ('p'), id: fresh('proj') };
    await scopeKeys.createScope({ ...scope, orgId, members, ...(o.escrow !== undefined ? { escrow: o.escrow } : {}) });
    return scope;
}

/** The project key through the member's own grant (never the escrow). */
async function viaGrant(/** @type {{ type: 'p', id: string }} */ scope, /** @type {{ userId: string, encryptionKey: string }} */ session) {
    scopeKeys.scopeKeys().forgetKeys();
    const got = await scopeKeys.getScopeKey({ ...scope, session });
    assert.equal(got.via, 'grant', 'reached through the member\'s own grant');
    return got.key;
}

test('password change (legacy route): the same DEK, so the project key still opens through the grant', { timeout: 60_000 }, async () => {
    const ann = fresh('ann');
    await insertUser(ann, 'org-zk');
    const { dek } = await createUserDEK(ann, PW);
    const session = await signIn(ann, dek);
    const scope = await project('org-zk', [ann]);
    const key = await viaGrant(scope, session);

    const changed = await rewrapUserDEKCompat(ann, PW, NEW_PW);
    assert.equal(changed.success, true);
    const after = await unlockUserDEK(ann, NEW_PW);
    assert.ok(after?.equals(dek), 'a password change keeps the DEK');
    assert.ok((await viaGrant(scope, await signIn(ann, after))).equals(key));
});

test('PIN change and recovery-key reset: the same DEK, so the project key still opens through the grant', { timeout: 60_000 }, async () => {
    const sam = fresh('sam');
    await insertUser(sam, 'org-zk');
    const { dek, recoveryKey } = await setupSSOUserDEK(sam, PIN);
    await signIn(sam, dek);
    const scope = await project('org-zk', [sam]);
    const key = await viaGrant(scope, { userId: sam, encryptionKey: dek.toString('base64') });

    // /auth/sso-change-pin: unlock with the old PIN, wrap the same DEK under the new one.
    const unlocked = await unlockSSOUserDEK(sam, PIN);
    assert.ok(unlocked.dek);
    const changed = await setupSSOUserDEK(sam, NEW_PIN, unlocked.dek);
    assert.ok(changed.dek.equals(dek), 'a PIN change keeps the DEK');
    assert.ok((await viaGrant(scope, await signIn(sam, changed.dek))).equals(key));

    // /auth/sso-recovery: the recovery key of the PIN change opens the same DEK; a new PIN wraps it.
    const recovered = await unlockWithRecoveryKey(sam, changed.recoveryKey);
    assert.ok(recovered?.equals(dek), 'the recovery key opens the same DEK');
    const again = await setupSSOUserDEK(sam, PIN, recovered);
    assert.ok((await viaGrant(scope, await signIn(sam, again.dek))).equals(key));
    assert.ok(recoveryKey, 'the first PIN showed a recovery key');
});

test('OPAQUE move and password change, and a tier switch: the server keeps the DEK it was given', { timeout: 60_000 }, async () => {
    const olu = fresh('olu');
    await insertUser(olu, 'org-managed');
    const { dek } = await createUserDEK(olu, PW);
    const session = await signIn(olu, dek);
    const scope = await project('org-managed', [olu]);
    const key = await viaGrant(scope, session);

    // The move and an OPAQUE password change wrap the session's DEK on the client (agent-hub/src/lib/opaque.ts,
    // shared/opaqueKeys) and the server only stores the wrap: the sign-in after it hands back the same DEK.
    // A tier switch writes organizations.encryption_tier and nothing of the member's key.
    await pg.query(`UPDATE organizations SET encryption_tier = 'zk' WHERE id = 'org-managed'`);
    const after = await getOrCreateUserDEKCompat(olu, PW);
    assert.equal(after?.encryptionKey, session.encryptionKey);
    assert.ok((await viaGrant(scope, await signIn(olu, dek))).equals(key));
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-managed'`);
});

test('administrator reset, then a sign-in with a fresh DEK: the key pair is replaced and the grant comes back', { timeout: 60_000 }, async () => {
    const zoe = fresh('zoe');
    const bob = fresh('bob');
    for (const id of [zoe, bob]) await insertUser(id, 'org-zk');
    const zoeDek = (await createUserDEK(zoe, PW)).dek;
    const bobDek = (await createUserDEK(bob, PW)).dek;
    await signIn(zoe, zoeDek);
    const bobSession = await signIn(bob, bobDek);
    const scope = await project('org-zk', [zoe, bob], { escrow: false });
    const key = await viaGrant(scope, bobSession);

    await adminResetUser(zoe);
    const next = await getOrCreateUserDEKCompat(zoe, NEW_PW);
    assert.ok(next?.recoveryKey, 'the sign-in after the reset made a fresh DEK');
    assert.notEqual(next.encryptionKey, zoeDek.toString('base64'));
    const zoeSession = await signIn(zoe, next.encryptionKey, { freshKey: true });

    // Nobody but a member can make the grant again on zero-knowledge: Bob's next sign-in does.
    await signIn(bob, bobDek);
    assert.ok((await viaGrant(scope, zoeSession)).equals(key));
});

test('a first PIN for an account whose earlier key is gone: the key pair is replaced and the escrow makes the grant again', { timeout: 60_000 }, async () => {
    const kim = fresh('kim');
    await insertUser(kim, 'org-zk');
    const earlier = crypto.randomBytes(32);
    await signIn(kim, earlier);
    const scope = await project('org-zk', [kim], { escrow: true });
    const key = await viaGrant(scope, { userId: kim, encryptionKey: earlier.toString('base64') });

    // /auth/sso-encryption-setup without a key in the session: a fresh DEK.
    const { dek } = await setupSSOUserDEK(kim, PIN);
    const session = await signIn(kim, dek, { freshKey: true });
    assert.ok((await viaGrant(scope, session)).equals(key));
});

test('a sign-in that is not a fresh key leaves a pair it cannot open as it is', { timeout: 60_000 }, async () => {
    const lea = fresh('lea');
    await insertUser(lea, 'org-zk');
    const real = crypto.randomBytes(32);
    await signIn(lea, real);
    const scope = await project('org-zk', [lea], { escrow: true });
    const key = await viaGrant(scope, { userId: lea, encryptionKey: real.toString('base64') });

    // Another key in a session (not the member's DEK) must not cut the member off from their grants.
    await signIn(lea, crypto.randomBytes(32));
    assert.ok((await viaGrant(scope, { userId: lea, encryptionKey: real.toString('base64') })).equals(key));
});
