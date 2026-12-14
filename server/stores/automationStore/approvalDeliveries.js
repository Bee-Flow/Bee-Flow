// @typecheck strict
/**
 * approvalDeliveries.js — the ledger of approval cards sent OUT of the app.
 *
 * A bell notification is delivered into a table we own; a Nextcloud Talk card
 * is delivered into someone else's server, and all that ever comes back is an
 * event about an id on that server. This table is the only thing that turns
 * "👍 on message 1567 in room a1b2c3d4" back into "the Finance sign-off stage
 * of approval apr_…" — see migrations/approvals-deliveries-2026-08.js.
 *
 * Two rules the callers depend on:
 *
 *   • recordApprovalDelivery NEVER throws on a duplicate. The unique index
 *     over (organizationId, roomToken, messageId) means a re-posted card resolves to the row
 *     that already exists, and the caller gets that row back rather than an
 *     error — a re-delivery must never be able to fail an approval.
 *   • getApprovalDeliveryForTalkMessage is the ROUTING lookup and is scoped by
 *     the signed organisation and the room and message in the webhook. It deliberately does not
 *     fall back to "most recent card in the room": a reaction on an unrelated
 *     message must resolve to nothing, not to the nearest approval.
 */

const crypto = require('crypto');
const { getOne, getAll } = require('./core');
const { fromJsonb } = require('./rowMappers');

/** Channels this ledger knows. Mirrors notificationDefaults.VALID_CHANNELS. */
const DELIVERY_CHANNELS = Object.freeze(['nc_talk', 'nc_notification']);

/**
 * @typedef DeliveryRow
 * @property {string} id
 * @property {string} approval_id
 * @property {string | null} [stage]
 * @property {string} channel
 * @property {string | null} [organization_id]
 * @property {unknown} external_ref
 * @property {string | null} [user_id]
 * @property {string | null} [nc_uid]
 * @property {string | null} [status]
 * @property {string | null} [error]
 * @property {string | Date} created_at
 */

/** @param {DeliveryRow | null} r */
function rowToDelivery(r) {
    if (!r) return null;
    return {
        id: r.id,
        approvalId: r.approval_id,
        stage: r.stage ?? null,
        channel: r.channel,
        organizationId: r.organization_id ?? null,
        externalRef: fromJsonb(r.external_ref) || {},
        userId: r.user_id ?? null,
        ncUid: r.nc_uid ?? null,
        status: r.status || 'sent',
        error: r.error ?? null,
        createdAt: r.created_at,
    };
}

function newDeliveryId() {
    return 'dlv_' + crypto.randomBytes(12).toString('hex');
}

/**
 * Record one delivery attempt. `externalRef` is the channel's own identifier
 * for what it produced — {roomToken, messageId, referenceId, via} for Talk,
 * {ncUid, apiVersion} for the notification bell.
 *
 * A failed attempt is recorded too (`status: 'failed'`, `error`): notification
 * dispatch is fire-and-forget with no queue and no retry, so this row is the
 * only trace that a card was meant to exist.
 *
 * @param {{ approvalId: string, stage?: string|null, channel: string, organizationId?: string|null,
 *           externalRef?: { roomToken?: string, messageId?: string|number, referenceId?: string, via?: string, ncUid?: string, apiVersion?: string|number },
 *           userId?: string|null, ncUid?: string|null, status?: string, error?: string|null }} delivery
 */
async function recordApprovalDelivery({
    approvalId, stage = null, channel, organizationId = null,
    externalRef = {}, userId = null, ncUid = null,
    status = 'sent', error = null,
}) {
    if (!approvalId || !channel) return null;
    const r = await getOne(
        `INSERT INTO automation_approval_deliveries
            (id, approval_id, stage, channel, organization_id, external_ref, user_id, nc_uid, status, error)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT DO NOTHING
         RETURNING *`,
        [newDeliveryId(), approvalId, stage, channel, organizationId,
         JSON.stringify(externalRef || {}), userId, ncUid, status, error],
    );
    if (r) return rowToDelivery(r);
    // Lost the unique index race (the same Talk message recorded twice). The
    // row that won says the same thing — hand it back rather than erroring.
    const roomToken = externalRef?.roomToken;
    const messageId = externalRef?.messageId;
    if (channel === 'nc_talk' && roomToken && messageId != null) {
        return getApprovalDeliveryForTalkMessage(roomToken, messageId, organizationId);
    }
    return null;
}

/**
 * THE inbound routing lookup: which approval does this Talk message belong to?
 * The signing organisation is part of the key. A missing organisation
 * only matches an unbound receipt, never another tenant's message.
 * @param {string} roomToken
 * @param {string | number} messageId
 * @param {string | null} organizationId
 */
async function getApprovalDeliveryForTalkMessage(roomToken, messageId, organizationId) {
    if (!roomToken || messageId == null || messageId === '') return null;
    const r = await getOne(
        `SELECT * FROM automation_approval_deliveries
          WHERE channel = 'nc_talk'
            AND external_ref->>'roomToken' = $1
            AND external_ref->>'messageId' = $2
            AND COALESCE(organization_id, '') = COALESCE($3::text, '')
          LIMIT 1`,
        [String(roomToken), String(messageId), organizationId],
    );
    return rowToDelivery(r);
}

/**
 * Reserve only as many cards as can start now. Each worker takes a short
 * database lock, released before any remote I/O. Oldest attempt first, using
 * the creation time for new arrivals, so a busy tenant cannot indefinitely
 * starve an older card. A failed poll becomes eligible again next minute,
 * including after a worker crash. Replicas share the same rotation.
 *
 * @param {number} [limit]
 */
async function claimPendingTalkDeliveries(limit = 4) {
    const rows = await getAll(
        `WITH due AS (
            SELECT d.id FROM automation_approval_deliveries d
              JOIN automation_approvals a ON a.id = d.approval_id
             WHERE d.channel = 'nc_talk'
               AND d.status = 'sent'
               AND d.organization_id IS NOT NULL
               AND (a.organization_id IS NULL OR a.organization_id = d.organization_id)
               AND d.user_id = a.owner_id
               AND d.external_ref->>'messageId' IS NOT NULL
               AND d.external_ref->>'roomToken' IS NOT NULL
               AND a.status = 'pending' AND a.is_test IS NOT TRUE
               AND d.stage IS NOT DISTINCT FROM a.stage
               AND (a.expires_at IS NULL OR a.expires_at > NOW())
               AND (d.last_polled_at IS NULL OR d.last_polled_at < NOW() - INTERVAL '50 seconds')
             ORDER BY COALESCE(d.last_polled_at, d.created_at), d.id
             LIMIT $1 FOR UPDATE OF d SKIP LOCKED
        )
        UPDATE automation_approval_deliveries AS delivery
           SET last_polled_at = NOW()
          FROM due
         WHERE delivery.id = due.id
        RETURNING delivery.*`,
        [Math.max(1, Math.min(Math.floor(Number(limit)) || 4, 200))],
    );
    return rows.map(rowToDelivery);
}

/**
 * Persistent reactions are visible on every poll. Thread one explanation
 * under the card even when polling races a webhook on another replica.
 * @param {string} deliveryId
 */
async function claimTalkNudge(deliveryId) {
    const row = await getOne(
        `UPDATE automation_approval_deliveries d
            SET nudged_at = NOW()
           FROM automation_approvals a
          WHERE d.id = $1 AND d.channel = 'nc_talk' AND d.nudged_at IS NULL
            AND a.id = d.approval_id AND a.status = 'pending' AND a.is_test IS NOT TRUE
            AND d.stage IS NOT DISTINCT FROM a.stage
          RETURNING d.id`, [deliveryId],
    );
    return !!row;
}

/**
 * Everything sent for one approval, oldest first — the audit/support view.
 * @param {string} approvalId
 */
async function getApprovalDeliveries(approvalId) {
    if (!approvalId) return [];
    const rows = await getAll(
        `SELECT * FROM automation_approval_deliveries
          WHERE approval_id = $1
          ORDER BY created_at ASC, id ASC`,
        [approvalId],
    );
    return rows.map(rowToDelivery);
}

module.exports = {
    DELIVERY_CHANNELS,
    recordApprovalDelivery,
    getApprovalDeliveryForTalkMessage,
    claimPendingTalkDeliveries,
    claimTalkNudge,
    getApprovalDeliveries,
    // For tests.
    rowToDelivery,
};
