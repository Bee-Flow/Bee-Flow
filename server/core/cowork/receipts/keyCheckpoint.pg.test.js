// @typecheck
/**
 * The hybrid key checkpoint (./keyCheckpoint.mts) on a real Postgres (PGlite): a chain whose last receipt is still
 * Ed25519 (an item that has not run since the keyring) gets one receipt signed with the hybrid key that names the
 * Ed25519 key, and the chain verifies with it; a second pass, a chain already on the hybrid key and a chain without
 * signatures get nothing; a run's receipt after the checkpoint links on as usual; no signing key, no checkpoint.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/cowork/receipts/keyCheckpoint.pg.test.js
 */

'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const { store } = require('../../../stores/coworkStore.testkit').coworkStoreOnPglite();
const { makeCoworkReceipts, initDB } = require('../../../stores/coworkReceipts.mts');
const { issueReceipts } = require('./issueReceipts.mts');
const { verifyReceipts } = require('./verifyReceipts.mts');
const { receiptKeyring, _forgetReceiptKey, ED25519, HYBRID } = require('./receiptKey.mts');
const { checkpointEd25519Chains, checkpointRunId, CHECKPOINT_KIND } = require('./keyCheckpoint.mts');

const receipts = makeCoworkReceipts({ ready: initDB });
const { memorySecrets: secrets } = require('./receipts.testkit');
/** @type {import('../plan/planTypes.mts').ToolLookups} */
const lookups = { appOfTool: () => null, effectOfTool: () => 'reads', isOpenWebRead: () => false };
const AT = new Date('2026-12-10T12:00:00.000Z');

let installation = secrets();
const ring = () => receiptKeyring(installation);
const checkpointDeps = () => ({
    chainsOnEd25519: receipts.chainsOnEd25519, withChain: receipts.withChain,
    signingKey: async () => (await ring()).signing, now: () => AT,
});
const issueDeps = () => ({
    withChain: receipts.withChain, planOf: receipts.planOf, stepsOf: receipts.stepsOf, itemsWithPending: receipts.itemsWithPending,
    signingKey: async () => (await ring()).signing, lookups,
});

beforeEach(() => {
    _forgetReceiptKey();
    installation = secrets();
});

const { item, closedRuns, issueAsBefore } = require('./legacyChain.testkit').legacyChain({
    store, receipts, lookups, installation: () => installation,
});

test('a chain last signed with Ed25519 gets one hybrid checkpoint that names the Ed25519 key, and verifies', async () => {
    const id = await item();
    await closedRuns(id, 2);
    const ed = await issueAsBefore(id);

    const first = await checkpointEd25519Chains(checkpointDeps());
    assert.ok(first.checkpointed >= 1);
    const { keys, signing } = await ring();
    assert.ok(signing);
    const chain = await receipts.listReceipts(id);
    assert.deepStrictEqual(chain.map((r) => r.alg), [ED25519, ED25519, HYBRID]);
    const cp = chain[2];
    assert.strictEqual(cp.runId, checkpointRunId(id, signing.keyId));
    assert.deepStrictEqual(cp.payload, { v: 1, kind: CHECKPOINT_KIND, itemId: id, at: AT.toISOString(), prevKeyId: ed.keyId });
    assert.strictEqual(cp.prevHash, chain[1].hash, 'its hash covers the Ed25519 history');
    assert.ok(cp.pqSignature);
    assert.deepStrictEqual(verifyReceipts(chain, keys).problem, null);

    // A second pass finds nothing to do; the next run's receipt links on under the hybrid key.
    assert.deepStrictEqual(await checkpointEd25519Chains(checkpointDeps()), { checkpointed: 0, failed: 0 });
    await closedRuns(id, 1);
    assert.strictEqual(await issueReceipts(id, issueDeps()), 1);
    const after = await receipts.listReceipts(id);
    assert.strictEqual(after.length, 4);
    assert.strictEqual(after[3].payload.prevKeyId, undefined, 'no second switch');
    assert.strictEqual(verifyReceipts(after, keys).ok, true);
});

test('a chain already on the hybrid key, or with no signature at all, gets no checkpoint', async () => {
    const hybrid = await item();
    await closedRuns(hybrid, 1);
    await issueReceipts(hybrid, issueDeps());
    const unsigned = await item();
    await closedRuns(unsigned, 1);
    await issueReceipts(unsigned, { ...issueDeps(), signingKey: async () => null });

    await checkpointEd25519Chains(checkpointDeps());
    assert.strictEqual((await receipts.listReceipts(hybrid)).length, 1);
    assert.strictEqual((await receipts.listReceipts(unsigned)).length, 1);
});

test('without a signing key nothing is appended; the next start tries again', async () => {
    const id = await item();
    await closedRuns(id, 1);
    await issueAsBefore(id);
    assert.deepStrictEqual(await checkpointEd25519Chains({ ...checkpointDeps(), signingKey: async () => null }), { checkpointed: 0, failed: 0 });
    assert.strictEqual((await receipts.listReceipts(id)).length, 1);
    assert.ok((await receipts.chainsOnEd25519(500)).includes(id));
});
