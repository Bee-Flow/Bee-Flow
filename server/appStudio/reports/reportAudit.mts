/**
 * The audit lines of a report leaving the screen (access_audit_log, target type studio_app). They say
 * WHO did it, WHICH screen or visual, and HOW MANY rows or recipients: never a value of the report,
 * never an address. Best-effort like the other app audit lines (../buildAudit.mts).
 */

import { recordBuildEvent, type AuditApp } from '../buildAudit.mts';

export const REPORT_AUDIT = Object.freeze({
    /** A person downloaded a visual. */
    EXPORTED: 'studio_app_report_exported',
    /** A delivery ran: how many people it mailed, and how many it left out. */
    DELIVERED: 'studio_app_report_delivered',
    /** A threshold was crossed and its action started. */
    THRESHOLD_CROSSED: 'studio_app_threshold_crossed',
    /** A person switched their own deliveries off or on. */
    DELIVERY_PREFERENCE: 'studio_app_report_delivery_preference',
});

export function recordReportEvent(action: string, app: AuditApp, actorId: string, details: Record<string, unknown>): Promise<void> {
    return recordBuildEvent(action, app, actorId, details);
}
