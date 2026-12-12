/**
 * Where app data is and how that stands, for the platform admin
 * (GET /api/admin/app-data-database, routes/admin/appDataDatabase.mts) and the start of the server:
 *
 *   - separate, reachable: does app data have a database of its own (STUDIO_APP_DATABASE_URL), and
 *     does it answer;
 *   - the apps per database, the ones whose move failed, and whether a move is running;
 *   - the warehouse data still in the core database, and the warning above
 *     STUDIO_APP_DATABASE_WARN_BYTES (20 GB; 0 = no warning): loads and refreshes there share the
 *     pool and the vacuum horizon with chat and sign-in;
 *   - the database user of the app database: one without rights on the platform tables, so not a
 *     superuser and not the user of the core database (appDataRoleSql makes one);
 *   - whether model tables may be turned on (the cloud needs the separate database, every app moved).
 *
 * Counts and settings only: no app, organisation or address is named.
 */

import { createRequire } from 'node:module';

import { appDataPool, appDatabaseReachable, databaseUsers, isSeparate, modelTablesAllowed } from './appDataDb.mts';
import type { QueryResult } from './appDataDb.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { fallback } = nodeRequire('../utils/bestEffort') as { fallback: <T>(where: string, e: unknown, v: T) => T };

const GIB = 1024 * 1024 * 1024;
type Run = (sql: string, params?: unknown[]) => Promise<QueryResult>;

/** The warehouse bytes in the core database above which the admin is warned; 0 = never. */
export function warnBytes(): number {
    return envInt('STUDIO_APP_DATABASE_WARN_BYTES', 20 * GIB, { min: 0 });
}

export type RoleFacts = { superuser: boolean; sameUserAsCore: boolean };
export type AppDataStatus = {
    separate: boolean;
    reachable: boolean;
    moving: boolean;
    apps: { core: number; app: number; failed: number };
    warehouseBytesOnCore: number;
    warnBytes: number;
    warn: boolean;
    role: RoleFacts | null;
    roleWarning: boolean;
    modelTablesAllowed: boolean;
};

export type StatusDeps = {
    coreRun?: Run;
    appRun?: Run | null;
    moving?: () => boolean;
    reachable?: () => Promise<boolean>;
};

/** The warehouse bytes of the apps whose data is in the core database (the stored per-app figure). */
export async function warehouseBytesOnCore(run: Run): Promise<number> {
    try {
        const { rows } = await run(
            `SELECT COALESCE(SUM(u.bytes), 0)::bigint AS b FROM studio_app_wh_usage u
               JOIN studio_apps a ON a.id = u.app_id WHERE a.data_database = 'core'`);
        return Number(rows[0]?.b) || 0;
    } catch (e) {
        // A server whose warehouse never started has no usage table: nothing is there.
        return fallback('stores/appDataDbStatus:warehouseBytesOnCore', e, 0);
    }
}

async function appCounts(run: Run): Promise<AppDataStatus['apps']> {
    const { rows } = await run(
        `SELECT COUNT(*) FILTER (WHERE data_database = 'core')::int AS core, COUNT(*) FILTER (WHERE data_database = 'app')::int AS app,
                COUNT(*) FILTER (WHERE data_database = 'core' AND data_move_error IS NOT NULL)::int AS failed
           FROM studio_apps WHERE engine = 'pg' AND twin_of IS NULL`);
    const r = rows[0] || {};
    return { core: Number(r.core) || 0, app: Number(r.app) || 0, failed: Number(r.failed) || 0 };
}

/** The facts of the app database's user that matter for its rights; null when it does not answer. */
export async function appDataRoleFacts(appRun: Run, env: NodeJS.ProcessEnv = process.env): Promise<RoleFacts | null> {
    try {
        const { rows } = await appRun('SELECT rolsuper, rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = current_user');
        const users = databaseUsers(env);
        return {
            superuser: rows[0]?.rolsuper === true || rows[0]?.rolbypassrls === true,
            sameUserAsCore: !!users.app && users.app === users.core,
        };
    } catch (e) {
        return fallback('stores/appDataDbStatus:appDataRoleFacts', e, null);
    }
}

/** The line for the log at start when the app database's user has more rights than app data needs, or null. */
export function roleWarningLine(role: RoleFacts | null): string | null {
    if (!role || (!role.superuser && !role.sameUserAsCore)) return null;
    const why = role.superuser ? 'is a superuser' : 'is the user of the core database';
    return `[AppDataDB] the user of STUDIO_APP_DATABASE_URL ${why}: give the app database a user of its own without rights on the platform tables (docs/docs/self-hosting/env.md, STUDIO_APP_DATABASE_URL).`;
}

function defaultMoving(): boolean {
    return (nodeRequire('../utils/studioEngineMigrationState.mts') as { isStudioEngineMigrating(): boolean }).isStudioEngineMigrating();
}

/** The whole status (see the header). */
export async function appDataDatabaseStatus(deps: StatusDeps = {}): Promise<AppDataStatus> {
    const coreRun = deps.coreRun || (nodeRequire('../db') as { run: Run }).run;
    const separate = isSeparate();
    const pool = appDataPool();
    const appRun = deps.appRun !== undefined ? deps.appRun : (pool ? (sql: string, params?: unknown[]) => pool.query(sql, params) : null);
    const reachable = await (deps.reachable || appDatabaseReachable)();
    const apps = await appCounts(coreRun);
    const bytes = await warehouseBytesOnCore(coreRun);
    const limit = warnBytes();
    const role = separate && appRun && reachable ? await appDataRoleFacts(appRun) : null;
    return {
        separate,
        reachable,
        moving: (deps.moving || defaultMoving)(),
        apps,
        warehouseBytesOnCore: bytes,
        warnBytes: limit,
        warn: limit > 0 && bytes > limit,
        role,
        roleWarning: roleWarningLine(role) !== null,
        modelTablesAllowed: modelTablesAllowed({ moved: separate && apps.core === 0 }),
    };
}
