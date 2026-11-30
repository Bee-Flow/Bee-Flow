/**
 * The Privacy Shield review questions that wait for a person, shared by every server process.
 *
 * A chat turn that pauses for a review (core/dlp/decisionQueue.js) waits in the process that runs its stream; the
 * person's answer arrives as its own request (routes/dlpDecision.js), which a load balancer without session affinity
 * can hand to ANOTHER process. That process did not know the question and answered "Decision not found". So every
 * question is also written here: the process that receives the answer stores it on the row, and the waiting process
 * picks it up.
 *
 * A row holds ids, times and the choice (redact / block / allow, the remember switch and the offsets of spans the
 * person marked); never the text under review. It is deleted once the turn has its answer, or when it expired.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { run, getOne, exec } = nodeRequire('../db.js') as {
    run: (sql: string, params?: unknown[]) => Promise<{ rowCount?: number } | unknown>;
    getOne: (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null>;
    exec: (sql: string) => Promise<unknown>;
};
const { makeStoreInit } = nodeRequire('./lib/storeInit.js') as { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };

const initDB = makeStoreInit('DlpDecisionStore', async () => {
    await exec(`
        CREATE TABLE IF NOT EXISTS dlp_pending_decisions (
            id TEXT PRIMARY KEY,
            user_id TEXT,
            expires_at TIMESTAMPTZ NOT NULL,
            decision_json TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
    await exec('CREATE INDEX IF NOT EXISTS idx_dlp_pending_decisions_expires ON dlp_pending_decisions(expires_at)');
});

const changed = (r: unknown): boolean => Number((r as { rowCount?: number } | null)?.rowCount ?? 0) > 0;

/** Write a question that waits, and clear the ones that expired. */
export async function createPending(id: string, userId: string | null, expiresAt: Date): Promise<void> {
    await initDB();
    await run('DELETE FROM dlp_pending_decisions WHERE expires_at < $1', [new Date().toISOString()]);
    await run('INSERT INTO dlp_pending_decisions (id, user_id, expires_at) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING', [id, userId, expiresAt.toISOString()]);
}

/** The owner rule of the queue: a question without an owner may be answered by anyone signed in, else only by its owner. */
const OWNER = '(user_id IS NULL OR user_id = $2)';

/**
 * Store the person's answer on a question that still waits, is not expired and is theirs. False when there is no such
 * question (another answer came first, it expired, or it is someone else's).
 */
export async function answerPending(id: string, callerUserId: string, decision: unknown): Promise<boolean> {
    await initDB();
    return changed(await run(
        `UPDATE dlp_pending_decisions SET decision_json = $3
          WHERE id = $1 AND ${OWNER} AND decision_json IS NULL AND expires_at > NOW()`,
        [id, callerUserId, JSON.stringify(decision)],
    ));
}

/** The review is still open: move the expiry. False when the question is gone or not theirs. */
export async function touchPending(id: string, callerUserId: string, expiresAt: Date): Promise<boolean> {
    await initDB();
    return changed(await run(
        `UPDATE dlp_pending_decisions SET expires_at = $3 WHERE id = $1 AND ${OWNER} AND decision_json IS NULL`,
        [id, callerUserId, expiresAt.toISOString()],
    ));
}

/** What the waiting process reads: the answer when there is one, and until when the question lives. */
export async function readPending(id: string): Promise<{ decision: unknown | null; expiresAt: number } | null> {
    await initDB();
    const row = await getOne('SELECT decision_json, expires_at FROM dlp_pending_decisions WHERE id = $1', [id]);
    if (!row) return null;
    let decision: unknown = null;
    if (typeof row.decision_json === 'string') {
        try { decision = JSON.parse(row.decision_json); } catch { decision = null; }
    }
    return { decision, expiresAt: new Date(String(row.expires_at)).getTime() };
}

/** The turn has its answer (or gave up): the row goes. */
export async function deletePending(id: string): Promise<void> {
    await initDB();
    await run('DELETE FROM dlp_pending_decisions WHERE id = $1', [id]);
}
