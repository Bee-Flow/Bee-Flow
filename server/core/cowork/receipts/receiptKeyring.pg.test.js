// @typecheck
/**
 * The receipt keyring on a real Postgres (PGlite): a chain signed with the Ed25519 key from before the keyring still
 * verifies; a chain that moves from Ed25519 to the hybrid key (ECDSA P-384 + ML-DSA-87) verifies, and its first
 * hybrid receipt names the key it took over from; a key switch that does not name the key before it, names another
 * one, comes from a key outside the keyring or moves back to Ed25519 is a bad signature, and so is a hybrid receipt
 * missing either half; the export holds every receipt's hashes, both signatures and its key id, the keys and how to
 * check them, and verifies on its own.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/cowork/receipts/receiptKeyring.pg.test.js
 */

'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const { sign, createPrivateKey } = require('node:crypto');
const { store } = require('../../../stores/coworkStore.testkit').coworkStoreOnPglite();
const { makeCoworkReceipts, initDB } = require('../../../stores/coworkReceipts.mts');
const { issueReceipts, sealReceipt } = require('./issueReceipts.mts');
const { verifyReceipts } = require('./verifyReceipts.mts');
const { hashPayload, linkHash } = require('./receiptHash.mts');
const { receiptFacts } = require('./receiptFacts.mts');
const { receiptKeyring, ed25519Key, _forgetReceiptKey, ED25519, HYBRID } = require('./receiptKey.mts');
const { receiptsOf, receiptKeys, VERIFY_GUIDE } = require('../../../usecases/coworkReceipts.mts');

const receipts = makeCoworkReceipts({ ready: initDB });

const { memorySecrets: secrets } = require('./receipts.testkit');
/** @type {import('../plan/planTypes.mts').ToolLookups} */
const lookups = { appOfTool: () => null, effectOfTool: () => 'reads', isOpenWebRead: () => false };

/** An installation from before the keyring: it has its Ed25519 key in the config store. */
let installation = secrets();
const ring = () => receiptKeyring(installation);
const deps = () => ({
    withChain: receipts.withChain, planOf: receipts.planOf, stepsOf: receipts.stepsOf, itemsWithPending: receipts.itemsWithPending,
    signingKey: async () => (await ring()).signing, lookups,
});

beforeEach(() => {
    _forgetReceiptKey();
    installation = secrets();
});

async function item() {
    const s = await store.createSchedule({ userId: 'ann', title: 'Supplier radar', prompt: 'Read the mail.', repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 86_400_000).toISOString() });
    return /** @type {{ id: string }} */ (s).id;
}

async function closedRuns(/** @type {string} */ id, /** @type {number} */ n) {
    for (let i = 0; i < n; i += 1) {
        const runId = /** @type {string} */ (await store.markRunning(id, { triggerKind: 'manual' }));
        await store.markCompleted(id, 'Done.', { runId });
    }
}

/** Issue the pending receipts the way the version before the keyring did: Ed25519 over the hash, no alg column value. */
async function issueAsBefore(/** @type {string} */ id) {
    const ed = /** @type {NonNullable<Awaited<ReturnType<typeof ed25519Key>>>} */ (await ed25519Key(installation));
    _forgetReceiptKey();
    await receipts.withChain(id, async (tx) => {
        let head = await tx.head();
        for (const run of await tx.pending(50)) {
            const payload = receiptFacts({ run, plan: null, steps: [], lookups });
            const prevHash = head?.hash ?? '';
            const payloadHash = hashPayload(payload);
            const hash = linkHash(prevHash, payloadHash);
            const signature = sign(null, Buffer.from(hash, 'utf8'), createPrivateKey(ed.privateKeyPem)).toString('base64url');
            const seq = (head?.seq ?? 0) + 1;
            await tx.append(seq, { runId: run.id, payload: /** @type {any} */ (payload), payloadHash, prevHash, hash, signature, pqSignature: null, keyId: ed.keyId, alg: null });
            head = { seq, hash, keyId: ed.keyId };
        }
    });
    return ed;
}

/** Two receipts signed with Ed25519, then two with the hybrid key. */
async function mixedChain() {
    const id = await item();
    await closedRuns(id, 2);
    const ed = await issueAsBefore(id);
    await closedRuns(id, 2);
    assert.strictEqual(await issueReceipts(id, deps()), 2);
    return { id, ed, chain: await receipts.listReceipts(id) };
}

/** A receipt in place of `r`, sealed again over `facts` with `key` (a forger's own work, every hash recomputed). */
function resealed(/** @type {any} */ r, /** @type {any} */ facts, /** @type {any} */ key, /** @type {string | null} */ prevKeyId) {
    return { ...r, ...sealReceipt(facts, r.prevHash, key, prevKeyId) };
}
const withoutPrevKeyId = (/** @type {Record<string, unknown>} */ p) => { const { prevKeyId: _drop, ...rest } = p; return rest; };

test('a chain signed with the Ed25519 key from before the keyring still verifies; the key is listed, verify-only', async () => {
    const id = await item();
    await closedRuns(id, 3);
    const ed = await issueAsBefore(id);
    const chain = await receipts.listReceipts(id);
    assert.deepStrictEqual(chain.map((r) => [r.alg, r.keyId, r.pqSignature]), Array(3).fill([ED25519, ed.keyId, null]), 'a signed row without alg reads as Ed25519');
    const { keys } = await ring();
    assert.deepStrictEqual(keys.map((k) => [k.alg, k.status]), [[ED25519, 'verify-only'], [HYBRID, 'active']]);
    assert.deepStrictEqual(verifyReceipts(chain, keys), { ok: true, count: 3, problem: null, unsigned: 0, head: { seq: 3, hash: chain[2].hash } });
});

test('a mixed chain verifies: the first hybrid receipt names the Ed25519 key it took over from, and carries both signatures', async () => {
    const { ed, chain } = await mixedChain();
    const { keys, signing } = await ring();
    assert.ok(signing);
    assert.deepStrictEqual(chain.map((r) => r.alg), [ED25519, ED25519, HYBRID, HYBRID]);
    assert.deepStrictEqual(chain.map((r) => r.keyId), [ed.keyId, ed.keyId, signing.keyId, signing.keyId]);
    assert.strictEqual(chain[2].payload.prevKeyId, ed.keyId, 'the switch is named inside the signed payload');
    assert.strictEqual(chain[3].payload.prevKeyId, undefined, 'only at the switch');
    assert.ok(chain[2].pqSignature && chain[2].pqSignature.length > 4000, 'an ML-DSA-87 signature');
    assert.deepStrictEqual(verifyReceipts(chain, keys).problem, null);
    assert.strictEqual(verifyReceipts(chain, keys).ok, true);
});

test('a forged key switch is a bad signature: unnamed, wrongly named, a foreign key, back to Ed25519, or one half missing', async () => {
    const { ed, chain } = await mixedChain();
    const { keys, signing } = await ring();
    const [r1, r2, r3, r4] = chain;
    const facts3 = withoutPrevKeyId(r3.payload);
    const bad = (/** @type {any[]} */ c) => verifyReceipts(c, keys).problem;

    assert.deepStrictEqual(bad([r1, r2, resealed(r3, facts3, signing, null), r4]), { seq: 3, kind: 'signature' }, 'the new key does not name the old one');
    assert.deepStrictEqual(bad([r1, r2, resealed(r3, { ...facts3, prevKeyId: 'feedfacefeedface' }, signing, null), r4]), { seq: 3, kind: 'signature' }, 'it names another key');

    // A key of another installation, naming the right key before it: not in this keyring.
    _forgetReceiptKey();
    const foreign = (await receiptKeyring(secrets())).signing;
    _forgetReceiptKey();
    assert.deepStrictEqual(bad([r1, r2, resealed(r3, facts3, foreign, ed.keyId)]), { seq: 3, kind: 'signature' });
    // ... and with that key in the list, the link before it still decides: it may not take over mid-chain unnamed.
    const foreignKeys = [...keys, { keyId: foreign?.keyId, alg: HYBRID, status: 'verify-only', publicKeyPem: foreign?.publicKeyPem, pqPublicKeyPem: foreign?.pqPublicKeyPem }];
    assert.deepStrictEqual(verifyReceipts(/** @type {any} */ ([r1, r2, r3, resealed(r4, r4.payload, foreign, null)]), /** @type {any} */ (foreignKeys)).problem, { seq: 4, kind: 'signature' });

    // Back to the Ed25519 key after the hybrid one, even naming the switch.
    const back = { ...r4.payload, prevKeyId: signing?.keyId };
    const backHash = linkHash(r3.hash, hashPayload(back));
    const edSig = sign(null, Buffer.from(backHash, 'utf8'), createPrivateKey(ed.privateKeyPem)).toString('base64url');
    const backToEd = { ...r4, payload: back, payloadHash: hashPayload(back), hash: backHash, signature: edSig, pqSignature: null, keyId: ed.keyId, alg: ED25519 };
    assert.deepStrictEqual(bad([r1, r2, r3, backToEd]), { seq: 4, kind: 'signature' });

    // A hybrid receipt holds only with both halves.
    assert.deepStrictEqual(bad([r1, r2, { ...r3, pqSignature: null }, r4]), { seq: 3, kind: 'signature' });
    assert.deepStrictEqual(bad([r1, r2, { ...r3, pqSignature: r4.pqSignature }, r4]), { seq: 3, kind: 'signature' });
    assert.deepStrictEqual(bad([r1, r2, { ...r3, signature: r4.signature }, r4]), { seq: 3, kind: 'signature' });
    assert.deepStrictEqual(bad([r1, r2, { ...r3, alg: ED25519 }, r4]), { seq: 3, kind: 'signature' }, 'the alg must be the key\'s');
    // A switch named where the key did not change.
    assert.deepStrictEqual(bad([r1, r2, r3, resealed(r4, { ...r4.payload, prevKeyId: ed.keyId }, signing, null)]), { seq: 4, kind: 'signature' });
});

test('the export holds each receipt\'s hashes, both signatures and key id, every key and how to check them, and verifies on its own', async () => {
    const { id, ed, chain } = await mixedChain();
    const viewDeps = { listReceipts: receipts.listReceipts, receiptOfRun: receipts.receiptOfRun, countMissing: async () => 0, keyring: ring };
    const view = await receiptsOf({ id, userId: 'ann' }, new Date(), viewDeps);
    const exported = JSON.parse(JSON.stringify(view));
    const { signing } = await ring();
    assert.strictEqual(exported.keyId, signing?.keyId);
    assert.deepStrictEqual(exported.keys.map((/** @type {any} */ k) => [k.keyId, k.alg, k.status, !!k.publicKeyPem, !!k.pqPublicKeyPem]), [
        [ed.keyId, ED25519, 'verify-only', true, false],
        [signing?.keyId, HYBRID, 'active', true, true],
    ]);
    assert.deepStrictEqual(exported.verification, [...VERIFY_GUIDE]);
    const newest = exported.receipts[0];
    assert.deepStrictEqual([newest.seq, newest.alg, newest.keyId, newest.hash, newest.signature, newest.pqSignature, newest.signed],
        [4, HYBRID, signing?.keyId, chain[3].hash, chain[3].signature, chain[3].pqSignature, true]);
    assert.deepStrictEqual([exported.receipts[3].alg, exported.receipts[3].pqSignature, exported.receipts[3].signed], [ED25519, null, true]);
    assert.ok(exported.receipts.every((/** @type {any} */ r) => r.payloadHash && typeof r.prevHash === 'string'));
    assert.strictEqual(verifyReceipts([...exported.receipts].reverse(), exported.keys).ok, true, 'the file alone is enough to check the chain');

    const published = await receiptKeys({ keyring: ring });
    assert.deepStrictEqual([published.key?.keyId, published.key?.status, published.keys.length], [signing?.keyId, 'active', 2]);
});
