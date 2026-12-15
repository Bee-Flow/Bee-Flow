// @typecheck strict
/**
 * subscriptions.js — automationStore aggregate (§WS5, extracted verbatim).
 */

const crypto = require('crypto');
const { initDB, run, getOne, getAll, pool } = require('./core');
const { safeParse } = require('./rowMappers');
const { buildUpdate } = require('../lib/sqlBuilder');

// ── Event subscriptions ───────────────────────────────

/**
 * A subscription belongs to exactly one owner: an automation (`automationId`)
 * or a Cowork item that runs an agent (`coworkScheduleId`); the table's CHECK
 * refuses anything else.
 * @param {{ automationId?: string | null, coworkScheduleId?: string | null, userId: string, provider: string, eventType: string, mode?: string,
 * externalRef?: string | null, expiresAt?: Date | string | null, lastCursor?: string | null,
 * filter?: Record<string, unknown> | null, clientState?: string | null, triggerStepId?: string | null }} opts
 * @param {Pick<import('pg').PoolClient, 'query'>} [client]
 */
async function createSubscription({ automationId = null, coworkScheduleId = null, userId, provider, eventType, mode = 'webhook', externalRef = null, expiresAt = null, lastCursor = null, filter = null, clientState = null, triggerStepId = null }, client) {
    if (!client) await initDB();
    const id = crypto.randomUUID();
    const { rows } = await (client || pool).query(
        `INSERT INTO automation_event_subscriptions
            (id, automation_id, cowork_schedule_id, user_id, provider, event_type, mode, external_ref, expires_at, last_cursor, filter_json, client_state, trigger_step_id)
         VALUES ($1,$2,$13,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [id, automationId, userId, provider, eventType, mode, externalRef, expiresAt, lastCursor, filter ? JSON.stringify(filter) : null, clientState, triggerStepId, coworkScheduleId],
    );
    return rowToSubscription(rows[0]);
}

/** @param {(DbRow.AutomationEventSubscriptions & { source_org_id?: string | null }) | null} r */
function rowToSubscription(r) {
    if (!r) return null;
    return {
        id: r.id, automationId: r.automation_id, coworkScheduleId: r.cowork_schedule_id ?? null, userId: r.user_id,
        provider: r.provider, eventType: r.event_type, mode: r.mode,
        ...(r.source_org_id ? { organizationId: r.source_org_id } : {}),
        externalRef: r.external_ref, expiresAt: r.expires_at,
        lastCursor: r.last_cursor, lastPolledAt: r.last_polled_at,
        filter: typeof r.filter_json === 'string' ? safeParse(r.filter_json, null) : r.filter_json,
        // Failure tracking + MS Graph clientState (added by automation-timeout-and-subs-2026-05).
        consecutiveFailures: r.consecutive_failures ?? 0,
        errorNotifiedAt: r.error_notified_at ? new Date(r.error_notified_at).toISOString() : null,
        clientState: r.client_state ?? null,
        // Push/poll preference (added by automation-event-mode-2026-05).
        // 'hybrid' = push when connector available, polling as backstop;
        // 'webhook' = push only (used by msgraph + nextcloud connector);
        // 'polling' = legacy polling-only path.
        modePreference: r.mode_preference ?? 'hybrid',
        lastPushAt: r.last_push_at ? new Date(r.last_push_at).toISOString() : null,
        // Which trigger step this row belongs to (added by
        // automation-multi-trigger-2026-07). null = the automation's primary
        // `definition.trigger` — every pre-existing row is null.
        triggerStepId: r.trigger_step_id ?? null,
    };
}

/** @param {string} id */
async function getSubscription(id) {
    await initDB();
    const r = await getOne('SELECT * FROM automation_event_subscriptions WHERE id = $1', [id]);
    return rowToSubscription(r);
}

/**
 * Look up a subscription by provider + externalRef. Used by the MS Graph
 * notification handler to validate clientState against the row that owns
 * this subscriptionId — without it, anyone who learns the notificationUrl
 * can forge events on behalf of another tenant.
 * @param {string} provider
 * @param {string} externalRef
 */
async function getSubscriptionByExternalRef(provider, externalRef) {
    await initDB();
    if (!externalRef) return null;
    const r = await getOne(
        `${CURRENT_SOURCES} AND s.provider = $1 AND s.external_ref = $2 LIMIT 1`,
        [provider, externalRef],
    );
    return rowToSubscription(r);
}

/**
 * @param {string} provider
 * @param {string} eventType
 * @param {{userId?: string | null, orgId?: string | null}} [scope]
 */
async function getSubscriptionsForProvider(provider, eventType, { userId = null, orgId = null } = {}) {
    await initDB();
    const rows = await getAll(PROVIDER_SUBSCRIPTIONS_SQL, [provider, eventType, userId, orgId]);
    return rows.map(rowToSubscription);
}

/**
 * All subscriptions for one automation. Used by activate/deactivate to
 * dedupe and clean up, and by an automation's settings panel to show
 * which event sources are wired up.
 */
/**
 * Subscriptions for one user + provider + event. Used by the push-event
 * webhook handler to find every automation listening for this NC event
 * for this user, so it can dispatch and stamp last_push_at on each row.
 * @param {string} userId
 * @param {string} provider
 * @param {string} eventType
 */
async function getSubscriptionsForUserAndEvent(userId, provider, eventType) {
    await initDB();
    const rows = await getAll(
        'SELECT * FROM automation_event_subscriptions WHERE user_id = $1 AND provider = $2 AND event_type = $3',
        [userId, provider, eventType],
    );
    return rows.map(rowToSubscription);
}

/**
 * @param {string} automationId
 * @param {Pick<import('pg').PoolClient, 'query'>} [client]
 */
async function getSubscriptionsForAutomation(automationId, client) {
    if (!client) await initDB();
    // An update can also come through a direct integration sync (no prior
    // definition write). Lock its parent first, even when the set is empty.
    if (client) await client.query('SELECT id FROM automations WHERE id = $1 FOR UPDATE', [automationId]);
    const { rows } = await (client || pool).query(
        `SELECT s.*, a.organization_id AS source_org_id FROM automation_event_subscriptions s
         LEFT JOIN automations a ON a.id = s.automation_id WHERE s.automation_id = $1
         ${client ? 'FOR UPDATE OF s' : ''}`,
        [automationId],
    );
    return rows.map(rowToSubscription);
}

/** @param {string} scheduleId */
async function getSubscriptionsForCoworkSchedule(scheduleId) {
    await initDB();
    const rows = await getAll(
        'SELECT * FROM automation_event_subscriptions WHERE cowork_schedule_id = $1',
        [scheduleId],
    );
    return rows.map(rowToSubscription);
}

/** @param {string} scheduleId */
async function deleteSubscriptionsForCoworkSchedule(scheduleId) {
    await initDB();
    await run('DELETE FROM automation_event_subscriptions WHERE cowork_schedule_id = $1', [scheduleId]);
}

/**
 * Delete every subscription for an automation. Called from /deactivate
 * (and /delete) so the poller stops firing for paused / removed
 * automations the moment the user toggles them off.
 * @param {string} automationId
 * @param {string[]} [keep] unchanged subscriptions that still own work
 * @param {Pick<import('pg').PoolClient, 'query'>} [client] return the detached rows for post-commit cleanup
 */
async function deleteSubscriptionsForAutomation(automationId, keep = [], client) {
    if (!client) await initDB();
    const { rows } = await (client || pool).query(
        `DELETE FROM automation_event_subscriptions WHERE automation_id = $1 AND id <> ALL($2::text[]) RETURNING *`, [automationId, keep]);
    return rows.map(rowToSubscription).filter(s => s !== null);
}

/**
 * The subscriptions a polling pass looks at, oldest-considered first.
 * $1 = poll interval (ms), $2 = webhook silence before crash-recovery polling
 * (ms), $3 = consecutive failures from which a subscription counts as failing,
 * $4 = poll interval of a failing subscription (ms).
 *
 * Two cases:
 *  1. mode='polling'  → poll on every tick where last_polled_at is old enough
 *  2. mode='webhook'  → poll as crash-recovery when last_push_at is stale
 *                       (push pipeline may be down — connector crashed,
 *                        AppAPI events_listener silently dropped, etc.).
 *     Nextcloud Mail and Outlook automations also reconcile at that
 *     interval after a successful push. A newer push may hide a gap.
 *     Per-source receipts suppress overlapping deliveries.
 * A subscription that keeps failing (an expired sign-in until its owner
 * reconnects) is due at the longer interval $4: every tick it would only ask
 * the provider again with credentials that were just refused and log the same
 * refusal. Its first success resets the counter and with it the interval.
 * Oldest-considered first: declaration-driven sources apply their own
 * per-event minimum interval and get skipped mid-tick, so without a
 * deterministic order an unlucky row could sit behind the same rows
 * every tick and never be reached.
 */
// Cowork schedules have their own permission gate. An automation must still
// be live, in the same account and outside the bin before any provider read.
const CURRENT_SOURCES = `SELECT s.*, a.organization_id AS source_org_id
         FROM automation_event_subscriptions s
         LEFT JOIN automations a ON a.id = s.automation_id
         WHERE (s.cowork_schedule_id IS NOT NULL OR
             (a.user_id = s.user_id AND a.is_active AND NOT a.is_draft AND a.deleted_at IS NULL))`;

// Resolve the actual owner's current organisation in the same snapshot
// as the subscription. A moved account must not receive an old tenant's
// event, and an unrelated tenant's watchers never leave the database.
const PROVIDER_SUBSCRIPTIONS_SQL = `${CURRENT_SOURCES}
          AND s.provider = $1 AND s.event_type = $2
          AND ($3::text IS NULL OR s.user_id = $3)
          AND ($4::text IS NULL OR (
              (a.organization_id IS NULL OR a.organization_id = $4)
              AND EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND u."organizationId" = $4)
          ))`;

const POLLING_SUBSCRIPTIONS_SQL = `${CURRENT_SOURCES}
          AND (s.mode = 'polling' OR (
              s.mode = 'webhook'
              AND (s.last_push_at IS NULL OR s.last_push_at < NOW() - ($2::bigint * INTERVAL '1 millisecond')
                   OR ((s.provider = 'nextcloud' OR (s.provider = 'msgraph' AND s.automation_id IS NOT NULL))
                       AND s.event_type = 'mail.new'
                       AND (s.last_polled_at IS NULL OR s.last_polled_at < NOW() - ($2::bigint * INTERVAL '1 millisecond'))))
          ))
          AND (s.last_polled_at IS NULL OR s.last_polled_at < NOW() - (
              GREATEST($1::bigint, CASE WHEN s.consecutive_failures >= $3::int THEN $4::bigint ELSE 0 END) * INTERVAL '1 millisecond'))
          AND NOT ((s.provider || ':' || s.event_type) = ANY($6::text[]))
          AND NOT EXISTS (SELECT 1 FROM automation_event_deliveries d WHERE d.subscription_id = s.id)
         ORDER BY s.last_polled_at ASC NULLS FIRST, s.id
         LIMIT $5::int`;

/**
 * @param {{ olderThanMs?: number, webhookStaleMs?: number, failureThreshold?: number, failingPollIntervalMs?: number, limit?: number, pushOnly?: string[] }} [opts]
 */
async function getPollingSubscriptions({ olderThanMs = 60_000, webhookStaleMs = 15 * 60_000, failureThreshold = 5, failingPollIntervalMs = 15 * 60_000, limit = 250, pushOnly = [] } = {}) {
    await initDB();
    const rows = await getAll(POLLING_SUBSCRIPTIONS_SQL, [olderThanMs, webhookStaleMs, failureThreshold, failingPollIntervalMs, limit, pushOnly]);
    return rows.map(rowToSubscription);
}

async function getExpiringSubscriptions({ withinMs = 5 * 60_000 } = {}) {
    await initDB();
    const rows = await getAll(
        `${CURRENT_SOURCES}
           AND s.mode = 'webhook'
           AND s.expires_at IS NOT NULL
           AND s.expires_at < NOW() + ($1 * INTERVAL '1 millisecond')`,
        [withinMs],
    );
    return rows.map(rowToSubscription);
}

const SUBSCRIPTION_COLUMNS = {
    externalRef: 'external_ref',
    expiresAt: 'expires_at',
    lastCursor: 'last_cursor',
    lastPolledAt: 'last_polled_at',
    consecutiveFailures: 'consecutive_failures',
    errorNotifiedAt: 'error_notified_at',
    clientState: 'client_state',
    modePreference: 'mode_preference',
    lastPushAt: 'last_push_at',
};

/**
 * @param {string} id
 * @param {Record<string, unknown>} updates
 */
async function updateSubscription(id, updates) {
    await initDB();
    const built = buildUpdate({
        table: 'automation_event_subscriptions',
        updates,
        columnMap: SUBSCRIPTION_COLUMNS,
        where: [{ col: 'id', value: id }],
        quoteCols: true,
    });
    if (!built) return false;
    const { rowCount } = await run(built.sql, built.params);
    return rowCount > 0;
}

/**
 * Atomically increment `consecutive_failures` and return the new value.
 * Used by the polling/renewal paths to drive the failure-escalation
 * notification: callers compare the returned count to the threshold
 * (5 for polling, 2 for renewal) and notify once when it crosses.
 * @param {string} id
 */
async function incrementSubscriptionFailures(id) {
    await initDB();
    const { rows } = await pool.query(
        `UPDATE automation_event_subscriptions
            SET consecutive_failures = consecutive_failures + 1
          WHERE id = $1
          RETURNING consecutive_failures, error_notified_at`,
        [id],
    );
    if (!rows[0]) return { consecutiveFailures: 0, errorNotifiedAt: null };
    return {
        consecutiveFailures: rows[0].consecutive_failures,
        errorNotifiedAt: rows[0].error_notified_at ? new Date(rows[0].error_notified_at).toISOString() : null,
    };
}

/** @param {string} id */
async function resetSubscriptionFailures(id) {
    await initDB();
    await run(
        `UPDATE automation_event_subscriptions
            SET consecutive_failures = 0,
                error_notified_at = NULL
          WHERE id = $1
            AND (consecutive_failures > 0 OR error_notified_at IS NOT NULL)`,
        [id],
    );
}

/** @param {string} id */
async function deleteSubscription(id) {
    await initDB();
    const { rowCount } = await run('DELETE FROM automation_event_subscriptions WHERE id = $1', [id]);
    return rowCount > 0;
}

module.exports = { createSubscription, getSubscription, getSubscriptionByExternalRef, getSubscriptionsForProvider, getSubscriptionsForUserAndEvent, getSubscriptionsForAutomation, deleteSubscriptionsForAutomation, getSubscriptionsForCoworkSchedule, deleteSubscriptionsForCoworkSchedule, getPollingSubscriptions, POLLING_SUBSCRIPTIONS_SQL, PROVIDER_SUBSCRIPTIONS_SQL, getExpiringSubscriptions, updateSubscription, incrementSubscriptionFailures, resetSubscriptionFailures, deleteSubscription };
