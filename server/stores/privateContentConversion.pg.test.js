// @typecheck
/**
 * Private chat messages move to the key their tier asks for (stores/privateContentConversion.mts and the boot job
 * migrations/private-message-keys-2026-12.js), on a real Postgres (PGlite) with the real user store, encryption
 * policy, escrow and message envelopes:
 *
 *   - a member who belongs through a group only, managed: their rows in clear are sealed by the boot job under the
 *     escrowed key, and a reader without a session opens them;
 *   - the same on zero-knowledge: the boot job cannot (no key), their sign-in does, under the session key;
 *   - a tier switch: rows written on managed open on zk with the member's key while they wait, and their sign-in moves
 *     them to the session key; back on managed, the next sign-in moves them to the escrowed key;
 *   - a member linked to Nextcloud: rows under the key the server derived for the embed move to the escrowed key;
 *   - the rows still to go are reported for the transition notices, and a rerun changes nothing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/privateContentConversion.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'private-content-conversion-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('./userStore');
const { resolveCrypto, conversationKey, messageAad } = require('./agent/messageCrypto');
const { messagesToRows, rowToMessage } = require('./agent/conversationMessages');
const { invalidatePolicyCache } = require('./encryptionPolicy');
const { invalidateOrgKeyCache, getOrCreateUserDek } = require('../auth/orgEscrow');
const { isEnvelope, openEnvelope, encryptField } = require('./lib/fieldEnvelope');
const { convertAtSignIn } = require('./privateContentConversion.mts');
const { up } = require('../migrations/private-message-keys-2026-12');

const ERIN_DEK = crypto.randomBytes(32).toString('base64');
const MIA_DEK = crypto.randomBytes(32).toString('base64');
const TEXT = 'Q3 severance figures';

/** @param {string} org @param {string} tier */
async function setTier(org, tier) {
    await pg.query('UPDATE organizations SET encryption_tier = $1 WHERE id = $2', [tier, org]);
    invalidatePolicyCache(undefined);
}

/** @param {string} convId @param {string} userId */
async function conversation(convId, userId) {
    await pg.query('INSERT INTO agent_conversations (id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [convId, userId]);
}

/** Store rows as written. @param {any[]} rows */
async function insert(rows) {
    for (const r of rows) {
        await pg.query(`INSERT INTO conversation_messages (id, conversation_id, conversation_type, role, content, meta_json, seq) VALUES ($1, $2, $3, $4, $5, $6, 0)`,
            [r.id, r.conversation_id, r.conversation_type, r.role, r.content, r.meta_json]);
    }
}

/** @param {string} convId */
async function stored(convId) {
    return (await pg.query('SELECT * FROM conversation_messages WHERE conversation_id = $1 ORDER BY id', [convId])).rows;
}

/** Does this stored row open under `dek` alone (no ring)? @param {any} row @param {Buffer} dek */
function opensUnder(row, dek) {
    try {
        return openEnvelope(row.content, conversationKey(dek, row.conversation_id), messageAad(row.conversation_id, 'agent', 'content')) === TEXT;
    } catch {
        return false;
    }
}

before(async () => {
    await userStore.initDB();
    for (const id of ['org-m', 'org-z', 'org-s']) await userStore.createOrganization({ id, name: id }, { autoGrantTrial: false });
    await userStore.createGroup({ id: 'grp-m', organizationId: 'org-m', name: 'Team M' });
    await userStore.createGroup({ id: 'grp-z', organizationId: 'org-z', name: 'Team Z' });
    for (const [id, org, groups, ncUid] of [['carol', '', ['grp-m'], null], ['erin', '', ['grp-z'], null], ['mia', 'org-s', [], null], ['nina', 'org-m', [], 'nina-nc']]) {
        await userStore.createUser({ id, username: id, email: `${id}@conv.test`, passwordHash: 'x', role: 'user', organizationId: org, groups, ncUid });
    }
    await pg.exec(`
        CREATE TABLE IF NOT EXISTS agent_conversations (id TEXT PRIMARY KEY, user_id TEXT, crypto_scope TEXT, project_id TEXT);
        CREATE TABLE IF NOT EXISTS direct_conversations (id TEXT PRIMARY KEY, user_id TEXT, crypto_scope TEXT, project_id TEXT);
        CREATE TABLE IF NOT EXISTS conversation_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, conversation_type TEXT NOT NULL DEFAULT 'agent',
            role TEXT NOT NULL, content TEXT, tool_name TEXT, meta_json TEXT DEFAULT '{}', seq INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW());
    `);
    await setTier('org-m', 'managed');
    await setTier('org-z', 'zk');
    await setTier('org-s', 'managed');
    // Rows Nina wrote in the Nextcloud embed under the key the server derived, before any of this ran.
    await conversation('c-nina', 'nina');
    const { getFallbackEncryptionKey } = require('../auth/encryptionCompat');
    const derived = Buffer.from(getFallbackEncryptionKey('nina'), 'base64');
    const content = encryptField(TEXT, { key: conversationKey(derived, 'c-nina'), aad: messageAad('c-nina', 'agent', 'content'), encrypt: true });
    await insert([{ id: 'm-nina-1', conversation_id: 'c-nina', conversation_type: 'agent', role: 'user', content, meta_json: '{}' }]);
}, { timeout: 120_000 });
after(close);
beforeEach(() => { invalidatePolicyCache(undefined); invalidateOrgKeyCache(); });

test('a member through a group only, managed: the boot job seals their rows in clear under the escrowed key', async () => {
    await conversation('c-carol', 'carol');
    await insert([{ id: 'm-carol-1', conversation_id: 'c-carol', conversation_type: 'agent', role: 'user', content: TEXT, meta_json: '{}' }]);

    const out = await up();
    assert.ok(out.sealed >= 1, 'the clear row was sealed');
    assert.ok(out.converted >= 1, "Nina's row under the derived key was moved");
    const [row] = await stored('c-carol');
    assert.ok(isEnvelope(row.content) && !String(row.content).includes('severance'), 'not in the clear any more');
    const escrowed = /** @type {Buffer} */ (await getOrCreateUserDek('carol', 'org-m'));
    assert.ok(opensUnder(row, escrowed), 'under the escrowed key');
    const job = await resolveCrypto({ userId: 'carol' });
    assert.strictEqual(rowToMessage(row, job).content, TEXT, 'a reader without a session opens it');

    const again = await up();
    assert.strictEqual(again.sealed + again.converted, 0, 'a rerun changes nothing');
});

test('a member through a group only, zero-knowledge: the boot job leaves their rows, their sign-in seals them', async () => {
    await conversation('c-erin', 'erin');
    await insert([{ id: 'm-erin-1', conversation_id: 'c-erin', conversation_type: 'agent', role: 'user', content: TEXT, meta_json: '{}' }]);

    await up();
    assert.strictEqual((await stored('c-erin'))[0].content, TEXT, 'no session, no key: nothing written');

    const result = await convertAtSignIn({ user: { id: 'erin' }, encryptionKey: ERIN_DEK });
    assert.ok(result && result.sealed === 1 && result.done);
    const [row] = await stored('c-erin');
    assert.ok(opensUnder(row, Buffer.from(ERIN_DEK, 'base64')), 'under the key in her session');
});

test('a tier switch: rows stay readable while they wait, and each sign-in moves them to the key of the tier', async () => {
    await conversation('c-mia', 'mia');
    // Her escrowed key was made before she signed in with a key of her own, so the two differ.
    await getOrCreateUserDek('mia', 'org-s');
    const managedCtx = await resolveCrypto({ userId: 'mia', encryptionKey: MIA_DEK, purpose: 'write' });
    await insert(messagesToRows('c-mia', 'agent', [{ id: 'm-mia-1', role: 'user', content: TEXT }], managedCtx));
    const escrowed = /** @type {Buffer} */ (await getOrCreateUserDek('mia', 'org-s'));
    const session = Buffer.from(MIA_DEK, 'base64');
    assert.ok(opensUnder((await stored('c-mia'))[0], escrowed), 'written under the escrowed key');

    // managed -> zero-knowledge
    await setTier('org-s', 'zk');
    const zkCtx = await resolveCrypto({ userId: 'mia', encryptionKey: MIA_DEK });
    assert.strictEqual(rowToMessage((await stored('c-mia'))[0], zkCtx).content, TEXT, 'still readable before the conversion');
    const toZk = await convertAtSignIn({ user: { id: 'mia' }, encryptionKey: MIA_DEK });
    assert.ok(toZk && toZk.converted === 1 && toZk.done);
    assert.ok(opensUnder((await stored('c-mia'))[0], session), 'now under the key in her session');
    assert.ok(!opensUnder((await stored('c-mia'))[0], escrowed), 'and no longer under the escrowed key');

    // zero-knowledge -> managed: the boot job cannot open it, her sign-in can.
    await setTier('org-s', 'managed');
    await up();
    assert.ok(opensUnder((await stored('c-mia'))[0], session), 'the boot job has no session key');
    const toManaged = await convertAtSignIn({ user: { id: 'mia' }, encryptionKey: MIA_DEK });
    assert.ok(toManaged && toManaged.converted === 1 && toManaged.done);
    assert.ok(opensUnder((await stored('c-mia'))[0], escrowed), 'back under the escrowed key');
    assert.strictEqual(rowToMessage((await stored('c-mia'))[0], await resolveCrypto({ userId: 'mia' })).content, TEXT, 'a keyless reader opens it');
});

test('a member linked to Nextcloud: rows under the derived connector key move to the escrowed key; the rest is reported', async () => {
    // The first boot job (first test) moved them already; a rerun finds nothing left.
    const out = await up();
    assert.strictEqual(out.converted, 0);
    const escrowed = /** @type {Buffer} */ (await getOrCreateUserDek('nina', 'org-m'));
    assert.ok(opensUnder((await stored('c-nina'))[0], escrowed), 'under the escrowed key');

    const { remainingRows } = require('../security/conversionProgress.mts');
    const remaining = (await remainingRows()).private_messages;
    assert.ok(remaining, 'the boot job reported what is left');
    assert.strictEqual(remaining.remaining, 0, 'every person here is done');
});
