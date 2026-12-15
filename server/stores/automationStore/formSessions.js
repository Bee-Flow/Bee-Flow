// @typecheck strict
const crypto = require('node:crypto');
const { initDB, run, getOne, getAll, withTransaction } = require('./core');
const { deleteExpiredFormReceipts } = require('./formReceipts.mts');
const { acceptFormWork } = require('./queuedForm.mts');

/**
 * @typedef SessionRow
 * @property {string} id
 * @property {string} form_page_id
 * @property {string} automation_id
 * @property {string | null} [run_id]
 * @property {string | null} [root_step_id]
 * @property {Record<string, unknown> | null} [trigger_headers]
 * @property {unknown} [pending_work]
 * @property {number | null} [pending_attempts]
 * @property {string | Date} created_at
 * @property {string | null} [visitor_id]
 * @property {string | Date} updated_at
 * @property {string | Date} expires_at
 * @property {boolean} [is_test]
 */

// ── Visitor sessions (multi-page forms) ───────────────
//
// One row per visitor journey through a form. The id is the polling credential
// the browser holds; `run_id` follows the run chain, because resuming a paused
// run produces a CHILD run. There is deliberately no status column — the poll
// endpoint derives the visitor's state from the run row, so there is no second
// copy of the truth.

// How long a visitor's journey may stay open: periodically refreshed, never shortened (the run's
// awaiting_step_expires_at is the authority for the PAUSE; automation/formJourney.mts holds the
// session open up to that deadline + 1 h).
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/** @param {SessionRow | null} r */
function rowToSession(r) {
    if (!r) return null;
    return {
        id: r.id,
        formPageId: r.form_page_id,
        automationId: r.automation_id,
        runId: r.run_id ?? null,
        visitorId: r.visitor_id ?? null,
        rootStepId: r.root_step_id ?? null,
        triggerHeaders: r.trigger_headers ?? null,
        pendingWork: r.pending_work ?? null,
        pendingAttempts: r.pending_attempts ?? 0,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        expiresAt: r.expires_at,
        isTest: r.is_test === true,   // a test link's or the builder's journey (the builder may answer its pages)
    };
}

/**
 * @param {string} formPageId
 * @param {string} automationId
 * @param {{ rootStepId?: string | null, triggerHeaders?: Record<string, unknown> | null, visitorId?: string | null, isTest?: boolean }} [opts]
 */
async function createFormSession(formPageId, automationId, { rootStepId = null, triggerHeaders = null, visitorId = null, isTest = false } = {}) {
    await initDB();
    const id = crypto.randomBytes(24).toString('hex');
    await run(
        `INSERT INTO automation_form_sessions (id, form_page_id, automation_id, root_step_id, trigger_headers, expires_at, is_test, visitor_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, NOW() + ($6::bigint * INTERVAL '1 millisecond'), $7, $8)`,
        [id, formPageId, automationId, rootStepId, triggerHeaders ? JSON.stringify(triggerHeaders) : null, SESSION_TTL_MS, isTest === true, visitorId],
    );
    return { id, formPageId, automationId, rootStepId, triggerHeaders, visitorId, isTest: isTest === true, runId: /** @type {string | null} */ (null) };
}

/**
 * @param {string} id
 * @param {string} formPageId
 */
async function getFormSession(id, formPageId) {
    await initDB();
    // Scoped to the page for the same reason uploads are: a session minted on
    // form A must be meaningless against form B's token.
    // Polls need to know that a page has been accepted, never the answers,
    // upload data, receipt or queue worker's claim.
    return rowToSession(await getOne(
        `SELECT id, form_page_id, automation_id, run_id, root_step_id, trigger_headers, created_at, updated_at,
                expires_at, is_test, COALESCE(visitor_id, pending_work->>'submitterId') AS visitor_id,
                pending_attempts, CASE WHEN pending_work IS NOT NULL THEN
                    jsonb_build_object('kind', pending_work->>'kind', 'parentRunId', pending_work->>'parentRunId')
                END AS pending_work
           FROM automation_form_sessions WHERE id = $1 AND form_page_id = $2`, [id, formPageId],
    ));
}

/**
 * Point the session at the run that is now carrying it (the newest child).
 * @param {string} id
 * @param {string} runId
 */
async function attachFormSessionRun(id, runId) {
    await initDB();
    await run(
        `UPDATE automation_form_sessions SET run_id = $2, updated_at = NOW(),
                expires_at = GREATEST(expires_at, NOW() + ($3::bigint * INTERVAL '1 millisecond'))
          WHERE id = $1 AND expires_at > clock_timestamp()`,
        [id, runId, SESSION_TTL_MS],
    );
}

/**
 * Keep a session the visitor is actively polling from ageing out under them.
 * @param {string} id
 */
async function touchFormSession(id) {
    await initDB();
    await run(
        `UPDATE automation_form_sessions SET updated_at = NOW(),
                expires_at = GREATEST(expires_at, NOW() + ($2::bigint * INTERVAL '1 millisecond'))
          WHERE id = $1 AND expires_at > clock_timestamp()
            AND expires_at < NOW() + ($2::bigint * INTERVAL '1 millisecond') - INTERVAL '5 minutes'`,
        [id, SESSION_TTL_MS],
    );
}

// ── Accepted form work that has not started yet (automation/formQueue.js) ──
//
// The work is written onto the session BEFORE the visitor gets their 202, so a
// deploy or a crash cannot drop it. `pending_lease_until` says how long the pod
// that queued it owns it; a lapsed lease is claimable by the sweep on any pod.

/**
 * Persist the work and lease it only while this exact page is current.
 * @param {string} id
 * @param {Parameters<typeof acceptFormWork>[2]} work
 * @param {number} leaseMs
 * @param {import('./queuedForm.mts').Delivery} [delivery]
 * @returns {Promise<boolean>}
 */
async function setFormSessionPending(id, work, leaseMs, delivery) {
    await initDB();
    return withTransaction(db => acceptFormWork(db, id, work, leaseMs, delivery));
}

/**
 * @param {string} id
 * @param {string} claimId
 */
async function clearFormSessionPending(id, claimId) {
    await initDB();
    await run(
        `UPDATE automation_form_sessions
            SET pending_work = NULL, pending_lease_until = NULL, pending_attempts = 0
          WHERE id = $1 AND pending_work->>'claimId' = $2`,
        [id, claimId],
    );
}

/**
 * A renewal and a release both change only leases still held by this worker.
 * @param {import('./queuedForm.mts').FormLease[]} claims
 * @param {number} leaseMs
 */
async function renewFormSessionLeases(claims, leaseMs) {
    if (!claims.length) return;
    await initDB();
    await run(
        `UPDATE automation_form_sessions s
            SET pending_lease_until = NOW() + ($2::bigint * INTERVAL '1 millisecond')
           FROM jsonb_to_recordset($1::jsonb) AS c("sessionId" text, "claimId" text)
          WHERE s.id = c."sessionId" AND s.pending_work->>'claimId' = c."claimId"`,
        [JSON.stringify(claims), Math.max(0, leaseMs)],
    );
}

/**
 * @param {import('./queuedForm.mts').FormLease[]} claims
 * @param {number} [delayMs]
 */
async function releaseFormSessionLeases(claims, delayMs = 0) {
    return renewFormSessionLeases(claims, delayMs);
}

/**
 * Claim work whose lease lapsed (its pod died, or handed it back). Atomic and
 * SKIP LOCKED, so two pods sweeping at once never claim the same row.
 * @param {number} limit
 * @param {number} leaseMs
 */
async function claimStaleFormSessionWork(limit, leaseMs) {
    await initDB();
    const rows = await getAll(
        `UPDATE automation_form_sessions
            SET pending_lease_until = NOW() + ($2::bigint * INTERVAL '1 millisecond'),
                pending_attempts = pending_attempts + 1,
                pending_work = jsonb_set(pending_work, '{claimId}', to_jsonb($3::text))
          WHERE id IN (
                SELECT id FROM automation_form_sessions
                 WHERE pending_work IS NOT NULL
                   AND (pending_lease_until IS NULL OR pending_lease_until < NOW())
                   AND expires_at > NOW()
                 ORDER BY created_at, id
                 LIMIT $1
                 FOR UPDATE SKIP LOCKED)
          RETURNING *`,
        [limit, leaseMs, crypto.randomUUID()],
    );
    return rows.map(rowToSession);
}

/** @param {number} [limit] */
async function deleteExpiredFormSessions(limit = 500) {
    await initDB();
    await deleteExpiredFormReceipts(limit);
    const { rowCount } = await run(
        `DELETE FROM automation_form_sessions
          WHERE id IN (SELECT id FROM automation_form_sessions WHERE expires_at < NOW() ORDER BY expires_at LIMIT $1)`,
        [limit],
    );
    return rowCount || 0;
}

module.exports = {
    SESSION_TTL_MS,
    createFormSession,
    getFormSession,
    attachFormSessionRun,
    touchFormSession,
    setFormSessionPending,
    clearFormSessionPending,
    renewFormSessionLeases,
    releaseFormSessionLeases,
    claimStaleFormSessionWork,
    deleteExpiredFormSessions,
};
