// @typecheck
/**
 * Shared set-up of the receipt keyring tests on PGlite: an item, closed runs of it, and its pending receipts issued
 * the way the version before the keyring did (Ed25519 over the hash, no alg column value).
 *
 *   const chain = legacyChain({ store, receipts, lookups, installation: () => installation });
 *   const id = await chain.item();
 *   await chain.closedRuns(id, 2);
 *   const ed = await chain.issueAsBefore(id);
 */

'use strict';

const { sign, createPrivateKey } = require('node:crypto');
const { hashPayload, linkHash } = require('./receiptHash.mts');
const { receiptFacts } = require('./receiptFacts.mts');
const { ed25519Key, _forgetReceiptKey } = require('./receiptKey.mts');

/**
 * @param {{
 *   store: typeof import('../../../stores/coworkStore'),
 *   receipts: ReturnType<typeof import('../../../stores/coworkReceipts.mts').makeCoworkReceipts>,
 *   lookups: import('../plan/planTypes.mts').ToolLookups,
 *   installation: () => import('./receiptKey.mts').SecretStore,
 * }} world
 */
function legacyChain({ store, receipts, lookups, installation }) {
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
        const ed = /** @type {NonNullable<Awaited<ReturnType<typeof ed25519Key>>>} */ (await ed25519Key(installation()));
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
                await tx.append(seq, { runId: run.id, payload: /** @type {import('../../../stores/coworkReceipts.mts').NewReceipt['payload']} */ (/** @type {unknown} */ (payload)), payloadHash, prevHash, hash, signature, pqSignature: null, keyId: ed.keyId, alg: null });
                head = { seq, hash, keyId: ed.keyId, alg: null };
            }
        });
        return ed;
    }

    return { item, closedRuns, issueAsBefore };
}

module.exports = { legacyChain };
