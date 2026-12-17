// Shared identity rules for choosing a database and budgeting the pools that connect to it.
export const DEFAULT_CORE_URL = 'postgresql://beeflow:beeflow@localhost:5432/beeflow_core';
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

/** The user names of the two addresses, for the check that the app database has its own user. */
export function databaseUsers(env: NodeJS.ProcessEnv = process.env): { core: string; app: string } {
    return {
        core: addressOf(env.CORE_DATABASE_URL || DEFAULT_CORE_URL)?.user || '',
        app: addressOf(appDatabaseUrl(env))?.user || '',
    };
}
