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
 *   studio_wh_source_saved         a source was added or changed (the mapping, not its rows); a change
 *                                  of where it reads takes the owner's confirmation away
 *   studio_wh_connection_saved     the owner saved a database connection for sources (its id and engine
 *                                  only; never the address or an account)
 *   studio_wh_inbox_secret         the owner made the inbox of a push source, or a new secret for it
 *   studio_wh_model_created        the owner made a model table from a raw table (modelTables.mts)
 *   studio_wh_model_check          the owner added, edited or removed a quality check
 *   studio_wh_model_recipe         the owner changed the steps of a model table's recipe
 *   studio_wh_model_access         the owner gave roles access to a model table, after a confirmation
 *                                  (modelAccess.mts): the roles, how many row rules, the hidden fields
 *   studio_wh_refresh_queued       a refresh of a model table was asked for by hand
 *   studio_wh_model_held           the owner let rows a check held back through, or turned them down
 *   studio_wh_model_link           the owner linked a field of a model table to another table, or removed
 *                                  the link (modelLinks.mts): the field and the table, never a value
 *   studio_wh_model_speed          the owner pinned, removed or dismissed an index of a model table in the
 *                                  Speed panel (speedChange.mts): the index name and the action
 *   studio_wh_model_time           the owner switched history of columns on or off, made a picture in time of a
 *                                  model table, or marked a table as a table in between (modelTime.mts): the
 *                                  table, the kind, the column names or the period, never a value
 *   studio_wh_model_installed      model tables arrived with an app (an import, a template, a Solution):
 *                                  empty, and the new owner's alone
 *   studio_wh_query_ai_rows        rows of a recipe went to the AI model provider through the assistant's tools
 *                                  (which tool, the table, how many rows and how many columns were left out as
 *                                  personal), never a value
 *   studio_wh_view_as              the owner looked at what a role or a named member of the app would
 *                                  see (privacy/accessView.mts): the role, whether a person was named, how
 *                                  many tables; never who, and never a row
 *   studio_wh_personal_mark        the owner marked a column of loaded data as personal or as not personal
 *                                  (privacy/personalRegister.mts): the table, the column key, the decision
 *   studio_wh_erasure_preview      the owner looked for a person to erase (privacy/erasureRequest.mts):
 *                                  how many tables and rows were found, never the value looked for
 *   studio_wh_erasure_request      the owner erased a person from every table of loaded data: the receipt's
 *                                  id and the counts (each table's own studio_wh_erase is written as well)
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
    studio_wh_source_saved: ['sourceId', 'tableId', 'created', 'fileChanged'],
    studio_wh_connection_saved: ['connectionId', 'engine'],
    studio_wh_inbox_secret: ['sourceId', 'rotated'],
    studio_wh_model_created: ['tableId', 'from'],
    studio_wh_model_check: ['tableId', 'action', 'kind', 'severity'],
    studio_wh_model_recipe: ['tableId', 'steps'],
    studio_wh_model_access: ['tableId', 'roles', 'rowRules', 'fields'],
    studio_wh_refresh_queued: ['tableId', 'jobId', 'trigger'],
    studio_wh_model_held: ['tableId', 'decision', 'jobId'],
    studio_wh_model_link: ['tableId', 'field', 'toTable', 'removed'],
    studio_wh_model_speed: ['tableId', 'action', 'index'],
    studio_wh_period_rebuild: ['tableId', 'jobId', 'field', 'from', 'to'],
    studio_wh_model_time: ['tableId', 'kind', 'columns', 'every', 'on'],
    studio_wh_model_installed: ['tableIds'],
    studio_wh_query_ai_rows: ['tool', 'tableId', 'rows', 'withheld'],
    studio_wh_view_as: ['role', 'member', 'tables'],
    studio_wh_personal_mark: ['tableId', 'column', 'decision'],
    studio_wh_erasure_preview: ['tables', 'rows'],
    studio_wh_erasure_request: ['receiptId', 'tables', 'rows', 'rejects', 'models'],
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
