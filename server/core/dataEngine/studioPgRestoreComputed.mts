/**
 * Restore, on Postgres, the stored computed fields the move of v2026.12.08.1 turned into plain
 * fields (scripts/restoreStudioComputedFields.js is the command; studioPgRestoreScan.mts finds
 * them in the app's SQLite backup).
 *
 * A restore is an ordinary data model save (stores/studioAppData/dataModel.js saveDataModel):
 * the planner drops the plain column, adds it back, makes the table's trigger function again
 * and computes every row, as for a field an owner turns into a stored computed field. One app at
 * a time, in one transaction that first locks the app's data model row (the lock every save
 * takes) and checks the version it read (expectedVersion), so a save by the owner in between is
 * never overwritten.
 *
 * FIELD BY FIELD: the fields of an app are first saved together. When Postgres refuses that,
 * each field is tried on its own (a savepoint, always rolled back) and the ones Postgres takes
 * are saved together; a refused field stays the plain field it is and is reported with the
 * reason. An app whose refusal is not about a field (the model changed in between, the app
 * belongs to a Solution stage) is reported and left as it is. A dry run does all of it and rolls
 * back. Nothing here reads or prints a row value: a reason is a fixed sentence or the database's
 * wording of an expression (studioPgMoveProblems.mts).
 */

import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';

import { envInt } from '../../utils/envNumber.mts';
import { DEFAULT_STATEMENT_TIMEOUT_MS, STATEMENT_TIMEOUT_ENV } from './studioPgMigration.mts';
import type { Blob } from './studioPgMigration.mts';
import type { SqliteDb } from './studioPgMigrationCopy.mts';
import type { DataModel, Queryable } from './studioPgMigrationSchema.mts';
import { problemOf } from './studioPgMoveProblems.mts';
import { findRestorable, readGeneratedColumns, withRestored } from './studioPgRestoreScan.mts';
import type { GeneratedColumn, LeftAlone, Restorable } from './studioPgRestoreScan.mts';

const nodeRequire = createRequire(import.meta.url);
const telemetryLog = nodeRequire('../../telemetry/log') as { debug(...args: unknown[]): void };

export type TxClient = Queryable & { release(): void };

/** What saveDataModel answers, the part read here. */
export type SaveOutcome = {
    ok: boolean; version?: number;
    conflict?: boolean; notFound?: boolean; invalid?: boolean; errors?: string[];
    migrationFailed?: boolean; failure?: { message?: string };
    conversionRefused?: boolean; conversionUnsupported?: boolean;
};
export type SaveFn = (appId: string, ownerId: string, model: DataModel, opts: { expectedVersion: number }) => Promise<SaveOutcome>;

export type RestoreIo = {
    getClient(): Promise<TxClient>;
    /** The app's SQLite backup, downloaded to a temp file of its own; null when there is none. */
    downloadBackup(ownerId: string, appId: string): Promise<Blob | null>;
    openSqlite(file: string): SqliteDb;
    /**
     * saveDataModel on `client` (its BEGIN, COMMIT and ROLLBACK are savepoints here), with
     * `bumpDataVersion` for the tables whose rows the save recomputed.
     */
    saverOn(client: TxClient, hooks: { bumpDataVersion(appId: string, tableKey: string, ownerId: string): Promise<unknown> }): SaveFn;
};

export type RestoreApp = { id: string; user_id: string; name?: string | null };

export type FieldOutcome = {
    table: string; field: string; computedType: string;
    status: 'restored' | 'would-restore' | 'refused';
    reason?: string;
    /** The expression the field is restored with (the author's own text, no row value). */
    expr?: string;
};

export type RestoreReport = {
    id: string; name: string | null;
    status: 'no-backup' | 'not-on-pg' | 'nothing' | 'restored' | 'would-restore' | 'refused' | 'failed';
    fields: FieldOutcome[];
    leftAlone: LeftAlone[];
    version?: number;
    /** Why the app as a whole was not restored (status failed). */
    message?: string;
};

type Tried = { ok: true; version: number } | { ok: false; reason: string; appLevel: boolean };

const SAVEPOINT = 'studio_restore_save';

/**
 * A client whose transaction statements are a savepoint on `client`: a save runs inside the
 * restore's own transaction. With `keep` false even a save that worked is rolled back (a try).
 */
function savepointClient(client: TxClient, keep: boolean): TxClient {
    const undo = async () => {
        await client.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
        return client.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    };
    return {
        query: (sql: string, params?: unknown[]) => {
            if (sql === 'BEGIN') return client.query(`SAVEPOINT ${SAVEPOINT}`);
            if (sql === 'COMMIT') return keep ? client.query(`RELEASE SAVEPOINT ${SAVEPOINT}`) : undo();
            if (sql === 'ROLLBACK') return undo();
            return client.query(sql, params);
        },
        release() {},
    };
}

/** The reason of a refused save, without a row value; `appLevel` when it is not about a field. */
function refusalOf(outcome: SaveOutcome | null, err: unknown, at: Restorable | null): { reason: string; appLevel: boolean } {
    if (outcome) {
        if (outcome.conflict) return { reason: 'the data model changed while this ran; run it again', appLevel: true };
        if (outcome.notFound) return { reason: 'the app has no data model row for its owner', appLevel: true };
        if (outcome.invalid) return { reason: `the data model would not be valid: ${(outcome.errors || []).join('; ')}`, appLevel: false };
        if (outcome.migrationFailed) return { reason: String(outcome.failure?.message || 'the database refused the change'), appLevel: false };
        return { reason: 'the save was refused', appLevel: false };
    }
    const status = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
    const place = at ? { table: at.table, tableId: at.tableId, field: at.field, fieldId: at.fieldId } : { table: '', tableId: '' };
    const problem = problemOf(err, place);
    return { reason: `${problem.reason}${problem.detail ? ` (${problem.detail})` : ''}`, appLevel: status === 409 };
}

type Ctx = { io: RestoreIo; client: TxClient; app: RestoreApp; ownerId: string; version: number; model: DataModel; bumped: Set<string> };

/** Save the model with `list` restored; with `keep` false the save is rolled back whatever it did. */
async function trySave(ctx: Ctx, list: Restorable[], keep: boolean): Promise<Tried> {
    const touched = new Set<string>();
    const save = ctx.io.saverOn(savepointClient(ctx.client, keep), {
        bumpDataVersion: async (_appId, tableKey) => { touched.add(tableKey); },
    });
    const at = list.length === 1 ? list[0] : null;
    try {
        const outcome = await save(ctx.app.id, ctx.ownerId, withRestored(ctx.model, list), { expectedVersion: ctx.version });
        if (outcome.ok) {
            if (keep) for (const key of touched) ctx.bumped.add(key);
            return { ok: true, version: Number(outcome.version) };
        }
        return { ok: false, ...refusalOf(outcome, null, at) };
    } catch (err) {
        return { ok: false, ...refusalOf(null, err, at) };
    }
}

/** Every table whose rows the restore recomputed moves its data version on, so cached reads of it go. */
async function bumpDataVersions(ctx: Ctx): Promise<void> {
    if (!ctx.bumped.size) return;
    const res = await ctx.client.query('SELECT data_versions FROM studio_app_data_meta WHERE app_id = $1 AND owner_user_id = $2', [ctx.app.id, ctx.ownerId]);
    const raw = res.rows[0] ? res.rows[0].data_versions : null;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const versions: Record<string, unknown> = parsed && typeof parsed === 'object' ? { ...parsed } : {};
    for (const key of ctx.bumped) versions[key] = (parseInt(String(versions[key]), 10) || 0) + 1;
    await ctx.client.query('UPDATE studio_app_data_meta SET data_versions = $1::jsonb WHERE app_id = $2 AND owner_user_id = $3',
        [JSON.stringify(versions), ctx.app.id, ctx.ownerId]);
}

const fieldOf = (r: Restorable, status: FieldOutcome['status'], reason?: string): FieldOutcome => ({
    table: r.table, field: r.field, computedType: r.computedType, status, ...(reason ? { reason } : {}),
    ...(typeof (r.after.computed as { expr?: unknown } | undefined)?.expr === 'string' ? { expr: String((r.after.computed as { expr?: unknown }).expr) } : {}),
});

/** Save `list` together; when Postgres refuses, find the fields it refuses and save the others. */
async function restoreFields(ctx: Ctx, list: Restorable[], report: RestoreReport, dryRun: boolean): Promise<void> {
    const done: FieldOutcome['status'] = dryRun ? 'would-restore' : 'restored';
    const together = await trySave(ctx, list, true);
    if (together.ok) {
        report.fields = list.map((r) => fieldOf(r, done));
        report.version = together.version;
        return;
    }
    if (together.appLevel || list.length === 1) {
        if (together.appLevel) { report.status = 'failed'; report.message = together.reason; }
        report.fields = list.map((r) => fieldOf(r, 'refused', together.reason));
        return;
    }
    const taken: Restorable[] = [];
    const refused = new Map<string, string>();
    for (const r of list) {
        const alone = await trySave(ctx, [r], false);
        if (alone.ok) taken.push(r);
        else refused.set(r.fieldId, alone.reason);
    }
    const kept = taken.length ? await trySave(ctx, taken, true) : null;
    if (kept && !kept.ok) {
        // Each field on its own was taken, together they are not: the app is left as it is.
        report.status = 'failed';
        report.message = `the fields Postgres takes one by one are refused together: ${kept.reason}`;
        report.fields = list.map((r) => fieldOf(r, 'refused', refused.get(r.fieldId) || kept.reason));
        return;
    }
    if (kept) report.version = kept.version;
    report.fields = list.map((r) => (refused.has(r.fieldId) ? fieldOf(r, 'refused', refused.get(r.fieldId)) : fieldOf(r, done)));
}

/** The generated columns of the app's backup; null when the app has none. The temp file is removed. */
async function backupColumns(io: RestoreIo, app: RestoreApp) {
    const blob = await io.downloadBackup(app.user_id, app.id);
    if (!blob) return null;
    try {
        const db = io.openSqlite(blob.path);
        try {
            return readGeneratedColumns(db);
        } finally {
            try { db.close(); } catch (err) { telemetryLog.debug('studio restore: sqlite close', err); }
        }
    } finally {
        await fsp.rm(blob.path, { force: true }).catch((err) => telemetryLog.debug('studio restore: temp file', err));
    }
}

const parseModel = (v: unknown): DataModel => {
    const o = typeof v === 'string' ? JSON.parse(v) : v;
    return o && typeof o === 'object' && !Array.isArray(o) ? o as DataModel : { tables: [] };
};

/** The locked state of the app: its engine and its data model row, under the lock every save takes. */
async function lockModel(client: TxClient, appId: string) {
    const limit = envInt(STATEMENT_TIMEOUT_ENV, DEFAULT_STATEMENT_TIMEOUT_MS, { min: 0 });
    await client.query(`SET LOCAL statement_timeout = ${Math.floor(limit)}`);
    await client.query('SET LOCAL idle_in_transaction_session_timeout = 0');
    const app = await client.query('SELECT engine FROM studio_apps WHERE id = $1', [appId]);
    const meta = await client.query('SELECT owner_user_id, model, model_version FROM studio_app_data_meta WHERE app_id = $1 FOR UPDATE', [appId]);
    return { engine: app.rows[0] ? String(app.rows[0].engine) : null, meta: meta.rows[0] || null };
}

/**
 * Inside the app's transaction: lock, find what to restore, restore it. Answers whether the
 * transaction is to be committed (a dry run, or nothing done, rolls back).
 */
async function restoreLocked(
    { io, client, app }: { io: RestoreIo; client: TxClient; app: RestoreApp }, columns: GeneratedColumn[], report: RestoreReport, dryRun: boolean,
): Promise<boolean> {
    const { engine, meta } = await lockModel(client, app.id);
    if (engine !== 'pg' || !meta) {
        if (engine !== 'pg') report.status = 'not-on-pg';
        return false;
    }
    const model = parseModel(meta.model);
    const { restorable, leftAlone } = findRestorable(model, columns);
    report.leftAlone = leftAlone;
    if (!restorable.length) return false;
    const ctx: Ctx = { io, client, app, ownerId: String(meta.owner_user_id), version: parseInt(String(meta.model_version), 10) || 0, model, bumped: new Set() };
    // Widened on purpose: restoreFields may mark the app failed.
    report.status = (dryRun ? 'would-restore' : 'restored') as RestoreReport['status'];
    await restoreFields(ctx, restorable, report, dryRun);
    if (report.status === 'failed') return false;
    if (report.fields.every((f) => f.status === 'refused')) report.status = 'refused';
    await bumpDataVersions(ctx);
    return !dryRun;
}

/** Restore the demoted stored computed fields of one app (see the header). */
export async function restoreAppComputedFields(io: RestoreIo, app: RestoreApp, { dryRun = false }: { dryRun?: boolean } = {}): Promise<RestoreReport> {
    const report: RestoreReport = { id: app.id, name: app.name || null, status: 'nothing', fields: [], leftAlone: [] };
    const columns = await backupColumns(io, app);
    if (!columns) return { ...report, status: 'no-backup' };
    if (!columns.length) return report;
    const client = await io.getClient();
    try {
        await client.query('BEGIN');
        const commit = await restoreLocked({ io, client, app }, columns, report, dryRun);
        await client.query(commit ? 'COMMIT' : 'ROLLBACK');
        return report;
    } catch (e) {
        await client.query('ROLLBACK').catch((err) => telemetryLog.debug('studio restore: rollback', err));
        throw e;
    } finally {
        client.release();
    }
}
