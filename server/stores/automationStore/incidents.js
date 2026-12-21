// @typecheck strict
'use strict';

const { randomUUID } = require('node:crypto');
const { initDB, getAll, getOne, withTransaction, pool } = require('./core');
const { settingsSql } = require('./runPolicySql');

/**
 * A shared manual handler can only act for its own owner. Never bind a
 * handler to a working draft or to a caller's personal connections.
 * @param {string} settings
 */
function handlerSql(settings) {
    return `a.kind = 'automation' AND a.cowork_schedule_id IS NULL AND a.deleted_at IS NULL
            AND a.is_active AND NOT a.is_draft AND NOT a.needs_first_run_confirm
            AND a.live_version IS NOT NULL AND a.live_definition_json #>> '{trigger,kind}' = 'manual'
            AND (${settings} #>> '{runPolicy,connections}') IS DISTINCT FROM 'caller'`;
}

const ownSource = `s.id = $1 AND s.user_id = $2 AND s.kind = 'automation'
    AND s.cowork_schedule_id IS NULL AND s.deleted_at IS NULL`;
const ownTarget = `a.user_id = s.user_id AND a.id <> s.id
    AND a.organization_id IS NOT DISTINCT FROM s.organization_id`;
const ownRoute = `i.source_id = s.id AND i.user_id = s.user_id
    AND i.organization_id IS NOT DISTINCT FROM s.organization_id`;

/** @param {string} id @param {string} owner */
async function incidentOptions(id, owner) {
    await initDB();
    const settings = await settingsSql(pool);
    const current = await getOne(`
        SELECT i.target_id FROM automations s
          LEFT JOIN automation_incident_routes i ON ${ownRoute}
         WHERE ${ownSource}`, [id, owner]);
    if (!current) return null;
    const handlers = await getAll(`
        SELECT a.id, a.title FROM automations s JOIN automations a ON ${ownTarget}
         WHERE ${ownSource} AND ${handlerSql(settings)} ORDER BY a.title, a.id`, [id, owner]);
    // Never return the name or id of an automation transferred to someone else.
    const unavailable = !!current.target_id && !handlers.some(h => h.id === current.target_id);
    return { handlers, targetId: unavailable ? null : current.target_id, unavailable };
}

/** @param {string} id @param {string} owner @param {string|null} target */
async function setIncidentHandler(id, owner, target) {
    await initDB();
    const settings = await settingsSql(pool);
    return withTransaction(async db => {
        if (target === null) {
            await db.query(`DELETE FROM automation_incident_routes i USING automations s
                WHERE ${ownSource} AND i.source_id = s.id`, [id, owner]);
            return true;
        }
        const { rows } = await db.query(`SELECT s.organization_id FROM automations s
            JOIN automations a ON ${ownTarget} WHERE ${ownSource} AND a.id = $3 AND ${handlerSql(settings)}
            FOR UPDATE OF s, a`, [id, owner, target]);
        if (!rows.length) return false;
        // Re-selecting the same handler preserves pending incidents. A switch
        // invalidates in-flight claims and cannot send past failures elsewhere.
        await db.query(`INSERT INTO automation_incident_routes AS i (source_id, target_id, user_id, organization_id)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (source_id) DO UPDATE SET target_id = $2, user_id = $3, organization_id = $4,
                claim_id = NULL, enabled_at = clock_timestamp(), available_at = clock_timestamp()
            WHERE i.target_id <> $2 OR i.user_id <> $3 OR i.organization_id IS DISTINCT FROM $4`,
        [id, target, owner, rows[0].organization_id]);
        return true;
    });
}

/**
 * Release the reaper's provisional errors only once it knows there is
 * no continuation. A child in this journey is conclusive even if the
 * best-effort update of the parent's status failed.
 * @param {string[]} ids
 */
async function finalizeExpiredIncidents(ids) {
    if (!ids.length) return;
    await initDB();
    await pool.query(`UPDATE automation_runs SET incident_deferred_until = NULL
         WHERE id = ANY($1::text[]) AND status = 'error' AND error_class = 'ApprovalExpired'`, [ids]);
}

// A failed continuation is attributed to the very first run. A retry has
// its own journey but a parent. An incident, even after a pause or retry,
// cannot create a chain of incident runs.
const failed = `f.automation_id = s.id AND f.user_id = s.user_id
    AND f.status = 'error' AND f.mode = 'live' AND f.is_test IS NOT TRUE AND f.incident_handled_at IS NULL
    AND (f.incident_deferred_until IS NULL OR f.incident_deferred_until <= NOW())
    AND (f.error_class IS DISTINCT FROM 'ApprovalExpired' OR NOT EXISTS (
        SELECT 1 FROM automation_runs child WHERE child.parent_run_id = f.id
          AND child.root_run_id = h.id AND child.automation_id = f.automation_id AND child.user_id = f.user_id
    ))
    AND f.finished_at >= i.enabled_at AND f.finished_at > NOW() - INTERVAL '24 hours'
    AND COALESCE(f.run_profile->>'kind', 'production') = 'production'
    AND h.automation_id = s.id AND h.user_id = s.user_id AND h.parent_run_id IS NULL
    AND h.trigger_kind NOT IN ('incident','manual_step','dry_run')
    AND h.mode = 'live' AND h.is_test IS NOT TRUE AND h.incident_handled_at IS NULL
    AND COALESCE(h.run_profile->>'kind', 'production') = 'production'`;
const journey = `automation_runs f JOIN automation_runs h ON h.id = COALESCE(f.root_run_id, f.id)`;

/**
 * @typedef {{id:string, claimId:string, sourceId:string, organizationId:string|null}} IncidentLease
 * @param {number} limit
 */
async function claimIncidents(limit) {
    await initDB();
    const settings = await settingsSql(pool);
    const rows = await getAll(`
        WITH due AS (
            SELECT i.source_id, next.id, next.root_id, next.error_class
              FROM automation_incident_routes i
              JOIN automations s ON ${ownRoute}
              JOIN automations a ON a.id = i.target_id AND ${ownTarget}
              CROSS JOIN LATERAL (
                  SELECT f.id, h.id AS root_id, f.error_class FROM ${journey}
                  WHERE ${failed} ORDER BY f.finished_at, f.id LIMIT 1
              ) AS next
             WHERE s.deleted_at IS NULL AND i.available_at <= NOW() AND ${handlerSql(settings)}
             ORDER BY i.available_at, i.source_id LIMIT $1 FOR UPDATE OF i SKIP LOCKED
        )
        UPDATE automation_incident_routes i SET claim_id = $2, available_at = NOW() + INTERVAL '30 seconds'
        FROM due WHERE i.source_id = due.source_id
        RETURNING i.source_id, i.target_id, i.organization_id, i.user_id, i.claim_id, due.id, due.root_id, due.error_class`,
    [limit, randomUUID()]);
    return rows.map(row => ({
        targetId: row.target_id, owner: row.user_id, rootRunId: row.root_id, errorClass: row.error_class,
        lease: { id: row.id, claimId: row.claim_id, sourceId: row.source_id, organizationId: row.organization_id },
    }));
}

/**
 * Called with the target locked in the transaction inserting the run.
 * A replaced lease or owner cannot consume anything. Receipt and handler
 * admission commit together even when different pods process the same claim.
 * @param {import('pg').PoolClient} client
 * @param {IncidentLease} lease
 * @param {import('./runs').CreateRunArgs} args
 */
async function consumeIncident(client, lease, args) {
    if (args.triggerKind !== 'incident' || args.isTest || args.mode !== 'live' || args.parentRunId) return false;
    const settings = await settingsSql(client);
    const found = await client.query(`
        SELECT h.id AS root_id FROM automation_incident_routes i
        JOIN automations s ON ${ownRoute}
        JOIN automations a ON a.id = i.target_id AND ${ownTarget}
        CROSS JOIN ${journey}
        WHERE i.source_id = $1 AND i.claim_id = $2 AND i.available_at > clock_timestamp()
          AND i.target_id = $3 AND i.user_id = $4 AND s.deleted_at IS NULL AND f.id = $5
          AND ${handlerSql(settings)} AND ${failed}
        FOR UPDATE OF i, h`, [lease.sourceId, lease.claimId, args.automationId, args.userId, lease.id]);
    if (!found.rows.length) return false;
    await client.query('UPDATE automation_runs SET incident_handled_at = NOW() WHERE id IN ($1, $2)',
        [found.rows[0].root_id, lease.id]);
    await client.query('UPDATE automation_incident_routes SET claim_id = NULL, available_at = NOW() WHERE source_id = $1', [lease.sourceId]);
    return true;
}

// A handled incident can be resumed only on the same still-enabled route.
 /** @param {import('pg').PoolClient} client
  * @param {{automation_id: string, user_id: string, trigger_payload: {automationId?: string, runId?: string}}} row */
async function incidentStillRouted(client, row) {
    const settings = await settingsSql(client);
    const { rows } = await client.query(`
        SELECT i.source_id FROM automation_incident_routes i
        JOIN automations s ON ${ownRoute}
        JOIN automations a ON a.id = i.target_id AND ${ownTarget}
        JOIN automation_runs r ON r.automation_id = s.id AND r.user_id = s.user_id
        WHERE i.source_id = $1 AND i.target_id = $2 AND i.user_id = $3 AND r.id = $4
          AND s.deleted_at IS NULL AND r.incident_handled_at >= i.enabled_at AND ${handlerSql(settings)}
        FOR UPDATE OF i`, [row.trigger_payload?.automationId, row.automation_id, row.user_id, row.trigger_payload?.runId]);
    return rows.length > 0;
}

module.exports = { incidentStillRouted, incidentOptions, setIncidentHandler, claimIncidents, consumeIncident, finalizeExpiredIncidents };
