/**
 * The audit lines of building an app with several people (access_audit_log, target type
 * studio_app): a builder added or removed, a change that waits for the owner and the owner's
 * answer, a data model version put back, each data model change a publication takes live. Best-effort like the other app audit lines
 * (./publicationAudit.js): a failed write is logged, never a reason to undo what happened.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const BUILD_AUDIT = Object.freeze({
    BUILDER_ADDED: 'studio_app_builder_added',
    BUILDER_REMOVED: 'studio_app_builder_removed',
    CHANGE_HELD: 'studio_app_change_held',
    CHANGE_CONFIRMED: 'studio_app_change_confirmed',
    CHANGE_REJECTED: 'studio_app_change_rejected',
    DATA_MODEL_RESTORED: 'studio_app_data_model_restored',
    /** One line per data model change a publication takes live (usecases/studioApps/publishedModelChanges.mts). */
    MODEL_CHANGE_PUBLISHED: 'studio_app_model_change_published',
});

export type AuditApp = { id: string; name?: string | null; userId?: string | null; organizationId?: string | null };
type LogAccessAudit = (action: string, targetType: string, targetId: string, changedBy: string, oldValues: unknown, newValues: unknown, organizationId?: string | null) => Promise<unknown>;

export async function recordBuildEvent(action: string, app: AuditApp, actorId: string, details: Record<string, unknown> = {}): Promise<void> {
    try {
        const { logAccessAudit } = nodeRequire('../stores/userStore') as { logAccessAudit: LogAccessAudit };
        await logAccessAudit(action, 'studio_app', app.id, actorId || 'system', null,
            { appName: app.name ?? null, ownerId: app.userId ?? null, ...details }, app.organizationId ?? null);
    } catch (e) {
        (nodeRequire('../telemetry/log') as { error: (...a: unknown[]) => void }).error('[StudioApps] could not record', action, '-', (e as Error).message);
    }
}
