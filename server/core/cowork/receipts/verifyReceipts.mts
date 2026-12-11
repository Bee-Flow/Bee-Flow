/**
 * Checking an item's receipt chain (./issueReceipts.mts makes it): every receipt follows the one before it (no gap in
 * its number), names the hash of the one before it (no receipt taken out and the rest re-linked), still hashes to what
 * it says (nothing edited), and carries a valid signature of a key in the installation's keyring (./receiptKey.mts).
 * Pure: receipts and public keys in, a verdict out. The first problem found is named; the rest of the chain is not
 * trusted after it.
 *
 * A receipt without a signature is acceptable only BEFORE the chain's first signed one (issued while the installation
 * had no key yet). After it, a missing signature is a `signature` problem: whoever can write the table can recompute
 * every hash, and clearing the signature must not turn an edit into a chain that holds.
 *
 * A chain may change keys (Ed25519 to the hybrid key, and any rotation later), but only at a link signed by the new
 * key whose payload names the key it takes over from (`prevKeyId`), never back to a key it left, and never onto an
 * Ed25519 key. Anything else is a `signature` problem too: a receipt signed by another key in the middle of a chain,
 * or a payload that names a switch that did not happen.
 */

import { hashPayload, linkHash } from './receiptHash.mts';
import { algOf, ED25519, verifyReceiptSignature, type PublicReceiptKey } from './receiptKey.mts';
import type { StoredReceipt } from '../../../stores/coworkReceipts.mts';

export type ChainProblem = 'gap' | 'link' | 'content' | 'signature';

export interface ChainVerdict {
    ok: boolean;
    count: number;
    /** The first receipt that does not hold, and why; null when the whole chain holds. */
    problem: { seq: number; kind: ChainProblem } | null;
    /** Receipts issued without a key (no master key at the time); their chain still holds. */
    unsigned: number;
    head: { seq: number; hash: string } | null;
}

/** What the walk remembers of the signed receipts so far. */
interface KeyTrail { signed: boolean; current: string | null; left: Set<string> }

/** Does the receipt's signature hold under the keyring? With no keys at all, only the chain is checked. */
function signatureHolds(r: StoredReceipt, keys: readonly PublicReceiptKey[]): boolean {
    if (keys.length === 0) return true;
    const key = keys.find((k) => k.keyId === r.keyId);
    return !!key && verifyReceiptSignature(r, key);
}

/** Is the key of this signed receipt the one the chain is on, or a switch the chain allows? */
function keyFollows(r: StoredReceipt, trail: KeyTrail): boolean {
    const named = (r.payload as { prevKeyId?: unknown }).prevKeyId;
    const switching = trail.signed && r.keyId !== trail.current;
    if (!switching) return named === undefined;
    return !!trail.current && named === trail.current && !!r.keyId && !trail.left.has(r.keyId) && algOf(r) !== ED25519;
}

/** Check one receipt against the hash of the one before it. Null when it holds. */
function problemOf(r: StoredReceipt, expectedSeq: number, prevHash: string, keys: readonly PublicReceiptKey[], trail: KeyTrail): ChainProblem | null {
    if (r.seq !== expectedSeq) return 'gap';
    if (r.prevHash !== prevHash) return 'link';
    if (hashPayload(r.payload) !== r.payloadHash || linkHash(r.prevHash, r.payloadHash) !== r.hash) return 'content';
    if (!r.signature) return trail.signed ? 'signature' : null;
    return signatureHolds(r, keys) && keyFollows(r, trail) ? null : 'signature';
}

/** The verdict on a chain, given oldest first, against the installation's keys (null or empty: chain only). */
export function verifyReceipts(receipts: StoredReceipt[], keys: readonly PublicReceiptKey[] | null): ChainVerdict {
    let prevHash = '';
    let unsigned = 0;
    const trail: KeyTrail = { signed: false, current: null, left: new Set() };
    for (const [i, r] of receipts.entries()) {
        const kind = problemOf(r, i + 1, prevHash, keys ?? [], trail);
        if (kind) return { ok: false, count: receipts.length, problem: { seq: r.seq, kind }, unsigned, head: null };
        if (r.signature) {
            if (trail.current !== null && trail.current !== r.keyId) trail.left.add(trail.current);
            trail.signed = true;
            trail.current = r.keyId;
        } else {
            unsigned += 1;
        }
        prevHash = r.hash;
    }
    const last = receipts.at(-1);
    return { ok: true, count: receipts.length, problem: null, unsigned, head: last ? { seq: last.seq, hash: last.hash } : null };
}
