// @typecheck strict
'use strict';

const { randomUUID, createHash } = require('node:crypto');
const { recordJobAge } = require('../../telemetry/capacity.mts');
const { settingsSql } = require('./runPolicySql');
const { initDB, getAll, getOne, run, pool } = require('./core');
const { encryptValue, decryptValue } = require('../configEncryption');

/**
 * The route is part of the encrypted envelope. A copied record cannot be
 * opened as a different subscription, account, organisation or trigger.
 * @typedef {{id: string, userId: string, automationId: string, organizationId?: string | null,
 *  provider: string, eventType: string, triggerStepId?: string | null}} Route
 * @typedef {Route & {lastCursor?: string | null, filter?: unknown}} Source
 * @typedef {{id: string, claimId: string, subscriptionId: string, organizationId: string | null}} EventLease
 * @typedef {EventLease|import('./incidents').IncidentLease} DeliveryLease
 * @typedef {Record<string, unknown>} Payload
 * @param {Route} route
 */
function address(route) {
    return JSON.stringify([route.id, route.automationId, route.userId, route.organizationId ?? null,
        route.provider, route.eventType, route.triggerStepId ?? null]);
}

/** @param {Payload} payload */
function graphResourceId(payload) {
    const resource = payload.resourceData;
    return resource && typeof resource === 'object' && 'id' in resource ? resource.id : null;
}

/** Only first arrivals have a stable, one-shot provider identity.
 * File edits, calendar changes and label events must remain repeatable.
 * Neither subjects, addresses nor raw provider ids go into the receipt.
 * @param {Source} source
 * @param {Payload} payload
 */
function arrivalReceipt(source, payload) {
    const graphId = graphResourceId(payload);
    if (source.eventType === 'file.new') {
        // The bounded Drive cursors are a hot cache. A bulk import can
        // evict a file there while a subsequent edit still looks new.
        const fileId = source.provider === 'msgraph' ? graphId
            : source.provider === 'google-drive' ? payload.fileId : null;
        if (typeof fileId !== 'string' || !fileId) return null;
        const identity = JSON.stringify([source.id, source.provider, 'file.new', fileId]);
        return createHash('sha256').update(identity).digest('hex');
    }
    if (source.eventType !== 'mail.new') return null;
    const id = source.provider === 'msgraph' ? graphId : payload.messageId;
    if (typeof id !== 'number' && typeof id !== 'string') return null;
    if (!String(id) || !['gmail', 'nextcloud', 'msgraph'].includes(source.provider)) return null;
    const box = source.provider === 'nextcloud' ? payload.mailboxId : payload.mailbox;
    const identity = JSON.stringify([source.id, source.provider, String(box ?? ''), String(id)]);
    return createHash('sha256').update(identity).digest('hex');
}

/** @param {Source} source @param {Payload[]} events */
function sealBatch(source, events) {
    const binding = address(source);
    const seen = new Set();
    const sealed = [], keys = [];
    for (const payload of events) {
        const key = arrivalReceipt(source, payload);
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        keys.push(key);
        sealed.push(encryptValue(JSON.stringify({ binding, payload }), source.organizationId ?? null));
    }
    return { sealed, keys };
}

/**
 * Store ONLY matched events and advance their source together. A competing
 * poll, a new filter or a transfer invalidates the entire observation.
 * Out-of-order pushes never move the poll cursor. For arrivals, one receipt
 * is shared by both producers and committed with the matching payload.
 * One poll batch at a time per subscription also bounds queue growth.
 * No provider connection is held during this single database statement.
 *
 * @param {Source} source
 * @param {string | null} nextCursor
 * @param {Payload[]} events
 * @param {'poll' | 'push'} [origin]
 */
async function commitEventBatch(source, nextCursor, events, origin = 'poll') {
    await initDB();
    const { sealed, keys } = sealBatch(source, events);
    const pushed = origin === 'push';
    const saved = await getOne(`
        WITH moved AS (
            UPDATE automation_event_subscriptions s
            SET last_cursor = CASE WHEN $10 THEN s.last_cursor ELSE $4 END,
                last_polled_at = CASE WHEN $10 THEN s.last_polled_at ELSE NOW() END,
                last_push_at = CASE WHEN $10 THEN NOW() ELSE s.last_push_at END,
                consecutive_failures = CASE WHEN $10 THEN s.consecutive_failures ELSE 0 END,
                error_notified_at = CASE WHEN $10 THEN s.error_notified_at ELSE NULL END
            FROM automations a
            WHERE s.id = $1 AND s.user_id = $2 AND s.automation_id = $3
              AND a.id = s.automation_id AND a.user_id = s.user_id
              AND a.is_active AND NOT a.is_draft AND a.deleted_at IS NULL
              AND a.organization_id IS NOT DISTINCT FROM $11::text
              AND s.provider = $5 AND s.event_type = $6
              AND s.trigger_step_id IS NOT DISTINCT FROM $7::text
              AND s.filter_json IS NOT DISTINCT FROM $8::jsonb
              AND ($10 OR s.last_cursor IS NOT DISTINCT FROM $9::text)
              AND ($10 OR NOT EXISTS (SELECT 1 FROM automation_event_deliveries d WHERE d.subscription_id = s.id))
            RETURNING s.id
        ), submitted AS (
            SELECT moved.id, p.payload, p.fingerprint, p.ordinal FROM moved
            CROSS JOIN unnest($12::text[], $13::text[]) WITH ORDINALITY AS p(payload, fingerprint, ordinal)
        ), accepted AS (
            INSERT INTO automation_event_receipts (subscription_id, fingerprint)
            SELECT id, fingerprint FROM submitted WHERE fingerprint IS NOT NULL
            ON CONFLICT (subscription_id, fingerprint) DO UPDATE SET received_at = NOW()
            WHERE automation_event_receipts.received_at <= NOW() - INTERVAL '48 hours'
            RETURNING fingerprint
        ), queued AS (
            INSERT INTO automation_event_deliveries (subscription_id, sealed_payload)
            SELECT id, payload FROM submitted p
            WHERE p.fingerprint IS NULL OR EXISTS (SELECT 1 FROM accepted a WHERE a.fingerprint = p.fingerprint)
            ORDER BY ordinal
            RETURNING id
        )
        SELECT id, (SELECT COUNT(*)::int FROM queued) AS queued FROM moved`,
    [source.id, source.userId, source.automationId, nextCursor, source.provider, source.eventType,
        source.triggerStepId ?? null, source.filter == null ? null : JSON.stringify(source.filter),
        source.lastCursor ?? null, pushed, source.organizationId ?? null, sealed, keys]);
    return saved ? { queued: Number(saved.queued) } : null;
}

/**
 * Per-stream FIFO. Skip an older leased head instead of jumping over it, and
 * leave the running marker to the existing run until it has released it.
 * @param {number} limit
 * @returns {Promise<Array<{lease: EventLease, source: Route, sealed: string, attempts: number, expired: boolean}>>}
 */
async function claimEventDeliveries(limit) {
    if (!Number.isInteger(limit) || limit < 1) return [];
    await initDB();
    const claimId = randomUUID();
    const rows = await getAll(`
        WITH due AS (
            SELECT p.id, s.user_id, s.automation_id, s.trigger_step_id, s.provider, s.event_type,
                   a.organization_id, p.queued_at <= NOW() - INTERVAL '24 hours' AS expired
              FROM automation_event_deliveries p
              JOIN automation_event_subscriptions s ON s.id = p.subscription_id
              JOIN automations a ON a.id = s.automation_id
             WHERE p.available_at <= NOW()
               AND (a.last_status IS DISTINCT FROM 'running' OR p.queued_at <= NOW() - INTERVAL '24 hours'
                    OR ${await settingsSql(pool)} #>> '{runPolicy,concurrency}' = 'parallel')
               AND NOT EXISTS (SELECT 1 FROM automation_event_deliveries older
                                 WHERE older.subscription_id = p.subscription_id AND older.id < p.id)
             ORDER BY p.available_at, p.id
             LIMIT $1 FOR UPDATE OF p SKIP LOCKED
        )
        UPDATE automation_event_deliveries d
           SET claim_id = $2, available_at = NOW() + INTERVAL '2 minutes', attempts = attempts + 1
          FROM due
         WHERE d.id = due.id
         RETURNING d.id::text, d.subscription_id, d.sealed_payload, d.attempts, due.user_id, due.automation_id,
                   due.organization_id, due.trigger_step_id, due.provider, due.event_type, due.expired,
                   EXTRACT(EPOCH FROM (NOW() - d.queued_at))::float8 * 1000 AS age_ms`,
    [Math.min(32, limit), claimId]);
    for (const row of rows) recordJobAge('automation_event', row.age_ms);
    return rows.map(row => ({
        lease: { id: row.id, claimId, subscriptionId: row.subscription_id, organizationId: row.organization_id ?? null },
        source: {
            id: row.subscription_id, userId: row.user_id, automationId: row.automation_id,
            organizationId: row.organization_id, provider: row.provider, eventType: row.event_type,
            triggerStepId: row.trigger_step_id,
        },
        sealed: row.sealed_payload, attempts: row.attempts, expired: row.expired,
    }));
}

/**
 * Fail closed on a damaged or misplaced record. No legacy plaintext is valid here.
 * @param {{source: Route, sealed: string}} work
 * @returns {Payload}
 */
function openEventDelivery({ source, sealed }) {
    const plain = decryptValue(sealed);
    if (!plain || plain === sealed) throw new Error('Event unavailable');
    const saved = JSON.parse(plain);
    if (saved?.binding !== address(source) || !saved.payload || typeof saved.payload !== 'object' || Array.isArray(saved.payload)) {
        throw new Error('Invalid event envelope');
    }
    return { ...saved.payload, provider: source.provider, event: source.eventType };
}

/**
 * Called only in the transaction inserting the queued run, with the current
 * automation locked. A stale worker never acknowledges a successor's claim.
 * @param {import('pg').PoolClient} client
 * @param {EventLease} lease
 * @param {import('./runs').CreateRunArgs} args
 */
async function consumeEventDelivery(client, lease, args) {
    if (args.isTest || (args.mode && args.mode !== 'live') || args.triggerKind !== 'app_event') return false;
    const data = /** @type {Payload | null} */ (args.triggerPayload);
    const result = await client.query(`
        DELETE FROM automation_event_deliveries d USING automation_event_subscriptions s
         WHERE d.id = $1 AND d.claim_id = $2 AND d.subscription_id = $3
           AND d.available_at > clock_timestamp() AND d.queued_at > clock_timestamp() - INTERVAL '24 hours'
           AND s.id = d.subscription_id AND s.automation_id = $4 AND s.user_id = $5
           AND (s.trigger_step_id IS NULL OR s.trigger_step_id = $6)
           AND s.provider = $7 AND s.event_type = $8
         RETURNING d.id`, [lease.id, lease.claimId, lease.subscriptionId, args.automationId,
        args.userId, args.rootStepId, data?.provider, data?.event]);
    return result.rows.length === 1;
}

/**
 * Retry only before admission. After admission even a runner exception cannot
 * requeue anything because the delivery was already consumed with the run.
 * @param {EventLease} lease
 * @param {'discard' | 'retry' | 'release'} action
 */
async function finishEventDelivery(lease, action) {
    await initDB();
    const params = [lease.id, lease.claimId, lease.subscriptionId];
    const result = action === 'discard'
        ? await run('DELETE FROM automation_event_deliveries WHERE id = $1 AND claim_id = $2 AND subscription_id = $3 AND available_at > clock_timestamp()', params)
        : await run(`UPDATE automation_event_deliveries SET claim_id = NULL,
                available_at = NOW() + CASE WHEN $4 THEN INTERVAL '0'
                    ELSE LEAST(900, 5 * (2 ^ LEAST(attempts, 8))) * INTERVAL '1 second' END
              WHERE id = $1 AND claim_id = $2 AND subscription_id = $3 AND available_at > clock_timestamp()`, [...params, action === 'release']);
    return result.rowCount === 1;
}

/**
 * Retention is independent from runtime module access. A suspended tenant
 * still gets automatic deletion. Short transactions let other workers make
 * progress, even if several pods sweep at the same time.
 */
async function purgeExpiredEventDeliveries() {
    await initDB();
    let total = 0;
    for (let batch = 0; batch < 20; batch++) {
        const { rowCount } = await run(`WITH expired AS (
             SELECT id FROM automation_event_deliveries
              WHERE queued_at <= NOW() - INTERVAL '24 hours'
              ORDER BY queued_at, id LIMIT 1000 FOR UPDATE SKIP LOCKED
        ) DELETE FROM automation_event_deliveries d USING expired WHERE d.id = expired.id`);
        total += rowCount || 0;
        if (!rowCount || rowCount < 1000) break;
    }
    await purgeExpiredReceipts();
    return total;
}

// Receipts outlive their payloads. They are independent of pending work:
// a delivered event has no queue row, but must not be delivered a second time.
async function purgeExpiredReceipts() {
    for (let batch = 0; batch < 20; batch++) {
        const { rowCount } = await run(`WITH old AS (
             SELECT subscription_id, fingerprint FROM automation_event_receipts
              WHERE received_at <= NOW() - INTERVAL '48 hours'
              ORDER BY received_at LIMIT 2000 FOR UPDATE SKIP LOCKED
        ) DELETE FROM automation_event_receipts r USING old
            WHERE r.subscription_id = old.subscription_id AND r.fingerprint = old.fingerprint`);
        if (!rowCount || rowCount < 2000) break;
    }
}

module.exports = { purgeExpiredEventDeliveries, commitEventBatch, claimEventDeliveries, openEventDelivery, consumeEventDelivery, finishEventDelivery };
