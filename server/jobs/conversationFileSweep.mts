/**
 * Conversation file sweep: delete the objects in storage of deleted conversations.
 *
 * A conversation delete (by the person, with its agent, by account or organisation erasure) queues the keys of
 * its files in storage_object_deletions in its own transaction (stores/agent/conversationFiles.mts). This job
 * works the queue in batches: a key that something else still refers to is taken off without a delete
 * (stores/storage/deletionQueue.mts says what counts), any other key's object is deleted and the key goes. A
 * delete that fails stays queued and is tried again after a back-off that doubles per attempt.
 *
 * Every CONVERSATION_FILE_SWEEP_INTERVAL_SECONDS (default 60), at most CONVERSATION_FILE_SWEEP_BATCH keys per
 * batch (default 100). Each pass logs what it did as counts, and how long the queue is when something failed:
 * never a key, which carries a file name. Runs only while object storage is up; the queue waits otherwise.
 *
 * MULTI-POD SAFE: one pass at a time across replicas, under a session advisory lock keyed by name
 * (core/scheduling/namedLock).
 *
 * Started from boot (boot/startupJobs.js):
 *   require('../jobs/conversationFileSweep.mts').start();
 */

import { createRequire } from 'node:module';
import type { Query } from '../stores/storage/deletionQueue.mts';

const nodeRequire = createRequire(import.meta.url);

export const LOCK_NAME = 'beeflow:job:conversationFileSweep';
export const INTERVAL_ENV = 'CONVERSATION_FILE_SWEEP_INTERVAL_SECONDS';
export const BATCH_ENV = 'CONVERSATION_FILE_SWEEP_BATCH';
/** A pass works at most this many batches, so one pass cannot run for ever; the next one goes on. */
export const MAX_BATCHES = 50;
/** An entry that failed this often is counted as failing in the log. */
export const FAILING_AFTER = 5;
const BOOT_DELAY_MS = 90 * 1000;

type Queue = typeof import('../stores/storage/deletionQueue.mts');
interface Client { query: Query }

export interface SweepDeps {
    pool: unknown;
    withNamedLock: (pool: unknown, name: string, fn: (client: Client) => Promise<SweepCounts>) => Promise<{ ran: boolean; value?: SweepCounts }>;
    queue: Queue;
    storage: { getStatus: () => { mode?: string | null }; deleteFile: (key: string) => Promise<unknown> };
    batchSize: () => number;
    log: { info: (m: string) => void; warn: (m: string, ...rest: unknown[]) => void };
}

export interface SweepCounts { deleted: number; kept: number; failed: number }

function envInt(name: string, fallback: number, bounds: { min?: number; max?: number }): number {
    return (nodeRequire('../utils/envNumber.mts') as typeof import('../utils/envNumber.mts')).envInt(name, fallback, bounds);
}

function defaultDeps(): SweepDeps {
    return {
        pool: nodeRequire('../db.js').pool,
        withNamedLock: nodeRequire('../core/scheduling/namedLock.js').withNamedLock,
        queue: nodeRequire('../stores/storage/deletionQueue.mts') as Queue,
        storage: nodeRequire('../stores/storageStore.js'),
        batchSize: () => envInt(BATCH_ENV, 100, { min: 1, max: 1000 }),
        log: nodeRequire('../telemetry/log.js'),
    };
}

let current: SweepDeps | null = null;
let running = false;
const d = (): SweepDeps => current ?? (current = defaultDeps());

/** Test hook: swap in some dependencies over the real ones; null or nothing goes back to the real ones. */
export function _setDeps(next?: Partial<SweepDeps> | null): void {
    current = next ? { ...defaultDeps(), ...next } : null;
    running = false;
}

/** What a failed delete is recorded as: the error's code or class, never its message (that may name the file). */
function reasonOf(err: unknown): string {
    const e = err as { code?: unknown; name?: unknown } | null;
    return String((e && (e.code || e.name)) || 'Error');
}

/** One batch. Answers its counts, and how many keys it looked at (fewer than the batch size: the queue is empty). */
async function sweepBatch(dep: SweepDeps, query: Query, limit: number): Promise<SweepCounts & { seen: number }> {
    const due = await dep.queue.dueDeletions(query, limit);
    const referenced = await dep.queue.referencedKeys(query, due.map((r) => r.key));
    await dep.queue.dropFromQueue(query, due.filter((r) => referenced.has(r.key)).map((r) => r.key));
    const deleted: string[] = [];
    let failed = 0;
    for (const row of due) {
        if (referenced.has(row.key)) continue;
        try {
            await dep.storage.deleteFile(row.key);
            deleted.push(row.key);
        } catch (err) {
            failed += 1;
            await dep.queue.postponeDeletion(query, row.key, row.attempts, reasonOf(err));
        }
    }
    await dep.queue.finishDeletions(query, deleted);
    return { deleted: deleted.length, kept: referenced.size, failed, seen: due.length };
}

async function sweepAll(dep: SweepDeps, query: Query): Promise<SweepCounts> {
    const total: SweepCounts = { deleted: 0, kept: 0, failed: 0 };
    const limit = dep.batchSize();
    for (let i = 0; i < MAX_BATCHES; i++) {
        const out = await sweepBatch(dep, query, limit);
        total.deleted += out.deleted;
        total.kept += out.kept;
        total.failed += out.failed;
        if (out.seen < limit || out.failed === out.seen) break;
    }
    if (total.failed > 0) {
        const stats = await dep.queue.queueStats(query, FAILING_AFTER);
        dep.log.warn(`[conversationFileSweep] ${total.failed} object delete(s) failed and stay queued; ${stats.pending} queued, ${stats.failing} failed ${FAILING_AFTER}+ times, oldest ${stats.oldestSeconds}s`);
    }
    return total;
}

/**
 * One pass. Resolves to its counts, or null when object storage is not up, another replica holds the lock, or
 * the pass failed (logged, never thrown).
 */
export async function runOnce(): Promise<SweepCounts | null> {
    if (running) return null;
    const dep = d();
    if (!dep.storage.getStatus().mode) return null;
    running = true;
    try {
        const out = await dep.withNamedLock(dep.pool, LOCK_NAME, (client) => sweepAll(dep, (sql, params) => client.query(sql, params)));
        if (!out.ran || !out.value) return null;
        const { deleted, kept } = out.value;
        if (deleted || kept) dep.log.info(`[conversationFileSweep] deleted ${deleted} object(s) of deleted conversations; kept ${kept} still in use`);
        return out.value;
    } catch (err) {
        dep.log.warn('[conversationFileSweep] pass failed:', reasonOf(err));
        return null;
    } finally {
        running = false;
    }
}

const timer: { start: () => void, stop: () => void } = nodeRequire('./lib/periodicTimer.js').periodicJob({
    run: () => runOnce(), bootDelayMs: BOOT_DELAY_MS,
    intervalMs: envInt(INTERVAL_ENV, 60, { min: 5, max: 86400 }) * 1000,
    onStart: () => d().log.info('[conversationFileSweep] Started'),
});

export const { start, stop } = timer;
