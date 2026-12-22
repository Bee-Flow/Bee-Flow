/**
 * A claim identifies a single acquisition, even if a process regains the
 * same automation after a timeout. Only its holder may retire it. Publishing
 * or pausing during a run must also leave the newly configured slot intact.
 */
interface Queryable {
    query(sql: string, values: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface SlotAdvance {
    /** Absent on the primary schedule. */
    id?: string;
    scheduledFor: string;
    cron: string;
    tz: string;
    nextRunAt: string | null;
    disable?: boolean;
    skipped?: boolean;
}

export interface Completion {
    lastStatus: string;
    lastRunAt?: string;
    slot?: SlotAdvance | null;
}

const finish = `last_status = $3,
                last_run_at = COALESCE($4::timestamptz, a.last_run_at),
                attempts = CASE WHEN $3 = 'success' THEN 0 ELSE a.attempts END,
                running_instance_id = NULL, running_started_at = NULL, updated_at = NOW()`;
const held = `a.id = $1 AND a.running_instance_id = $2 AND a.last_status = 'running'`;

// This one writable CTE commits the automation and its additional slot
// together. If the automation claim is stale, neither table is touched.
async function finishSecondaryClaim(db: Queryable, values: unknown[]): Promise<boolean> {
    const { rows } = await db.query(
        `WITH completed AS (
            UPDATE automations a SET ${finish} WHERE ${held}
            RETURNING a.id, a.is_active, a.deleted_at
         )
         UPDATE automation_schedules s
            SET next_run_at = $8,
                last_run_at = COALESCE($4::timestamptz, s.last_run_at),
                last_status = $10, claimed_at = NULL,
                running_instance_id = NULL, updated_at = NOW()
           FROM completed c
          WHERE s.automation_id = c.id AND s.id = $9
            AND c.is_active AND c.deleted_at IS NULL
            AND date_trunc('milliseconds', s.next_run_at) = $5::timestamptz
            AND s.cron = $6 AND s.tz IS NOT DISTINCT FROM $7
          RETURNING s.id`,
        values,
    );
    return rows.length > 0;
}

/**
 * Status, heartbeat removal, attempt reset and the next slot commit as ONE
 * operation. Releasing first allows a second worker to pick up the old slot.
 * Writing the status first lets the old worker erase its successor's marker.
 * Match the observed timestamp at JS Date precision, including a re-arm of
 * the same cron. A secondary claim lives on the automation too. Its marker
 * on automation_schedules is only diagnostic and can expire during long runs.
 */
export async function finishClaim(db: Queryable, id: string, claim: string, result: Completion): Promise<boolean> {
    const { lastStatus, lastRunAt, slot } = result;
    if (!claim || !lastStatus || lastStatus === 'running') throw new Error('Invalid automation claim completion');
    const values = [id, claim, lastStatus, lastRunAt ?? null];
    if (!slot) {
        const { rows } = await db.query(
            `UPDATE automations a SET ${finish} WHERE ${held} RETURNING a.id`,
            values,
        );
        return rows.length > 0;
    }

    const slotValues = [...values, slot.scheduledFor, slot.cron, slot.tz, slot.nextRunAt];
    if (slot.id) {
        return finishSecondaryClaim(db, [...slotValues, slot.id, slot.skipped ? 'skipped' : lastStatus]);
    }

    const { rows } = await db.query(
        `WITH owned AS (
            SELECT a.id, (a.is_active AND a.deleted_at IS NULL AND a.trigger_type = 'schedule'
                AND date_trunc('milliseconds', a.next_run_at) = $5::timestamptz
                AND a.schedule_cron IS NOT DISTINCT FROM $6
                AND a.schedule_tz IS NOT DISTINCT FROM $7) AS move
              FROM automations a WHERE ${held} FOR UPDATE
         )
         UPDATE automations a
            SET ${finish},
                next_run_at = CASE WHEN owned.move THEN $8::timestamptz ELSE a.next_run_at END,
                is_active = CASE WHEN owned.move AND $9::boolean THEN FALSE ELSE a.is_active END
           FROM owned WHERE a.id = owned.id
         RETURNING owned.move`,
        [...slotValues, !!slot.disable],
    );
    return rows[0]?.move === true;
}

export type TriggerGuard = { runId: string; userId: string; queueAttempt?: number };

/**
 * A queued event can wait minutes. Check the workflow, current owner and
 * cancellation again when acquiring its slot. A deliberate parallel start
 * may run alongside a busy slot, never alongside an invalidated one.
 * A published update leaves already admitted runs on their recorded version.
 */
export async function claimTrigger(db: Queryable, id: string, token: string, guard: TriggerGuard): Promise<boolean | 'inactive' | 'cancelled'> {
    const { rows } = await db.query(
        `WITH active AS (
            SELECT id, user_id FROM automations
             WHERE id = $1 AND user_id = $3 AND is_active AND NOT is_draft AND deleted_at IS NULL
             FOR UPDATE
         ), queued AS (
            SELECT r.id, r.queue_marker FROM automation_runs r JOIN active a ON a.id = r.automation_id AND a.user_id = r.user_id
             WHERE r.id = $4 AND r.queue_attempt = $5 AND r.status = 'queued' AND r.cancel_requested IS NOT TRUE FOR UPDATE OF r
         ), claimed AS (
            UPDATE automations SET last_status = 'running', running_instance_id = $2, running_started_at = NOW()
             WHERE id = $1 AND EXISTS (SELECT 1 FROM queued)
               AND (last_status IS DISTINCT FROM 'running'
                    OR ($5 > 0 AND running_instance_id = $2 AND (SELECT queue_marker FROM queued) = $2))
             RETURNING id
         )
         SELECT EXISTS (SELECT 1 FROM active) AS active, EXISTS (SELECT 1 FROM queued) AS queued,
                EXISTS (SELECT 1 FROM claimed) AS acquired`,
        [id, token, guard.userId, guard.runId, guard.queueAttempt ?? 0]);
    if (!rows[0]?.active) return 'inactive';
    if (!rows[0].queued) return 'cancelled';
    return rows[0].acquired === true;
}
