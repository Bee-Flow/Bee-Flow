/**
 * A DATABASE SOURCE: the rows of one table or view of a database the owner connected, read page by
 * page into a raw table (loadRun.mts reads it like any source, through sourceReaders.mts).
 *
 * THE QUERY IS BUILT HERE and nowhere else: from the relation and the columns the owner chose in
 * the wizard (the source's `database` block), the key and the cursor of its `load` block, and the
 * cursor value of the last finished run. Every name is quoted for the engine's dialect (a double
 * quote inside a name is doubled), every value is bound, the number of rows is a number this module
 * writes. No text of a person or of the assistant ever becomes part of a statement; there is no
 * free SQL in a source. The statement runs in a READ ONLY transaction with a statement time-out,
 * through a host the shared outbound guard checked (integrations/databaseHost.mts), and an answer is
 * limited in rows and bytes (integrations/postgresSourceClient.mts).
 *
 * THE CONNECTION is a saved connection of the app's owner: a PostgreSQL connection is a named
 * connection of the connection store (the same vault as every other connection, sealed with the
 * organisation's key); a Firebird source reads with the owner's Firebird connection of Settings →
 * Connections. The source names the connection, never a credential, and nothing of a credential
 * reaches a log, an answer, a run log or an error (every failure is a sentence of ours).
 *
 * A DATE OR TIMESTAMP is read in the zone of the source (`load.cursor.timezone`, UTC without one)
 * and written as an ISO text; a `date` stays its text. The cursor of an incremental load is bound
 * as a value, with the overlap the load block asks for.
 *
 * PAGES are read by position (LIMIT/OFFSET) over a total order (the cursor, then the key), one more
 * row than a page asks, to know whether there is a next one: STUDIO_WH_DB_PAGE_ROWS rows (default 5000).
 */

import { createRequire } from 'node:module';

import type { FirebirdCreds } from '../../core/sourceDatabases/firebirdPort.mts';
import { isoOfNaive } from './timeZones.mts';
export { isoOfNaive } from './timeZones.mts';
import { databaseConfigOf, type DatabaseConfig } from './databaseSourceRules.mts';
import { sameHost } from './databasePin.mts';
import type { LoadApp, SourcePage, SourceReader } from './loadRun.mts';
import { renamedOf, uniqueKeys } from './sourceKeys.mts';
import { DatabaseReadError, NaiveTimestamp, readPostgres, statementTimeoutMs, type PostgresCreds, type ReadResult } from '../../core/sourceDatabases/postgresSourceClient.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Rows one page reads (STUDIO_WH_DB_PAGE_ROWS, default 5000; 0 would be no page at all, so the least is 1). */
export function databasePageRows(): number {
    return envInt('STUDIO_WH_DB_PAGE_ROWS', 5000, { min: 1 });
}

export type { FirebirdCreds } from '../../core/sourceDatabases/firebirdPort.mts';
type Reads = {
    postgres(creds: PostgresCreds, sql: string, values: unknown[], o: { maxRows: number; timeZone: string }): Promise<ReadResult>;
    firebird(creds: FirebirdCreds, sql: string, values: unknown[], o: { maxRows: number }): Promise<ReadResult>;
};
export interface DatabaseDeps extends Reads {
    /** The owner's saved PostgreSQL connection by id, or null (not theirs, revoked, or gone). */
    postgresCreds(ownerId: string, connectionId: string): Promise<PostgresCreds | null>;
    /** The owner's Firebird connection, or null. */
    firebirdCreds(ownerId: string, connectionId?: string): Promise<FirebirdCreds | null>;
    /** The host a source was confirmed with (sourceState.mts), or null. */
    confirmedHost(appId: string, sourceId: string): Promise<string | null>;
}

// ── The query ───────────────────────────────────────────────────────────────────────────────

/** A name as a quoted identifier of the dialect: a double quote inside it is doubled. */
export const quoteIdentifier = (name: string): string => `"${name.replace(/"/g, '""')}"`;

export type Built = { sql: string; values: unknown[] };
export type BuildInput = { config: DatabaseConfig; keyColumns: readonly string[]; cursorColumn: string | null; cursorKind: string | null; since: string | null; offset: number; limit: number };

const relationOf = (c: DatabaseConfig): string => (c.schema ? `${quoteIdentifier(c.schema)}.${quoteIdentifier(c.relation)}` : quoteIdentifier(c.relation));
const integer = (n: number): number => Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));

/** The statement of one page, and the values it binds. */
export function buildSelect(i: BuildInput): Built {
    const columns = i.config.columns.map(quoteIdentifier).join(', ');
    const where = i.cursorColumn && i.since !== null ? ` WHERE ${quoteIdentifier(i.cursorColumn)} >= ${i.config.engine === 'postgres' ? `$1::${castOf(i.cursorKind)}` : '?'}` : '';
    const values: unknown[] = where ? [i.config.engine === 'firebird' ? firebirdValue(i.since as string, i.cursorKind) : i.since] : [];
    const order = [...(i.cursorColumn ? [i.cursorColumn] : []), ...i.keyColumns.filter((k) => k !== i.cursorColumn)].map(quoteIdentifier);
    const orderBy = order.length ? ` ORDER BY ${order.join(', ')}` : '';
    if (i.config.engine === 'postgres') {
        return { sql: `SELECT ${columns} FROM ${relationOf(i.config)}${where}${orderBy} LIMIT ${integer(i.limit)} OFFSET ${integer(i.offset)}`, values };
    }
    return { sql: `SELECT FIRST ${integer(i.limit)} SKIP ${integer(i.offset)} ${columns} FROM ${relationOf(i.config)}${where}${orderBy}`, values };
}

function castOf(kind: string | null): string {
    return kind === 'timestamp' ? 'timestamptz' : kind === 'number' ? 'numeric' : 'text';
}
function firebirdValue(since: string, kind: string | null): unknown {
    if (kind === 'timestamp') return new Date(since);
    return kind === 'number' ? Number(since) : since;
}

// ── The rows ────────────────────────────────────────────────────────────────────────────────

/** A value of the database as the source row holds it: ISO text for times, text for big numbers, nothing for bytes. */
export function plainValue(v: unknown, zone: string): unknown {
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
    if (v instanceof NaiveTimestamp) return isoOfNaive(v.text, zone);
    if (typeof v === 'bigint') return String(v);
    if (v instanceof Uint8Array) return null;
    return v;
}

/** The rows of an answer under the keys of the raw table (sourceKeys.mts), in the order of `columns`. */
export function sourceRows(rows: readonly Obj[], columns: readonly string[], zone: string): Obj[] {
    const keys = uniqueKeys(columns);
    return rows.map((row) => {
        const out: Obj = {};
        columns.forEach((c, i) => { out[keys[i]] = plainValue(row[c], zone); });
        return out;
    });
}

/** The columns of the source that a load's key and cursor name (they are the raw table's keys). */
export function columnsOf(config: DatabaseConfig, load: Obj): { keyColumns: string[]; cursorColumn: string | null; cursorKind: string | null; zone: string } | { missing: string[] } {
    const keys = uniqueKeys(config.columns);
    const columnOf = (key: string): string | null => { const i = keys.indexOf(key); return i < 0 ? null : config.columns[i]; };
    const wanted = Array.isArray(load.key) ? load.key.map(String) : [];
    const keyColumns = wanted.map(columnOf);
    const cursor = isObject(load.cursor) ? load.cursor : null;
    const cursorColumn = cursor ? columnOf(String(cursor.field)) : null;
    // The wizard's first look names a placeholder key ("probe") before the owner chose one.
    const probing = wanted.length === 1 && wanted[0] === 'probe';
    const missing = [...(probing ? [] : wanted.filter((_k, i) => keyColumns[i] === null)), ...(cursor && !cursorColumn ? [String(cursor.field)] : [])];
    if (missing.length) return { missing };
    return {
        keyColumns: keyColumns.filter((k): k is string => k !== null), cursorColumn, cursorKind: cursor ? String(cursor.kind) : null,
        zone: cursor && typeof cursor.timezone === 'string' ? cursor.timezone : 'UTC',
    };
}

/** The columns the reader renamed because the raw table keeps their name for itself (for the wizard's note). */
export function renamedColumns(config: DatabaseConfig): Array<{ from: string; to: string }> {
    return renamedOf(config.columns, uniqueKeys(config.columns));
}

// ── The reader ──────────────────────────────────────────────────────────────────────────────

/**
 * Reads the database page by page. `app.userId` is the owner: the connection is theirs. A LOAD
 * (`forLoad`) reads only while the connection points at the host the source was confirmed with
 * (`connection_moved` otherwise); an inspection or a trial of the owner reads where the model's host
 * says, when it names one.
 */
export function databaseSourceReader(connector: Obj, app: LoadApp, load: Obj, deps: DatabaseDeps = realDatabaseDeps(), o: { forLoad?: boolean } = {}): SourceReader {
    const config = databaseConfigOf(connector);
    return async (page, since): Promise<SourcePage> => {
        if (!config || !config.columns.length) throw new DatabaseReadError('database_incomplete', 'This source does not say which table and columns to read.');
        const cols = columnsOf(config, load);
        if ('missing' in cols) throw new DatabaseReadError('database_columns_missing', `The load's key or change column ${cols.missing.join(', ')} is not among the columns of this source.`);
        const limit = databasePageRows();
        const offset = page && /^\d{1,12}$/.test(page) ? Number(page) : 0;
        const built = buildSelect({ config, keyColumns: cols.keyColumns, cursorColumn: cols.cursorColumn, cursorKind: cols.cursorKind, since, offset, limit: limit + 1 });
        const out = await readWith(config, { ownerId: app.userId, built, maxRows: limit + 1, zone: cols.zone, host: await pinOf(config, o.forLoad ? () => deps.confirmedHost(app.id, String(connector.id)) : null) }, deps);
        const more = out.rows.length > limit;
        const rows = sourceRows(more ? out.rows.slice(0, limit) : out.rows, config.columns, cols.zone);
        const renamed = renamedColumns(config);
        return { rows, next: more ? String(offset + limit) : null, ...(renamed.length ? { renamed } : {}) };
    };
}

/** The host a read must find: the confirmed one for a load, else the model's when it names one (null: nothing to compare). */
async function pinOf(config: DatabaseConfig, confirmed: (() => Promise<string | null>) | null): Promise<{ pinned: string | null } | null> {
    if (confirmed) return { pinned: await confirmed() };
    return config.server ? { pinned: config.server } : null;
}

/** Refuses a connection that points at another host than the pinned one (`host` null: nothing pinned to compare). */
function assertSameHost(actual: string, host: { pinned: string | null } | null): void {
    if (host && !sameHost(actual, host.pinned)) {
        throw new DatabaseReadError('connection_moved', 'The saved connection of this source points at another server than the one you confirmed. Save the source again and confirm it to read from that server.');
    }
}

async function readWith(config: DatabaseConfig, q: { ownerId: string; built: Built; maxRows: number; zone: string; host: { pinned: string | null } | null }, deps: DatabaseDeps): Promise<ReadResult> {
    const { ownerId, built, maxRows, zone } = q;
    if (config.engine === 'postgres') {
        const creds = config.connection ? await deps.postgresCreds(ownerId, config.connection) : null;
        if (!creds) throw new DatabaseReadError('connection_unavailable', 'The saved database connection of this source is not available: connect the database again.');
        assertSameHost(creds.host, q.host);
        return deps.postgres(creds, built.sql, built.values, { maxRows, timeZone: zone });
    }
    const creds = await deps.firebirdCreds(ownerId, config.connection);
    if (!creds) throw new DatabaseReadError('connection_unavailable', 'The Firebird connection is not set: add it in Settings → Connections.');
    assertSameHost(creds.host, q.host);
    return deps.firebird(creds, built.sql, built.values, { maxRows });
}

// ── The real dependencies ───────────────────────────────────────────────────────────────────

export function realDatabaseDeps(): DatabaseDeps {
    const firebird = () => (nodeRequire('../../core/sourceDatabases/firebirdPort.mts') as typeof import('../../core/sourceDatabases/firebirdPort.mts')).firebirdPort();
    return {
        postgresCreds: async (ownerId, connectionId) => (nodeRequire('./databaseConnections.mts') as typeof import('./databaseConnections.mts')).postgresCredsOf(ownerId, connectionId),
        firebirdCreds: async (ownerId, connectionId) => (nodeRequire('./databaseConnections.mts') as typeof import('./databaseConnections.mts')).firebirdCredsOf(ownerId, connectionId),
        confirmedHost: async (appId, sourceId) => (await (nodeRequire('./sourceState.mts') as typeof import('./sourceState.mts')).sourceStates().statesOf(appId)).get(sourceId)?.confirmedHost ?? null,
        postgres: (creds, sql, values, o) => readPostgres(creds, sql, values, o),
        firebird: async (creds, sql, values, o) => {
            const out = await firebird().read(creds, sql, values, { limit: o.maxRows, timeoutMs: statementTimeoutMs() });
            return { rows: out.rows, truncated: out.truncated };
        },
    };
}
