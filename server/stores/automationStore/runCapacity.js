// @typecheck strict
'use strict';

const { HttpError } = require('../../shared/httpErrors');
const MAX_QUEUED_RUNS = 100;
const { initDB, withTransaction, pool } = require('./core');
const { settingsSql } = require('./runPolicySql');

const contenders = `automation_id = $1 AND mode = 'live' AND is_test IS NOT TRUE
    AND (status = 'running' OR (status = 'queued' AND cancel_requested IS NOT TRUE))`;

/**
 * Called under the automation row lock BEFORE accepting the webhook,
 * consuming a wait or removing a queued event. A busy queue cannot swallow
 * a one-shot admission. The open slots do not count as waiting places.
 * @param {import('pg').PoolClient} client
 * @param {import('./runs').CreateRunArgs} args
 */
async function requireQueueSpace(client, { automationId, capacity, parentRunId, rootRunId }) {
    // A continuation carries a decision already made (e.g. an approval).
    // Only *new* triggers can be refused, continuations still wait their turn.
    if (!capacity || (rootRunId && parentRunId)) return;
    const { rows } = await client.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'queued')::int AS waiting
           FROM automation_runs WHERE ${contenders}`,
        [automationId],
    );
    const { total, waiting } = rows[0];
    if (total >= MAX_QUEUED_RUNS + capacity && waiting >= MAX_QUEUED_RUNS) {
        throw new HttpError(429, 'automation_queue_full', 'This automation has no free queue places. Try again later.');
    }
}

/**
 * Serialize contenders across replicas. Read capacity in a SEPARATE statement
 * after the lock is held, so READ COMMITTED observes the previous winner.
 * An older unstarted run keeps its place even if another pod polls sooner.
 * A resumed run is a new contender. Paused rows take no capacity.
 * @param {{automationId: string, userId: string, runId: string, capacity: number, requireActive: boolean, queueAttempt?: number}} request
 * @returns {Promise<boolean|'cancelled'|'inactive'>}
 */
async function startWithinCapacity({ automationId, userId, runId, capacity, requireActive, queueAttempt = 0 }) {
    await initDB();
    const settings = await settingsSql(pool);
    return withTransaction(async client => {
        const { rows } = await client.query(
            `SELECT ${settings} -> 'runPolicy' AS policy
               FROM automations a WHERE a.id = $1 AND a.user_id = $2 AND a.deleted_at IS NULL
                AND (NOT $3::boolean OR (a.is_active AND NOT a.is_draft)) FOR UPDATE OF a`,
            [automationId, userId, requireActive],
        );
        if (!rows.length) return 'inactive';
        // Never let an earlier arrival bypass a newly lowered limit.
        const policy = rows[0].policy;
        const limit = policy?.concurrency === 'serial' ? 1 : policy?.maxConcurrentRuns;
        const bound = Number.isInteger(limit) && limit > 0 ? Math.min(limit, capacity) : capacity;
        const { rows: result } = await client.query(
            `WITH position AS (
                SELECT count(*) < $3::int AS available
                  FROM automation_runs other
                 WHERE ${contenders} AND (status = 'running' OR
                    (status = 'queued' AND (created_at, id) <
                        (SELECT created_at, id FROM automation_runs WHERE id = $2)))
             )
             UPDATE automation_runs r
                SET status = CASE WHEN p.available THEN 'running' ELSE r.status END,
                    started_at = CASE WHEN p.available THEN clock_timestamp() ELSE r.started_at END,
                    queue_input = CASE WHEN p.available THEN NULL ELSE r.queue_input END,
                    queue_marker = CASE WHEN p.available THEN NULL ELSE r.queue_marker END,
                    last_heartbeat_at = clock_timestamp()
               FROM position p
              WHERE r.id = $2 AND r.automation_id = $1 AND r.user_id = $4
                AND r.status = 'queued' AND r.cancel_requested IS NOT TRUE AND r.queue_attempt = $5
             RETURNING p.available`,
            [automationId, runId, bound, userId, queueAttempt],
        );
        return result[0]?.available ?? 'cancelled';
    });
}

module.exports = { requireQueueSpace, startWithinCapacity, MAX_QUEUED_RUNS };
