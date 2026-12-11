/**
 * The database App Studio keeps app data in: the `app_<id>` schemas of the Postgres engine
 * (stores/studioAppDbStore.js, stores/lib/pgAppEngine.js).
 *
 *   STUDIO_APP_DATABASE_URL  unset or empty, or naming the core database (the same host, port and
 *                            database name as CORE_DATABASE_URL): app data stays in the core
 *                            database and goes through its pool (db.js), exactly as before.
 *                            Another database: app data gets its own pool (STUDIO_APP_DB_POOL_MAX),
 *                            its own vacuum horizon and its own database user, one without rights
 *                            on the platform tables (docs/docs/self-hosting/env.md says how).
 *
 * Only app data lives there. Everything that says who may read it (studio_apps, the data model,
 * the members) stays in the core database, and the engine checks ownership against the core
 * database before every transaction on an app's schema. Each app row says where its data is
 * (studio_apps.data_database: `core` or `app`); the engine serves an app only from the database
 * its row names, and boot/startupAppDataDatabase.mts moves the schemas once when the setting is
 * new.
 *
 * The address is one of Bee Flow's own, so the socket fence of a saved app test lets it through
 * (utils/socketFence.mts allowOwnEndpoint), the way it lets the core database through.
 */

import { createRequire } from 'node:module';

import { allowOwnEndpoint } from '../utils/socketFence.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { TransactionRollback } = nodeRequire('../utils/txRollback') as { TransactionRollback: new (value: unknown) => object };
const { bestEffort } = nodeRequire('../utils/bestEffort') as { bestEffort: (where: string, err: unknown) => void };

export type QueryResult = { rows: Array<Record<string, unknown>>; rowCount?: number | null };
export type TxClient = { query: (sql: string, params?: unknown[]) => Promise<QueryResult>; release: () => void };
export type PoolLike = {
    query: (sql: string, params?: unknown[]) => Promise<QueryResult>;
    connect: () => Promise<TxClient>;
    end?: () => Promise<void>;
    on?: (event: string, fn: (err: Error) => void) => unknown;
};
/** Where an app's data is: the core database, or the separate app database. */
export type DataLocation = 'core' | 'app';

const DEFAULT_CORE_URL = 'postgresql://beeflow:beeflow@localhost:5432/beeflow_core';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

/** The configured address of the app database, trimmed; '' when none is set. */
export function appDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
    return String(env.STUDIO_APP_DATABASE_URL || '').trim();
}

type DbAddress = { host: string; port: number; database: string; user: string };

function addressOf(raw: string): DbAddress | null {
    try {
        const url = new URL(raw);
        const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
        return {
            host: LOOPBACK.has(host) ? 'localhost' : host,
            port: url.port ? Number(url.port) : 5432,
            database: decodeURIComponent(url.pathname.replace(/^\//, '')),
            user: decodeURIComponent(url.username || ''),
        };
    } catch {
        return null;
    }
}

/**
 * True when app data has a database of its own: STUDIO_APP_DATABASE_URL names a database other
 * than the core one. The same host, port and database name (whatever the user) is the core
 * database; an address that cannot be read counts as separate, so the server reports it as
 * unreachable instead of quietly writing app data into the core database.
 */
export function isSeparate(env: NodeJS.ProcessEnv = process.env): boolean {
    const raw = appDatabaseUrl(env);
    if (!raw) return false;
    const app = addressOf(raw);
    const core = addressOf(env.CORE_DATABASE_URL || DEFAULT_CORE_URL);
    if (!app || !core) return true;
    return !(app.host === core.host && app.port === core.port && app.database === core.database);
}

/**
 * Where this server keeps app data, and so where a new app's data goes. It is also the database the
 * engine serves (stores/lib/pgAppEnginePartsTx.js): an app whose row names the other one is refused,
 * so a server without the app database never serves a moved app from the core database.
 */
export function dataLocation(env: NodeJS.ProcessEnv = process.env): DataLocation {
    return isSeparate(env) ? 'app' : 'core';
}

/** The user names of the two addresses, for the check that the app database has its own user. */
export function databaseUsers(env: NodeJS.ProcessEnv = process.env): { core: string; app: string } {
    return {
        core: addressOf(env.CORE_DATABASE_URL || DEFAULT_CORE_URL)?.user || '',
        app: addressOf(appDatabaseUrl(env))?.user || '',
    };
}

// The saved-app-test world (utils/testWorld.mts) lets the app database through like the core one.
allowOwnEndpoint(() => (isSeparate() ? appDatabaseUrl() : undefined));

// ── The pool ────────────────────────────────────────────────────────────────

const state: { pool: PoolLike | null; testPool: PoolLike | null } = { pool: null, testPool: null };

function newPool(): PoolLike {
    const { Pool } = nodeRequire('pg') as { Pool: new (opts: Record<string, unknown>) => PoolLike };
    const pool = new Pool({
        connectionString: appDatabaseUrl(),
        max: envInt('STUDIO_APP_DB_POOL_MAX', 20, { min: 1 }),
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
        // The pool's own limits, as db.js: every app transaction sets the time-out of its kind on top.
        statement_timeout: 30000,
        idle_in_transaction_session_timeout: 60000,
        application_name: 'beeflow-server-app-data',
    });
    pool.on?.('error', (err: Error) => {
        (nodeRequire('../telemetry/log') as { error: (...a: unknown[]) => void }).error('[AppDataDB] Unexpected pool error:', err.message);
    });
    return pool;
}

/** The pool of the separate app database, made on first use; null when app data is in the core database. */
export function appDataPool(): PoolLike | null {
    if (state.testPool) return state.testPool;
    if (!isSeparate()) return null;
    state.pool ??= newPool();
    return state.pool;
}

function corePool(): PoolLike {
    return (nodeRequire('../db') as { pool: PoolLike }).pool;
}

/** A client for one transaction on app data: the separate database's pool, else the core one. */
export async function getAppDataClient(): Promise<TxClient> {
    return (appDataPool() || corePool()).connect();
}

const NO_IDLE_LIMIT = "SELECT set_config('idle_in_transaction_session_timeout', '0', true)";

/** One statement on the database app data is in (outside any app transaction). */
export async function runAppData(sql: string, params: unknown[] = []): Promise<QueryResult> {
    return (appDataPool() || corePool()).query(sql, params);
}

/**
 * `fn` with a transaction on the separate app database, committed when `fn` returns and rolled
 * back when it throws; with app data in the core database, `fn(null)` and nothing else. A caller
 * that also holds a core transaction calls this inside it, so the app database commits right
 * before the core one: a failure between the two leaves the schema one step ahead of the model,
 * which a tolerant replay of the next save repairs, never a model that names a missing column.
 *
 * `alongside` is that core transaction's client. Each of the two idles while the other works (the
 * core one holds its row lock while the plan runs here; this one waits while the core one waits on
 * the lock of another save), and both pools end a transaction that idles 60 s (db.js, the pool
 * below): that would fail every migration that takes longer. So both transactions run without
 * that limit, until their own end; statement time-outs stay as they are.
 */
export async function withAppDataTransaction<T>(
    fn: (client: TxClient | null) => Promise<T>,
    alongside?: { query: (sql: string) => Promise<unknown> } | null,
): Promise<T> {
    const pool = appDataPool();
    if (!pool) return fn(null);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (alongside) {
            await alongside.query(NO_IDLE_LIMIT);
            await client.query(NO_IDLE_LIMIT);
        }
        const result = await fn(client);
        // `return rollback(v)` of the caller's core transaction rolls this one back too, and the
        // marker goes up as it is, so the core transaction still sees it.
        await client.query(result instanceof TransactionRollback ? 'ROLLBACK' : 'COMMIT');
        return result;
    } catch (e) {
        try { await client.query('ROLLBACK'); } catch (err) { bestEffort('stores/appDataDb:withAppDataTransaction', err); }
        throw e;
    } finally {
        client.release();
    }
}

// ── Readiness ───────────────────────────────────────────────────────────────

const HEALTHY_TTL_MS = 30_000;
const FAILURE_TTL_MS = 2_000;
const probe: { at: number; ok: boolean; pending: Promise<boolean> | null } = { at: 0, ok: false, pending: null };

/**
 * Does the app database answer? Always true with app data in the core database (the readiness
 * probe asks the core database itself). A healthy answer is kept 30 s and a failure 2 s, so a
 * poller cannot hammer the database and a database that comes back is seen at once.
 */
export async function appDatabaseReachable(now: () => number = Date.now): Promise<boolean> {
    const pool = appDataPool();
    if (!pool) return true;
    const age = now() - probe.at;
    if (probe.at && age < (probe.ok ? HEALTHY_TTL_MS : FAILURE_TTL_MS)) return probe.ok;
    probe.pending ??= pool.query('SELECT 1 AS ok').then(() => true, () => false).then((ok) => {
        probe.at = now();
        probe.ok = ok;
        probe.pending = null;
        return ok;
    });
    return probe.pending;
}

// ── The cloud rule for model tables ─────────────────────────────────────────

/**
 * May model tables be turned on (with STUDIO_WH_ENABLED)? In the cloud only when app data has its
 * own database and every app's data has moved there; on a self-hosted server always (a separate
 * database is optional there, with the warning of the admin's status above 20 GB).
 */
export function modelTablesAllowed(
    { cloud, moved }: { cloud?: boolean; moved: boolean },
    env: NodeJS.ProcessEnv = process.env,
): boolean {
    const isCloud = cloud ?? (env.DEPLOYMENT_MODE || 'cloud') === 'cloud';
    if (!isCloud) return true;
    return isSeparate(env) && moved;
}

// ── Shutdown and tests ──────────────────────────────────────────────────────

/** Close the app database's pool (shutdown). Nothing to do with app data in the core database. */
export async function closeAppDataPool(): Promise<void> {
    const pool = state.pool;
    state.pool = null;
    if (pool?.end) await pool.end();
}

/** Test-only: answer the app database from `pool` (a PGlite stand-in), or back to the real one with null. */
export function _setAppDataPoolForTests(pool: PoolLike | null): void {
    state.testPool = pool;
    probe.at = 0;
    probe.pending = null;
}
