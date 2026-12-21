/**
 * The limits both App Studio data engines (pgAppEngine.js, sqliteBlobEngine.js) hold every caller
 * to. One place, so a caller that splits its work (the derive backfill, the keyed upsert) splits by
 * the number the engines enforce instead of a copy of it.
 *
 * The row caps and the statement time-outs are settings (docs/docs/self-hosting/env.md), read fresh
 * on every call so a test or an operator change needs no restart; 0 means unlimited for each.
 */

import { envCap } from '../../utils/envNumber.mts';

type Env = Record<string, string | undefined>;

/** Statements one `batch()` (one transaction) takes at most; more is refused with an error. */
export const MAX_BATCH_STATEMENTS = 500;

/** The common migration contract, before either engine opens a write handle. */
export function migrationStamp(ddl: string[], target?: number | null): number | null {
    if (!Array.isArray(ddl)) throw Error('applyMigration requires an array of DDL strings');
    if (ddl.length > 500) throw Error('applyMigration supports at most 500 statements per call');
    return typeof target === 'number' && Number.isInteger(target) && target >= 0 ? target : null;
}

/**
 * Rows one statement hands back in an engine that sets no cap of its own: the webpage databases and
 * the automation datatables, whose raw reads go to the model and to published pages. Only App Studio
 * passes `engineRowCap` below.
 */
export const DEFAULT_STATEMENT_ROW_CAP = 10_000;

/** 0 in a cap means no cap. */
function capOrUnlimited(n: number): number {
    return n === 0 ? Infinity : n;
}

/** Rows one screen read (a list page, an aggregate) returns at most. `STUDIO_APP_MAX_RESULT_ROWS`, 0 = unlimited. */
export function resultRowCap(env: Env = process.env): number {
    return capOrUnlimited(envCap('STUDIO_APP_MAX_RESULT_ROWS', 10_000, env));
}

/** Rows one export (the generate_file step) writes at most. `STUDIO_APP_EXPORT_MAX_ROWS`, 0 = unlimited. */
export function exportRowCap(env: Env = process.env): number {
    return capOrUnlimited(envCap('STUDIO_APP_EXPORT_MAX_ROWS', 100_000, env));
}

/**
 * Rows one engine statement hands back at most: the larger of the two caps above, plus the one probe
 * row a list page reads past its limit to know there is a next page. The engines' own safety net:
 * the compiler already puts a LIMIT on every read it builds.
 */
export function engineRowCap(env: Env = process.env): number {
    return Math.max(resultRowCap(env), exportRowCap(env)) + 1;
}

/**
 * What one app transaction does, and so which statement time-out it runs under:
 *
 *   read     a screen, step or tool read                  STUDIO_APP_READ_STATEMENT_TIMEOUT_MS   30000
 *   measure  a measure query                              STUDIO_MEASURE_STATEMENT_TIMEOUT_MS    15000
 *   preview  the first rows of a step in the query editor  STUDIO_QUERY_PREVIEW_MS                5000
 *   load     loading and refreshing a table in bulk       STUDIO_WH_STATEMENT_TIMEOUT_MS        120000
 *   write    a record write, a migration                  the database pool's own time-out
 *
 * 0 is unlimited (Postgres reads `statement_timeout = 0` as no time-out).
 */
export type AppTxKind = 'read' | 'measure' | 'preview' | 'load' | 'write';

const KIND_TIMEOUTS: Readonly<Record<Exclude<AppTxKind, 'write'>, readonly [string, number]>> = Object.freeze({
    read: ['STUDIO_APP_READ_STATEMENT_TIMEOUT_MS', 30_000],
    measure: ['STUDIO_MEASURE_STATEMENT_TIMEOUT_MS', 15_000],
    preview: ['STUDIO_QUERY_PREVIEW_MS', 5_000],
    load: ['STUDIO_WH_STATEMENT_TIMEOUT_MS', 120_000],
});

/** Whether `kind` is one of the transaction kinds above. */
export function isAppTxKind(kind: unknown): kind is AppTxKind {
    return kind === 'write' || (typeof kind === 'string' && Object.hasOwn(KIND_TIMEOUTS, kind));
}

/**
 * The statement time-out in milliseconds of a transaction of this kind (0 = none), or null for a
 * kind that keeps the pool's own time-out (`write`).
 */
export function statementTimeoutMs(kind: AppTxKind, env: Env = process.env): number | null {
    if (kind === 'write') return null;
    const [name, fallback] = KIND_TIMEOUTS[kind];
    return envCap(name, fallback, env);
}
