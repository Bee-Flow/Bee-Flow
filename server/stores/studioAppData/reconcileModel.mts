/**
 * Detect and report the SQLite-ahead-of-Postgres residual window of a data model save
 * (./dataModel.js). saveDataModel stamps PRAGMA user_version = the new model_version INSIDE the
 * SQLite migration transaction, before the Postgres commit, so a PG COMMIT failure leaves
 * user_version > model_version. When that drift is seen, log it and run recountRows
 * (authoritative counts regardless of what the orphaned migration did). The schema itself heals on
 * the next saveDataModel: the replayed plan executes tolerantly (already-applied signatures are
 * skipped) and re-stamps user_version, clearing the drift.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { deps } = nodeRequire('./cycleDeps') as { deps: { studioAppDbStore: { getSchemaStamp: (ownerId: string, appId: string) => Promise<number> } } };
const { isPg } = nodeRequire('../../utils/engineFlag') as { isPg: () => boolean };
const log = nodeRequire('../../telemetry/log') as { warn: (message: string) => void };
const { initDB } = nodeRequire('./schema') as { initDB: () => Promise<unknown> };
const { recountRows } = nodeRequire('./rowCounts') as { recountRows: (appId: string, ownerId: string, tables: unknown[]) => Promise<unknown> };

type Meta = { modelVersion: number; model?: { tables?: unknown } | null } | null;
export type ReconcileResult =
    | { ok: true; drift: boolean; sqliteVersion: number; modelVersion: number }
    | { ok: false; notFound: true }
    | { ok: false; error: string };

const messageOf = (e: unknown): string => (e as Error).message;

/**
 * reconcileDataModel over `readMeta` (dataModel.js getDataModel without the reconcile). Answers
 * { ok:true, drift, sqliteVersion, modelVersion } or { ok:false, notFound:true } /
 * { ok:false, error } when unreadable.
 */
export function makeReconcile(readMeta: (appId: string, ownerId: string) => Promise<Meta>) {
    return async function reconcileDataModel(appId: string, ownerId: string): Promise<ReconcileResult> {
        await initDB();
        const meta = await readMeta(appId, ownerId);
        if (!meta) return { ok: false, notFound: true };
        // Under Postgres the schema change and the model row commit TOGETHER (saveDataModel passes
        // its client into applyMigration), so there is no window in which they can disagree. Report
        // "no drift" rather than reading a stamp whose whole purpose was to detect a window that
        // cannot open.
        if (isPg()) return { ok: true, drift: false, sqliteVersion: meta.modelVersion, modelVersion: meta.modelVersion };
        let sqliteVersion = 0;
        try {
            sqliteVersion = await deps.studioAppDbStore.getSchemaStamp(ownerId, appId);
        } catch (e) {
            log.warn(`[StudioAppDataStore] reconcile: user_version read failed for ${appId}: ${messageOf(e)}`);
            return { ok: false, error: messageOf(e) };
        }
        const modelVersion = meta.modelVersion;
        const drift = sqliteVersion > modelVersion;
        if (drift) {
            log.warn(
                `[StudioAppDataStore] reconcile ${appId}: SQLite user_version=${sqliteVersion} ` +
                `is ahead of model_version=${modelVersion} — recounting rows`
            );
            try {
                const tables = meta.model && Array.isArray(meta.model.tables) ? meta.model.tables as unknown[] : [];
                await recountRows(appId, ownerId, tables);
            } catch (e) {
                log.warn(`[StudioAppDataStore] reconcile recount failed for ${appId}: ${messageOf(e)}`);
            }
        }
        return { ok: true, drift, sqliteVersion, modelVersion };
    };
}
