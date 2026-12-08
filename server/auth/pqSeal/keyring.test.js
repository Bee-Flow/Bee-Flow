// @typecheck strict
/**
 * The transport seal keyring: made once, rotated when it is too old, the previous key accepted
 * during its grace only, and two replicas that notice at the same moment rotate once.
 *
 * Run: node --test auth/pqSeal/keyring.test.js
 */

'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const keyring = require('./keyring.mts');
const { PQ_SEAL_ALG, b64uDecode, b64uEncode, generateKeyPair, kidOf } = require('../../shared/pqSeal/index.mjs');

const DAY = 86_400_000;
const HOUR = 3_600_000;
const T0 = Date.parse('2026-12-08T10:00:00.000Z');

/**
 * The config store's secret half in memory. "Sealing" is a prefix, enough to see that what is
 * stored went through encryptValue and what is read came back through decryptValue.
 */
function memoryStore() {
    /** @type {Map<string, string>} */
    const rows = new Map();
    const counts = { reads: 0, mutations: 0 };
    const encryptValue = (/** @type {string} */ plain) => `sealed:${plain}`;
    const decryptValue = (/** @type {unknown} */ stored) => (typeof stored === 'string' && stored.startsWith('sealed:') ? stored.slice(7) : null);
    return {
        rows, counts,
        store: {
            encryptValue, decryptValue,
            getSecretFresh: async (/** @type {string} */ key) => { counts.reads += 1; return rows.has(key) ? decryptValue(rows.get(key)) : null; },
            setSecretIfAbsent: async (/** @type {string} */ key, /** @type {string} */ value) => {
                if (!rows.has(key)) rows.set(key, encryptValue(value));
                return decryptValue(rows.get(key));
            },
            mutateConfig: async (/** @type {string} */ key, /** @type {(current: unknown) => unknown} */ mutator) => {
                counts.mutations += 1;
                const next = mutator(rows.get(key) ?? null);
                rows.set(key, String(next));
                return next;
            },
        },
    };
}

/** @type {ReturnType<typeof memoryStore>} */
let m;
let now = T0;

beforeEach(() => {
    m = memoryStore();
    now = T0;
    delete process.env.PQ_SEAL_KEY_ROTATE_DAYS;
    delete process.env.PQ_SEAL_PREVIOUS_GRACE_HOURS;
    keyring.__resetForTests({ store: m.store, clock: () => now });
});

afterEach(() => {
    keyring.__resetForTests();
    delete process.env.PQ_SEAL_KEY_ROTATE_DAYS;
    delete process.env.PQ_SEAL_PREVIOUS_GRACE_HOURS;
});

/** A second process on the same store: its own memory, the same rows. */
function otherReplica() {
    keyring.__resetForTests({ store: m.store, clock: () => now });
}

test('the first ask makes the keyring, stores it sealed and answers its public half', async () => {
    const info = await keyring.publicKeyInfo();
    assert.equal(info.v, 1);
    assert.equal(info.alg, PQ_SEAL_ALG);
    assert.equal(info.previousKid, null);
    const publicKey = b64uDecode(info.publicKey);
    assert.ok(publicKey);
    assert.equal(kidOf(publicKey), info.kid);

    const stored = m.rows.get(keyring.KEYRING_SECRET);
    assert.ok(stored?.startsWith('sealed:'), 'stored through the secret store');
    const ring = JSON.parse(String(m.store.decryptValue(stored)));
    assert.equal(ring.current.kid, info.kid);
    assert.equal(ring.current.createdAt, '2026-12-08T10:00:00.000Z');
    assert.equal(ring.previous, null);
    assert.deepEqual(Object.keys(info).sort(), ['alg', 'kid', 'previousKid', 'publicKey', 'v'], 'no secret half in the answer');

    assert.equal((await keyring.secretKeyFor(info.kid))?.length, 32);
    assert.equal(await keyring.secretKeyFor('0000000000000000'), null);
});

test('the keyring is read from the store once a minute, and a second replica reads the same one', async () => {
    const first = await keyring.publicKeyInfo();
    const reads = m.counts.reads;
    await keyring.publicKeyInfo();
    await keyring.secretKeyFor(first.kid);
    assert.equal(m.counts.reads, reads, 'served from memory');
    now += 61_000;
    await keyring.publicKeyInfo();
    assert.equal(m.counts.reads, reads + 1);

    otherReplica();
    assert.equal((await keyring.publicKeyInfo()).kid, first.kid);
});

test('a secret key handed out is a copy: wiping it leaves the keyring intact', async () => {
    const { kid } = await keyring.publicKeyInfo();
    const a = await keyring.secretKeyFor(kid);
    assert.ok(a);
    const before = Buffer.from(a).toString('hex');
    a.fill(0);
    const b = await keyring.secretKeyFor(kid);
    assert.ok(b);
    assert.equal(Buffer.from(b).toString('hex'), before);
});

test('after 30 days the key is rotated; the previous one opens requests for 48 hours more', async () => {
    const first = await keyring.publicKeyInfo();
    now = T0 + 30 * DAY - 1;
    assert.equal((await keyring.publicKeyInfo()).kid, first.kid, 'not yet');

    now = T0 + 30 * DAY;
    const second = await keyring.publicKeyInfo();
    assert.notEqual(second.kid, first.kid);
    assert.equal(second.previousKid, first.kid);
    assert.ok(await keyring.secretKeyFor(second.kid));
    assert.ok(await keyring.secretKeyFor(first.kid), 'the previous key is still accepted');

    now = T0 + 30 * DAY + 48 * HOUR - 1;
    assert.ok(await keyring.secretKeyFor(first.kid));
    now = T0 + 30 * DAY + 48 * HOUR;
    assert.equal(await keyring.secretKeyFor(first.kid), null, 'the grace is over');
    assert.equal((await keyring.publicKeyInfo()).previousKid, null);
});

test('PQ_SEAL_KEY_ROTATE_DAYS and PQ_SEAL_PREVIOUS_GRACE_HOURS set both periods; 0 means never and none', async () => {
    process.env.PQ_SEAL_KEY_ROTATE_DAYS = '2';
    process.env.PQ_SEAL_PREVIOUS_GRACE_HOURS = '0';
    const first = await keyring.publicKeyInfo();
    now = T0 + 2 * DAY;
    const second = await keyring.publicKeyInfo();
    assert.notEqual(second.kid, first.kid);
    assert.equal(second.previousKid, null);
    assert.equal(await keyring.secretKeyFor(first.kid), null);

    process.env.PQ_SEAL_KEY_ROTATE_DAYS = '0';
    now = T0 + 1000 * DAY;
    assert.equal((await keyring.publicKeyInfo()).kid, second.kid, 'never rotated');
});

test('two replicas that find the key too old at the same moment rotate once', async () => {
    const first = await keyring.publicKeyInfo();
    now = T0 + 31 * DAY;

    // Replica A reads the stale keyring and is about to rotate; replica B gets there first.
    const realMutate = m.store.mutateConfig;
    let raced = false;
    m.store.mutateConfig = async (key, mutator) => {
        if (!raced) {
            raced = true;
            await realMutate(key, (stored) => {
                // B's keyring: for the test the same key under a fresh date, so it is not stale any more.
                const ring = JSON.parse(String(m.store.decryptValue(stored)));
                return m.store.encryptValue(JSON.stringify({ current: { ...ring.current, createdAt: new Date(now).toISOString() }, previous: null }));
            });
        }
        return realMutate(key, mutator);
    };
    const after = await keyring.publicKeyInfo();
    assert.equal(after.kid, first.kid, 'the keyring replica B stored is kept: A decided again under the lock');
    assert.equal(m.counts.mutations, 2);
});

test('a replica follows a rotation made elsewhere: within a minute, or sooner when asked for the new key', async () => {
    const first = await keyring.publicKeyInfo();

    // Another replica rotates: the stored keyring changes under this one's feet.
    const fresh = generateKeyPair();
    const ring = JSON.parse(String(m.store.decryptValue(m.rows.get(keyring.KEYRING_SECRET))));
    m.rows.set(keyring.KEYRING_SECRET, m.store.encryptValue(JSON.stringify({
        current: { kid: fresh.kid, pk: b64uEncode(fresh.publicKey), sk: b64uEncode(fresh.secretKey), createdAt: new Date(now).toISOString() },
        previous: { ...ring.current, createdAt: undefined, retiredAt: new Date(now).toISOString() },
    })));

    now += 1_000;
    assert.equal(await keyring.secretKeyFor(fresh.kid), null, 'a moment later this replica has not looked yet');
    assert.equal((await keyring.publicKeyInfo()).kid, first.kid);

    now += 5_000;
    assert.ok(await keyring.secretKeyFor(fresh.kid), 'asked for a key it does not know, it reads the store again');
    const info = await keyring.publicKeyInfo();
    assert.equal(info.kid, fresh.kid);
    assert.equal(info.previousKid, first.kid);
    assert.ok(await keyring.secretKeyFor(first.kid));
});

test('a stored keyring that no longer opens is replaced instead of failing every request', async () => {
    const first = await keyring.publicKeyInfo();
    m.rows.set(keyring.KEYRING_SECRET, 'not something this master key opens');
    otherReplica();
    const second = await keyring.publicKeyInfo();
    assert.notEqual(second.kid, first.kid);
    assert.equal(second.previousKid, null);
    assert.ok(m.rows.get(keyring.KEYRING_SECRET)?.startsWith('sealed:'));
});

test('a store that cannot keep the keyring is an error, not a key nobody else has', async () => {
    m.store.setSecretIfAbsent = async () => { throw new Error('no master key'); };
    await assert.rejects(keyring.publicKeyInfo(), /no master key/);
});
