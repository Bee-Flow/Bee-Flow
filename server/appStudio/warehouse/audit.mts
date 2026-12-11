/**
 * The audit list of the warehouse: every event it writes to the access audit log, and the one
 * function that writes them. An event says WHO did WHAT to which app, source or organisation,
 * never what a row holds: the details are built from a fixed list of keys per event, so a value
 * added to a caller later cannot leak into the log.
 *
 *   studio_wh_source_confirmed     the owner confirmed the sources of an app (they may load)
 *   studio_wh_source_paused        a source was paused (by the owner, or on install)
 *   studio_wh_source_resumed       the owner resumed a paused source
 *   studio_wh_load_queued          a load was asked for by hand
 *   studio_wh_erase                rows were erased from the warehouse and their keys suppressed
 *   studio_wh_declaration_accepted an organisation administrator accepted the warehouse declaration
 *   studio_wh_access_refused       someone other than the owner asked for a raw table (the read
 *                                  runner's 403, appStudio/dataReadRunner.js)
 *   studio_wh_source_removed       a source and its raw table were removed (app_remove_source)
 *   studio_wh_ai_values            the owner let the person values of a source or table reach the
 *                                  AI model, or stopped it (aiValues.mts)
 *
 * Only events something writes are listed: a later part adds its event here together with the
 * code that writes it (a saved connection used by a source, a full reload asked for).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type DetailKeys = readonly string[];

export const WAREHOUSE_AUDIT_EVENTS: Readonly<Record<string, DetailKeys>> = Object.freeze({
    studio_wh_source_confirmed: ['sourceIds'],
    studio_wh_source_paused: ['sourceIds', 'reason'],
    studio_wh_source_resumed: ['sourceIds'],
    studio_wh_load_queued: ['sourceId', 'jobId', 'trigger'],
    studio_wh_erase: ['tableId', 'keyCount', 'rows', 'rejects'],
    studio_wh_declaration_accepted: ['statementVersion', 'tier'],
    studio_wh_access_refused: ['tableId'],
    studio_wh_source_removed: ['sourceId', 'tableId'],
    studio_wh_ai_values: ['objectId', 'enabled'],
});

export type WarehouseAuditEvent = keyof typeof WAREHOUSE_AUDIT_EVENTS;

export type AuditWrite = (action: string, targetType: string, targetId: string, changedBy: string, oldValues: unknown, newValues: unknown, orgId: string | null) => Promise<void>;

const realWrite: AuditWrite = async (...args) => {
    await (nodeRequire('../../stores/userStore') as { logAccessAudit: AuditWrite }).logAccessAudit(...args);
};

/** Only the event's own keys, each a number, a boolean, a short text or a list of short texts. */
export function auditDetails(event: string, details: Record<string, unknown>): Record<string, unknown> {
    const keys = WAREHOUSE_AUDIT_EVENTS[event];
    if (!keys) throw new Error(`"${event}" is not a warehouse audit event`);
    const out: Record<string, unknown> = {};
    for (const k of keys) {
        const v = details[k];
        if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
        else if (typeof v === 'string') out[k] = v.slice(0, 120);
        else if (Array.isArray(v)) out[k] = v.slice(0, 50).map((x) => String(x).slice(0, 120));
    }
    return out;
}

/**
 * Write one event. The target is an app ('studio_app') or an organisation ('organization').
 * Never fails its caller: an audit write that fails is logged by the audit store.
 */
export async function auditWarehouse(
    event: WarehouseAuditEvent,
    target: { type: 'studio_app' | 'organization'; id: string; orgId: string | null },
    userId: string,
    details: Record<string, unknown> = {},
    write: AuditWrite = realWrite,
): Promise<void> {
    await write(event, target.type, target.id, userId || 'system', null, auditDetails(event, details), target.orgId);
}

/** Who asked for what, as a read knows it. */
export interface RefusedRead {
    app?: { id?: unknown; organizationId?: string | null } | null;
    viewer?: { id?: unknown } | null;
    viewerId?: unknown;
}

/**
 * Someone other than the owner asked for a table in a warehouse layer: written to the audit list
 * (the table's id and who asked, never a row). Never holds up the refusal it follows.
 */
export function auditLayerRefusal(ctx: RefusedRead | null | undefined, table: { id?: unknown }, write: AuditWrite = realWrite): void {
    const app = ctx?.app;
    if (!app?.id) return;
    const who = ctx?.viewer?.id || ctx?.viewerId || 'anonymous';
    auditWarehouse('studio_wh_access_refused', { type: 'studio_app', id: String(app.id), orgId: app.organizationId ?? null }, String(who), { tableId: String(table.id) }, write)
        .catch((err: unknown) => { (nodeRequire('../../utils/bestEffort') as { bestEffort: (where: string, err: unknown) => void }).bestEffort('appStudio/warehouse/audit:auditLayerRefusal', err); });
}
