/**
 * An item's run receipts, for its owner (routes/coworkReceiptRoutes.js): the chain with its verdict
 * (core/cowork/receipts/verifyReceipts.mts), one run's receipt, and the installation's public keys so a receipt can be
 * checked outside Bee Flow. A closed run that still has no receipt after the sweep had its chance shows as missing:
 * the chain alone cannot show a receipt that was never issued.
 *
 * The chain view is also the export ("Export receipts"): every receipt with its hashes, signatures and key id, the
 * public keys, and how to check them by hand (VERIFY_GUIDE).
 */

import { createRequire } from 'node:module';
import { verifyReceipts, type ChainVerdict } from '../core/cowork/receipts/verifyReceipts.mts';
import { receiptKeyring, verifyReceiptSignature, type PublicReceiptKey, type ReceiptKeyring } from '../core/cowork/receipts/receiptKey.mts';
import type { StoredReceipt } from '../stores/coworkReceipts.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

interface Item { id: string; userId: string }

export interface ReceiptsDeps {
    listReceipts: (scheduleId: string) => Promise<StoredReceipt[]>;
    receiptOfRun: (scheduleId: string, runId: string) => Promise<StoredReceipt | null>;
    countMissing: (scheduleId: string, before: Date) => Promise<number>;
    keyring: () => Promise<ReceiptKeyring>;
}

const defaults = (): ReceiptsDeps => {
    const store = () => (nodeRequire('../stores/coworkReceipts.mts') as typeof import('../stores/coworkReceipts.mts')).coworkReceipts();
    return {
        listReceipts: (id) => store().listReceipts(id),
        receiptOfRun: (id, runId) => store().receiptOfRun(id, runId),
        countMissing: (id, before) => store().countMissing(id, before),
        keyring: () => receiptKeyring(),
    };
};

/** How long after it closed a run may still be waiting for its receipt (the sweep runs every five minutes). */
export const GRACE_MS = 15 * 60_000;

/** How to check an exported chain without Bee Flow; the same steps as decision record 0051. */
export const VERIFY_GUIDE: readonly string[] = Object.freeze([
    'Take the receipts in seq order, starting at 1 with no number missing.',
    'payloadHash = hex(sha256(canonical JSON of payload)): object keys sorted by code point at every level, no whitespace.',
    'hash = hex(sha256(prevHash + payloadHash)) over the UTF-8 text; prevHash is "" for the first receipt and the previous receipt\'s hash after that.',
    'Find the key whose keyId is the receipt\'s keyId in keys. A receipt without a signature is acceptable only before the chain\'s first signed one.',
    'alg Ed25519: signature is an Ed25519 signature (base64url) over the UTF-8 text of hash, under publicKeyPem.',
    'alg ECDSA-P384-SHA384+ML-DSA-87: the message is the UTF-8 text "bf-cowork-receipt-v2\\n" + keyId + "\\n" + hash. signature is ECDSA P-384 with SHA-384 (DER, base64url) under publicKeyPem; pqSignature is ML-DSA-87 (FIPS 204, empty context, base64url) under pqPublicKeyPem. Both must hold.',
    'A receipt signed with another key than the signed receipt before it must name that earlier key in payload.prevKeyId; a key the chain left never signs again, and a chain never moves onto an Ed25519 key.',
]);

export interface ReceiptLine {
    seq: number; runId: string; at: string | null; status: unknown; kind: unknown; signed: boolean; payload: Record<string, unknown>;
    payloadHash: string; prevHash: string; hash: string;
    keyId: string | null; alg: string | null; signature: string | null; pqSignature: string | null;
}
export interface ReceiptsView {
    verdict: ChainVerdict;
    missingRuns: number;
    /** The key new receipts are signed with; null when receipts are issued unsigned. */
    keyId: string | null;
    keys: PublicReceiptKey[];
    verification: readonly string[];
    receipts: ReceiptLine[];
}

const activeOf = (ring: ReceiptKeyring): PublicReceiptKey | null => ring.keys.find((k) => k.status === 'active') ?? null;

function lineOf(r: StoredReceipt, ring: ReceiptKeyring): ReceiptLine {
    const key = ring.keys.find((k) => k.keyId === r.keyId);
    return {
        seq: r.seq, runId: r.runId, at: r.createdAt, status: r.payload.status, kind: r.payload.kind,
        signed: !!key && verifyReceiptSignature(r, key), payload: r.payload,
        payloadHash: r.payloadHash, prevHash: r.prevHash, hash: r.hash,
        keyId: r.keyId, alg: r.alg, signature: r.signature, pqSignature: r.pqSignature,
    };
}

/** The item's chain, newest first, with the verdict over all of it, the public keys and how to check it by hand. */
export async function receiptsOf(item: Item, now: Date = new Date(), deps: ReceiptsDeps = defaults()): Promise<ReceiptsView> {
    const [receipts, ring, missingRuns] = await Promise.all([deps.listReceipts(item.id), deps.keyring(), deps.countMissing(item.id, new Date(now.getTime() - GRACE_MS))]);
    const verdict = verifyReceipts(receipts, ring.keys);
    return {
        verdict, missingRuns, keyId: activeOf(ring)?.keyId ?? null, keys: ring.keys, verification: VERIFY_GUIDE,
        receipts: receipts.map((r) => lineOf(r, ring)).reverse(),
    };
}

/** One run's receipt, or 404 when it has none (yet). */
export async function receiptOfRun(item: Item, runId: string, deps: ReceiptsDeps = defaults()): Promise<ReceiptLine> {
    const [receipt, ring] = await Promise.all([deps.receiptOfRun(item.id, runId), deps.keyring()]);
    if (!receipt) throw new HttpError(404, 'cowork_receipt_missing', 'This run has no receipt yet.');
    return lineOf(receipt, ring);
}

/** The installation's public keys, for checking a receipt elsewhere: the signing key (null when receipts are not signed) and every key. */
export async function receiptKeys(deps: Pick<ReceiptsDeps, 'keyring'> = defaults()): Promise<{ key: PublicReceiptKey | null; keys: PublicReceiptKey[]; verification: readonly string[] }> {
    const ring = await deps.keyring();
    return { key: activeOf(ring), keys: ring.keys, verification: VERIFY_GUIDE };
}
