/**
 * What a data model save does once its transaction is committed (./dataModel.js): every step is
 * best-effort, because the save itself stands.
 */

import { createRequire } from 'node:module';
import { buildMigrationReport } from './migrationPreview.mts';
import type { MigrationReport } from './migrationPreview.mts';

const nodeRequire = createRequire(import.meta.url);
const { bumpDataVersion } = nodeRequire('./rowCounts') as { bumpDataVersion: BumpDataVersion };
const { bestEffort } = nodeRequire('../../utils/bestEffort') as { bestEffort: (where: string, err: unknown) => void };

type BumpDataVersion = (appId: string, tableKey: string, ownerId: string) => Promise<unknown>;
type Planned = Parameters<typeof buildMigrationReport>[0] & { ops: Array<{ kind: string; tableKey: string }> };

/** The collaborators of the steps after a commit. */
export type AfterCommitIo = {
    recountRows: (appId: string, ownerId: string, tables: never[]) => Promise<unknown>;
    bumpDataVersion?: BumpDataVersion;
    forgetTimeZone?: (appId: string) => void;
};

/** What the save's transaction hands to the steps after it. */
export type CommittedSave = {
    planned: Planned;
    applied: { probed?: Parameters<typeof buildMigrationReport>[1] };
    nextVersion: number;
    activateBusinessRules?: boolean;
    model: { tables?: unknown } | null;
    rewritten: { version: number; definition: Record<string, unknown> } | null;
    goLiveAfter?: (() => Promise<unknown>) | null;
    /** What the migration guard kept (restore points made, values put back): migrationGuard.mts. */
    guarded?: { restorePoints: unknown[]; restored: number } | null;
};

export type CommittedAnswer = {
    ok: true; version: number; report: MigrationReport; definitionVersion?: number; definition?: Record<string, unknown>;
    restorePoints?: unknown[]; restored?: number;
};

/** bumpDataVersion for every table whose rows a recompute or conversion changed (best-effort). */
async function bumpTouchedTables(io: AfterCommitIo, appId: string, ownerId: string, planned: Planned): Promise<void> {
    const keys = new Set(planned.ops.filter((o) => o.kind === 'recompute' || o.kind === 'convert').map((o) => o.tableKey));
    for (const key of keys) {
        try { await (io.bumpDataVersion || bumpDataVersion)(appId, key, ownerId); } catch (err) { bestEffort('stores/studioAppData/dataModel:bumpTouchedTables', err); }
    }
}

/**
 * What a committed save does next, and its answer: the time zone and row counts follow the new
 * model, the tables a recompute or conversion touched get a new data version, and what the check
 * of the live app asked for is kept.
 */
export async function afterCommit(io: AfterCommitIo, appId: string, ownerId: string, saved: CommittedSave): Promise<CommittedAnswer> {
    const { planned, applied, nextVersion, rewritten } = saved;
    if (typeof io.forgetTimeZone === 'function') io.forgetTimeZone(appId); // the model may name the app's data zone
    // Row counts can drift across a migration (table drops and recreates): take an authoritative recount.
    const tables = saved.model && Array.isArray(saved.model.tables) ? saved.model.tables as never[] : [];
    try { await io.recountRows(appId, ownerId, tables); } catch (err) { bestEffort('stores/studioAppData/dataModel:saveDataModelIn', err); }
    const report = buildMigrationReport(planned, applied.probed);
    await bumpTouchedTables(io, appId, ownerId, planned);
    // The reasons and the audit of an acknowledged save, now that it is committed.
    if (saved.goLiveAfter) {
        try { await saved.goLiveAfter(); } catch (err) { bestEffort('stores/studioAppData/dataModel:goLiveAfter', err); }
    }
    const guarded = saved.guarded?.restorePoints.length || saved.guarded?.restored
        ? { restorePoints: saved.guarded.restorePoints, restored: saved.guarded.restored } : {};
    return { ok: true, version: nextVersion, report, ...(saved.activateBusinessRules ? { model: saved.model } : {}), ...guarded, ...(rewritten ? { definitionVersion: rewritten.version, definition: rewritten.definition } : {}) };
}
