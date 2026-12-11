/**
 * The move of one App Studio app's data from the core database to the app database
 * (STUDIO_APP_DATABASE_URL, stores/appDataDb.mts); boot/startupAppDataDatabase.mts runs it for
 * every app at start.
 *
 * One app at a time, and in this order, so that an interruption at any point loses nothing:
 *
 *   1. in the core database, the app row is locked (FOR UPDATE) and every table of its schema is
 *      locked against writers; in the app database, a schema an earlier, interrupted move left
 *      behind is dropped (the row never named it, so nothing was ever served from it);
 *   2. the schema is copied (stores/lib/pgSchemaCopy.mts) and its rows counted on both sides;
 *   3. in the core transaction the row flips to `data_database = 'app'` and the core copy is
 *      dropped; the app database commits, THEN the core database.
 *
 * The drop is part of the flip on purpose: a writer blocked on the locks of step 1 (a replica that
 * does not have the app database yet) fails on the dropped table once the locks go, instead of
 * committing into a copy that is no longer read.
 *
 * Stopped before the app database's commit, or between the two commits: the core transaction rolls
 * back, so the row still says `core` and the core copy is whole; the app is served from the core
 * database as before, and the next start drops the partial copy in the app database and moves the
 * app again. A failure is written on the row (studio_apps.data_move_error) and the app stays in the
 * core database until the next start. A core copy next to a row that says `app` (one an older
 * server left, or one a replica without the app database made again) goes at the next start
 * (leftoverCopies, dropCoreCopy).
 */

import { createRequire } from 'node:module';

import { copySchema } from './pgSchemaCopy.mts';
import type { CopyReport, Queryable } from './pgSchemaCopy.mts';

const nodeRequire = createRequire(import.meta.url);
const { bestEffort } = nodeRequire('../../utils/bestEffort') as { bestEffort: (where: string, err: unknown) => void };

export type TxClient = Queryable & { release: () => void };
export type MoveDeps = {
    /** A connection to the core database (studio_apps and the schemas still there). */
    coreClient: () => Promise<TxClient>;
    /** A connection to the app database. */
    appClient: () => Promise<TxClient>;
    /** Rows per page of the copy. */
    chunkRows?: number;
};
export type AppMoveResult = { id: string; status: 'moved' | 'skipped'; tables: number; rows: number };

export const schemaOf = (appId: string): string => `app_${appId}`;
const quoteIdent = (name: string): string => `"${String(name).replace(/"/g, '""')}"`;

/** A move is one long, deliberate transaction: no statement or idle limit of the pool cuts it. */
async function unlimited(c: Queryable): Promise<void> {
    await c.query("SELECT set_config('statement_timeout', '0', true), set_config('idle_in_transaction_session_timeout', '0', true)");
}

async function rollbackQuietly(c: Queryable, where: string): Promise<void> {
    try { await c.query('ROLLBACK'); } catch (err) { bestEffort(where, err); }
}

const sum = (report: CopyReport | null): { tables: number; rows: number } => ({
    tables: report ? report.tables.length : 0,
    rows: report ? report.tables.reduce((n, t) => n + t.rows, 0) : 0,
});

/** Steps 1 to 3 for one app, on two connections the caller hands back. */
async function copyAndFlip(core: TxClient, app: TxClient, appId: string, chunkRows: number | undefined): Promise<AppMoveResult> {
    await core.query('BEGIN');
    await app.query('BEGIN');
    await unlimited(core);
    await unlimited(app);
    const { rows } = await core.query('SELECT engine, data_database FROM studio_apps WHERE id = $1 FOR UPDATE', [appId]);
    const row = rows[0];
    if (!row || row.engine !== 'pg' || row.data_database !== 'core') {
        await rollbackQuietly(app, 'stores/lib/appDataMove:skip');
        await rollbackQuietly(core, 'stores/lib/appDataMove:skip');
        return { id: appId, status: 'skipped', tables: 0, rows: 0 };
    }
    const schema = schemaOf(appId);
    await app.query(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`);
    const report = await copySchema(core, app, schema, { chunkRows });
    await core.query('SET LOCAL search_path = DEFAULT');
    await core.query(`UPDATE studio_apps SET data_database = 'app', data_move_error = NULL WHERE id = $1`, [appId]);
    // The core copy goes in the same transaction as the flip: a writer that waited on the locks
    // above (a replica that still serves the app from the core database) then fails on a dropped
    // table instead of committing into a copy nobody reads any more.
    await core.query(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`);
    // The app database first: the row names it only once the copy there is durable.
    await app.query('COMMIT');
    await core.query('COMMIT');
    return { id: appId, status: 'moved', ...sum(report) };
}

/**
 * Move one app's data to the app database (steps 1 to 3 above). Answers `skipped` for an app that
 * is not on the Postgres engine or not in the core database (any more). Throws when the move
 * failed; nothing changed then.
 */
export async function moveAppData(deps: MoveDeps, appId: string): Promise<AppMoveResult> {
    const core = await deps.coreClient();
    let app: TxClient | null = null;
    let result: AppMoveResult;
    try {
        app = await deps.appClient();
        result = await copyAndFlip(core, app, appId, deps.chunkRows);
    } catch (e) {
        if (app) await rollbackQuietly(app, 'stores/lib/appDataMove:move');
        await rollbackQuietly(core, 'stores/lib/appDataMove:move');
        throw e;
    } finally {
        app?.release();
        core.release();
    }
    return result;
}

async function schemaExists(c: Queryable, schema: string): Promise<boolean> {
    const { rows } = await c.query('SELECT 1 AS ok FROM pg_catalog.pg_namespace WHERE nspname = $1', [schema]);
    return rows.length > 0;
}

/**
 * Drop a leftover core copy of an app whose row names the app database, once the app database has
 * the schema. Answers whether a copy was dropped. A core copy whose app database
 * holds no such schema stays (the server may point at another database than the one the app
 * moved to), with a line in the log.
 */
export async function dropCoreCopy(deps: MoveDeps, appId: string): Promise<boolean> {
    const schema = schemaOf(appId);
    const core = await deps.coreClient();
    try {
        await core.query('BEGIN');
        const { rows } = await core.query('SELECT data_database FROM studio_apps WHERE id = $1 FOR UPDATE', [appId]);
        if (rows[0]?.data_database !== 'app' || !(await schemaExists(core, schema))) {
            await core.query('ROLLBACK');
            return false;
        }
        const app = await deps.appClient();
        let there: boolean;
        try { there = await schemaExists(app, schema); } finally { app.release(); }
        if (!there) {
            await core.query('ROLLBACK');
            (nodeRequire('../../telemetry/log') as { error: (m: string) => void }).error(
                `[AppDataDB] app ${appId}: its data is marked as moved, but the app database has no schema ${schema}; the copy in the core database stays. Check STUDIO_APP_DATABASE_URL.`);
            return false;
        }
        await core.query(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`);
        await core.query('COMMIT');
        return true;
    } catch (e) {
        await rollbackQuietly(core, 'stores/lib/appDataMove:dropCoreCopy');
        throw e;
    } finally {
        core.release();
    }
}

type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;

/** The apps whose data is still in the core database, oldest first. */
export async function appsToMove(run: Run): Promise<string[]> {
    const { rows } = await run(`SELECT id FROM studio_apps WHERE engine = 'pg' AND data_database = 'core' ORDER BY created_at, id`);
    return rows.map((r) => String(r.id));
}

/** The apps whose data has moved while the core database still holds their old copy. */
export async function leftoverCopies(run: Run): Promise<string[]> {
    const { rows } = await run(
        `SELECT a.id FROM studio_apps a WHERE a.data_database = 'app'
            AND EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname = 'app_' || a.id) ORDER BY a.id`);
    return rows.map((r) => String(r.id));
}

/** Why the last move of an app failed, on its row; the app stays in the core database. */
export async function recordMoveError(run: Run, appId: string, message: string): Promise<void> {
    await run('UPDATE studio_apps SET data_move_error = $2 WHERE id = $1', [appId, message.slice(0, 1000)]);
}
