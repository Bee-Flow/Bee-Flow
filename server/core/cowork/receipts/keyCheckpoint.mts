/**
 * A hybrid checkpoint for every receipt chain still last signed with the Ed25519 key (decision record 0051).
 *
 * The first hybrid receipt in a chain names the Ed25519 key it takes over from (`prevKeyId`) and its hash covers every
 * receipt before it, so from that receipt on the chain's history is protected by ECDSA P-384 and ML-DSA-87. An item
 * that has not run since the keyring came would stay on Ed25519 alone: this appends one receipt to each such chain,
 * signed with the hybrid key, that records nothing but the switch:
 *
 *   payload  { v: 1, kind: 'key_checkpoint', itemId, at, prevKeyId }
 *   run_id   `key-checkpoint:<new key id>:<item id>` (the column is unique and names no run: there is none)
 *
 * The chain check (./verifyReceipts.mts) needs nothing new: a checkpoint is a key switch like any other. Under the
 * item's chain lock, and only when the chain's last signed receipt is still Ed25519, so two replicas, or a run's own
 * receipt in the same moment, add no second one. Nothing happens without a signing key (no master key); the next start
 * tries again.
 *
 * `start()` is called from boot (boot/startupJobs.js): requiring this module starts nothing.
 */

import { createRequire } from 'node:module';
import { sealReceipt } from './issueReceipts.mts';
import { ED25519, receiptKeyring, type SigningKey } from './receiptKey.mts';
import type { ChainTx } from '../../../stores/coworkReceipts.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../telemetry/log.js') as { info: (m: string) => void; warn: (m: string) => void };

export const CHECKPOINT_KIND = 'key_checkpoint';
const BATCH = 200;

export interface CheckpointPayload { v: 1; kind: typeof CHECKPOINT_KIND; itemId: string; at: string }

export interface CheckpointDeps {
    chainsOnEd25519: (limit: number, afterId?: string) => Promise<string[]>;
    withChain: <T>(scheduleId: string, fn: (tx: ChainTx) => Promise<T>) => Promise<T>;
    signingKey: () => Promise<SigningKey | null>;
    now: () => Date;
}

const defaults = (): CheckpointDeps => {
    const store = (nodeRequire('../../../stores/coworkReceipts.mts') as typeof import('../../../stores/coworkReceipts.mts')).coworkReceipts();
    return {
        chainsOnEd25519: (limit, afterId) => store.chainsOnEd25519(limit, afterId),
        withChain: (id, fn) => store.withChain(id, fn),
        signingKey: async () => (await receiptKeyring()).signing,
        now: () => new Date(),
    };
};

/** The run id a checkpoint is stored under: one per chain and key. */
export const checkpointRunId = (scheduleId: string, keyId: string): string => `key-checkpoint:${keyId}:${scheduleId}`;

/** Append the checkpoint to one chain when its last signed receipt is still Ed25519. Answers whether it did. */
export async function checkpointChain(scheduleId: string, key: SigningKey, deps: Pick<CheckpointDeps, 'withChain' | 'now'>): Promise<boolean> {
    return deps.withChain(scheduleId, async (tx) => {
        const head = await tx.head();
        if (!head?.keyId || head.alg !== ED25519) return false;
        const facts: CheckpointPayload = { v: 1, kind: CHECKPOINT_KIND, itemId: scheduleId, at: deps.now().toISOString() };
        const { payload, ...sealed } = sealReceipt(facts, head.hash, key, head.keyId);
        await tx.append(head.seq + 1, { runId: checkpointRunId(scheduleId, key.keyId), payload: { ...payload }, ...sealed });
        return true;
    });
}

/** Every chain still on Ed25519 gets its checkpoint. A chain that fails is left for the next start. */
export async function checkpointEd25519Chains(deps: CheckpointDeps = defaults()): Promise<{ checkpointed: number; failed: number }> {
    const out = { checkpointed: 0, failed: 0 };
    const key = await deps.signingKey();
    if (!key) return out;
    let after = '';
    for (;;) {
        const ids = await deps.chainsOnEd25519(BATCH, after);
        for (const id of ids) {
            try {
                if (await checkpointChain(id, key, deps)) out.checkpointed += 1;
            } catch (e) {
                out.failed += 1;
                log.warn(`[Cowork] no key checkpoint for the receipts of ${id} now: ${(e as Error).message}`);
            }
        }
        if (ids.length < BATCH) break;
        after = ids[ids.length - 1] as string;
    }
    if (out.checkpointed || out.failed) log.info(`[Cowork] receipt key checkpoints: ${out.checkpointed} added, ${out.failed} left for the next start`);
    return out;
}

let started = false;

/** Run once, in the background, after boot. Answers false when already started. */
export function start(): boolean {
    if (started) return false;
    started = true;
    setImmediate(() => {
        checkpointEd25519Chains().catch((e: unknown) => log.warn(`[Cowork] the receipt key checkpoints did not run: ${(e as Error).message}`));
    });
    return true;
}
