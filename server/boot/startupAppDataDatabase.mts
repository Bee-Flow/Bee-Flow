/**
 * At start, on a server whose app data has a database of its own (STUDIO_APP_DATABASE_URL,
 * stores/appDataDb.mts): move the data of every app that is still in the core database there, once,
 * and pick up where an interrupted move stopped (stores/lib/appDataMove.mts moves one app).
 *
 * One phase of boot/startupTasks.js, after the move of apps from SQLite to Postgres
 * (boot/startupStudioEngine.mts), whose apps land in the core database first: this pass waits for
 * that one to end. It starts the work and does not wait for it; what waits is:
 *   - a request for an app whose data has not moved yet: it answers 503 `engine_migrating` while the
 *     pass runs, and `data_not_moved` after a failed move (stores/lib/pgAppEnginePartsTx.js);
 *   - the App Studio background jobs, which boot/startupJobs.js starts once the pass has ended
 *     (the same state as the SQLite move, utils/studioEngineMigrationState.mts).
 * /api/ready does not wait: one large app must not take the whole server out of rotation; it
 * answers 503 `app_database` while the app database does not answer (routes/ready.js).
 *
 * One replica moves: the pass runs under a named advisory lock in the core database. A replica that
 * finds it held asks again for a while and then goes on; the replica holding it moves every app.
 * Every app is its own pair of transactions. An app that fails keeps its data in the core database,
 * with the reason on its row (studio_apps.data_move_error) and one log line, and is tried again at
 * the next start. After the pass the server looks again a few times (followUp*) for an app that
 * landed in the core database later (a SQLite app moved by saving its data model).
 */

import { createRequire } from 'node:module';

import { beginStudioEngineMigration, whenStudioEngineSettled } from '../utils/studioEngineMigrationState.mts';
import { isSeparate, getAppDataClient, runAppData } from '../stores/appDataDb.mts';
import { appDataRoleFacts, roleWarningLine } from '../stores/appDataDbStatus.mts';
import { appsToMove, dropCoreCopy, leftoverCopies, moveAppData, recordMoveError } from '../stores/lib/appDataMove.mts';
import type { AppMoveResult, MoveDeps, TxClient } from '../stores/lib/appDataMove.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Log = { info(msg: string): void; warn(msg: string): void; error(msg: string): void };
type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
type LockPool = { connect(): Promise<TxClient> };

export const LOCK_NAME = 'beeflow:studio-app-data-move';

export type AppDataMoveDeps = {
    /** Does app data have a database of its own? */
    separate?: () => boolean;
    /** The engine this server runs ('pg' or 'sqlite'); only 'pg' has app schemas. */
    dialect?: string;
    /** Statements on the core database, outside a transaction. */
    coreRun?: Run;
    /** The core database's pool: the lock, and the connections of the moves. */
    corePool?: LockPool;
    appClient?: () => Promise<TxClient>;
    appRun?: Run;
    /** Resolves when the tables the pass reads exist. */
    ready?: () => Promise<unknown>;
    /** Resolves when the earlier move (SQLite to Postgres) has ended. */
    before?: Promise<unknown>;
    /** The engine facade: what it cached about an app is dropped after the app moved. */
    invalidate?: (appId: string) => unknown;
    sleep?: (ms: number) => Promise<void>;
    lockAttempts?: number;
    lockDelayMs?: number;
    followUpPasses?: number;
    followUpDelayMs?: number;
    log?: Log;
};

export type PassSummary = { total: number; moved: number; rows: number; leftoversDropped: number; failed: Array<{ id: string; error: string }>; ms: number };

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

function resolved(deps: AppDataMoveDeps) {
    const db = () => nodeRequire('../db') as { run: Run; pool: LockPool };
    const coreRun = deps.coreRun || ((sql: string, params?: unknown[]) => db().run(sql, params));
    const corePool = deps.corePool || db().pool;
    const move: MoveDeps = {
        coreClient: () => corePool.connect(),
        appClient: deps.appClient || getAppDataClient,
        chunkRows: envInt('STUDIO_APP_DATABASE_MOVE_CHUNK_ROWS', 2000, { min: 1 }),
    };
    const invalidate = deps.invalidate || ((appId: string) => (nodeRequire('../stores/studioAppDbStore') as { invalidate(id: string): unknown }).invalidate(appId));
    const log = deps.log || (nodeRequire('../telemetry/log') as Log);
    return { coreRun, corePool, move, invalidate, log };
}

/**
 * What is stored and logged of a failed move: the database's error code and the table it names,
 * never the database's own message, which can quote a value of a row.
 */
export function moveErrorText(e: unknown): string {
    const err = (e && typeof e === 'object' ? e : {}) as { code?: unknown; table?: unknown; name?: unknown };
    const code = typeof err.code === 'string' && err.code ? err.code : (typeof err.name === 'string' && err.name ? err.name : 'error');
    const table = typeof err.table === 'string' && err.table ? ` on table ${err.table}` : '';
    return `database error ${code}${table}`;
}

/** One pass over every app still in the core database, and every core copy an earlier pass left. */
export async function runMovePass(deps: AppDataMoveDeps = {}): Promise<PassSummary> {
    const { coreRun, move, invalidate, log } = resolved(deps);
    const started = Date.now();
    const summary: PassSummary = { total: 0, moved: 0, rows: 0, leftoversDropped: 0, failed: [], ms: 0 };
    for (const id of await leftoverCopies(coreRun)) {
        try {
            if (await dropCoreCopy(move, id)) summary.leftoversDropped += 1;
        } catch (e) {
            log.warn(`[AppDataDB] app ${id}: the old copy in the core database could not be dropped: ${moveErrorText(e)}`);
        }
    }
    const ids = await appsToMove(coreRun);
    summary.total = ids.length;
    for (const id of ids) {
        let result: AppMoveResult;
        try {
            result = await moveAppData(move, id);
        } catch (e) {
            const message = moveErrorText(e);
            summary.failed.push({ id, error: message });
            log.warn(`[AppDataDB] app ${id}: its data could not be moved to the app database and stays in the core database: ${message}`);
            await recordMoveError(coreRun, id, message).catch(() => undefined);
            continue;
        }
        if (result.status === 'moved') {
            summary.moved += 1;
            summary.rows += result.rows;
            await invalidate(id);
        }
    }
    summary.ms = Date.now() - started;
    return summary;
}

function report(log: Log, s: PassSummary): void {
    if (!s.total && !s.leftoversDropped) return;
    const line = `[AppDataDB] moved the data of ${s.moved} of ${s.total} App Studio apps to the app database (${s.rows} rows) in ${Math.round(s.ms / 100) / 10} s`
        + (s.leftoversDropped ? `; dropped ${s.leftoversDropped} old copies in the core database` : '')
        + (s.failed.length ? `; ${s.failed.length} FAILED and stay in the core database until the next start: ${s.failed.map((f) => f.id).join(', ')}` : '');
    if (s.failed.length) log.error(line);
    else log.info(line);
}

/** The pass under the named lock; `ran: false` when another replica held it as long as this one asked. */
export async function moveAppDataUnderLock(deps: AppDataMoveDeps = {}): Promise<{ ran: boolean; summary: PassSummary | null }> {
    const { coreRun, corePool, log } = resolved(deps);
    if (deps.ready) await deps.ready();
    else await (nodeRequire('../stores/studioAppStore') as { initDB(): Promise<unknown> }).initDB();
    const hasWork = (await appsToMove(coreRun)).length > 0 || (await leftoverCopies(coreRun)).length > 0;
    if (!hasWork) return { ran: false, summary: null };
    const { withNamedLock } = nodeRequire('../core/scheduling/namedLock') as {
        withNamedLock<T>(pool: LockPool, name: string, fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>;
    };
    const attempts = Math.max(1, deps.lockAttempts ?? 360);
    for (let attempt = 0; attempt < attempts; attempt++) {
        const out = await withNamedLock(corePool, LOCK_NAME, () => runMovePass(deps));
        if (out.ran) {
            report(log, out.value);
            return { ran: true, summary: out.value };
        }
        if (attempt === 0) log.info('[AppDataDB] another replica is moving App Studio data to the app database; waiting for it');
        if (attempt < attempts - 1) await (deps.sleep || defaultSleep)(deps.lockDelayMs ?? 5000);
    }
    log.warn('[AppDataDB] another replica still holds the lock of the move to the app database; this replica goes on without waiting longer');
    return { ran: false, summary: null };
}

/** Warn once at start when the app database's user has more rights than app data needs. */
async function checkRole(deps: AppDataMoveDeps, log: Log): Promise<void> {
    const line = roleWarningLine(await appDataRoleFacts(deps.appRun || runAppData));
    if (line) log.warn(line);
}

/**
 * The boot phase. Starts nothing unless app data has a database of its own on the Postgres engine.
 * Marks the server as moving in this tick, so no request and no job sees "nothing is moving"
 * between listen and the pass.
 */
export function startAppDataDatabase(deps: AppDataMoveDeps = {}): Promise<void> | null {
    const dialect = deps.dialect || (nodeRequire('../utils/engineFlag') as { getDialect(): string }).getDialect();
    if (dialect !== 'pg' || !(deps.separate || isSeparate)()) return null;
    const log = deps.log || (nodeRequire('../telemetry/log') as Log);
    // Taken ahead of this pass's own mark: what it waits for is the move from SQLite, not itself.
    const before = deps.before || whenStudioEngineSettled();
    const done = beginStudioEngineMigration();
    const work = before
        .then(() => checkRole(deps, log).catch(() => undefined))
        .then(() => moveAppDataUnderLock({ ...deps, log }))
        .then(() => undefined, (e: Error) => {
            log.error(`[AppDataDB] the move of App Studio data to the app database did not run: ${e.message}`);
        })
        .finally(done);
    return work.then(() => followUps(deps, log));
}

/** The phase as boot/startupTasks.js lists it: starts the work, answers nothing. */
export function startAppDataDatabasePhase(): void {
    if (startAppDataDatabase() === null) void checkAppsElsewhere();
}

/**
 * On a server without an app database: are there apps whose data moved to one? Then
 * STUDIO_APP_DATABASE_URL was taken away after a move (or this replica did not get it in the same
 * restart as the others), and the engine refuses those apps (data_elsewhere) instead of serving
 * them as empty. One error line says so.
 */
export async function checkAppsElsewhere(deps: Pick<AppDataMoveDeps, 'coreRun' | 'ready' | 'log'> = {}): Promise<number> {
    const { coreRun, log } = resolved(deps);
    try {
        if (deps.ready) await deps.ready();
        else await (nodeRequire('../stores/studioAppStore') as { initDB(): Promise<unknown> }).initDB();
        const { rows } = await coreRun(`SELECT count(*)::int AS n FROM studio_apps WHERE data_database = 'app'`);
        const n = Number(rows[0]?.n) || 0;
        if (n > 0) {
            log.error(`[AppDataDB] ${n} App Studio apps keep their data in the separate app database, and STUDIO_APP_DATABASE_URL is not set: they answer 503 until it is set again.`);
        }
        return n;
    } catch (e) {
        log.warn(`[AppDataDB] could not check for apps whose data is in the app database: ${(e as Error).message}`);
        return 0;
    }
}

/** Later looks for an app that landed in the core database after the pass. */
async function followUps(deps: AppDataMoveDeps, log: Log): Promise<void> {
    const passes = Math.max(0, deps.followUpPasses ?? 10);
    for (let i = 0; i < passes; i++) {
        await (deps.sleep || defaultSleep)(deps.followUpDelayMs ?? 60_000);
        await moveAppDataUnderLock({ ...deps, log, lockAttempts: 1 }).catch((e: Error) => {
            log.warn(`[AppDataDB] a later look for App Studio data to move to the app database failed: ${e.message}`);
        });
    }
}
