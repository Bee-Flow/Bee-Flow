/**
 * Reads a PostgreSQL database for a database source (appStudio/warehouse/databaseSource.mts).
 *
 * One connection per call: connect (to the address the host check returned, so the connection goes
 * where the check looked; TLS still names the host), open a READ ONLY transaction, set the
 * statement time-out, run ONE statement the server built, close (always, in a finally). Nothing is
 * pooled or kept, so no credential or connection outlives the call. The session itself is read only
 * (`default_transaction_read_only`), so even a statement that slipped past would not write.
 *
 * Limits on every read: a connect time-out, a statement time-out (STUDIO_WH_DB_STATEMENT_TIMEOUT_MS,
 * default 120000), rows per statement (the caller's LIMIT; this module stops at `maxRows`) and
 * bytes per answer (STUDIO_WH_DB_MAX_BYTES, default 128 MiB; 0 = unlimited).
 *
 * The password never appears in a result, an error or a log line: every failure is a sentence of
 * ours with a code (`DatabaseReadError`), never the driver's text.
 */

import { createRequire } from 'node:module';
import { assertDatabaseHost, DatabaseHostError } from './databaseHost.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

export type PostgresCreds = { host: string; port: number; database: string; user: string; password: string; sslmode: 'disable' | 'require' | 'verify-full' };
export type ReadOptions = { maxRows?: number; timeZone?: string; timeoutMs?: number };
export type ReadResult = { rows: Record<string, unknown>[]; truncated: boolean };

/** A failed read, as a code and a sentence that never quotes the driver or the password. */
export class DatabaseReadError extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
        super(message);
        this.name = 'DatabaseReadError';
        this.code = code;
    }
}

const CONNECT_TIMEOUT_MS = 10_000;
const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'EPIPE']);

/** The statement time-out of a read (STUDIO_WH_DB_STATEMENT_TIMEOUT_MS, default 120000; 0: none). */
export function statementTimeoutMs(): number {
    return envInt('STUDIO_WH_DB_STATEMENT_TIMEOUT_MS', 120_000, { min: 0 });
}
/** The most bytes one read may bring (STUDIO_WH_DB_MAX_BYTES, default 128 MiB; 0: no limit). */
export function maxReadBytes(): number {
    return envInt('STUDIO_WH_DB_MAX_BYTES', 128 * 1024 * 1024, { min: 0 });
}

type PgClient = {
    connect(): Promise<void>;
    query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
    end(): Promise<void>;
    on(event: string, fn: (err: unknown) => void): void;
};
type PgModule = { Client: new (config: Record<string, unknown>) => PgClient; types: { getTypeParser: (oid: number, format?: string) => (text: string) => unknown } };

/**
 * A `timestamp` (without a time zone) as the database wrote it. Which instant it is depends on the
 * zone the source writes in, which only the source's owner knows (the cursor's `timezone`), so the
 * driver does not guess it in the zone of this server: the reader converts it (databaseSource.mts).
 */
export class NaiveTimestamp {
    readonly text: string;
    constructor(text: string) { this.text = text; }
    toJSON(): string { return this.text; }
}
const OID_DATE = 1082;
const OID_TIMESTAMP = 1114;

let injectedDriver: PgModule | null = null;
const driver = (): PgModule => injectedDriver ?? (nodeRequire('pg') as PgModule);
/** Test seam: replace the driver (null restores the real one). */
export function _setPostgresDriverForTests(d: unknown): void {
    injectedDriver = d as PgModule | null;
}

const LOGIN: [string, string] = ['login_failed', 'Login to the database failed: wrong user name or password.'];
const UNREADABLE: [string, string] = ['relation_unreadable', 'The table or view, or one of its columns, does not exist or may not be read with this account.'];
/** The sentence of ours for the codes the driver gives (never its own text). */
const BY_DRIVER_CODE: Readonly<Record<string, [string, string]>> = Object.freeze({
    '28P01': LOGIN, '28000': LOGIN, '42P01': UNREADABLE, '42703': UNREADABLE, '42501': UNREADABLE,
    '3D000': ['database_not_found', 'The database does not exist on this server.'],
    '57014': ['statement_timeout', 'The database took too long to answer.'],
});

/** The sentence of a failure, by its code. */
function failureOf(err: unknown, connecting: boolean): DatabaseReadError {
    if (err instanceof DatabaseReadError || err instanceof DatabaseHostError) return new DatabaseReadError((err as DatabaseHostError).code ?? 'read_failed', err.message);
    const e = err as { code?: unknown } | null;
    const code = typeof e?.code === 'string' ? e.code : '';
    const known = BY_DRIVER_CODE[code];
    if (known) return new DatabaseReadError(known[0], known[1]);
    if (NETWORK_CODES.has(code) || (connecting && /timeout/i.test(String((err as Error)?.message)))) return new DatabaseReadError('connect_failed', 'Could not connect to the database. Check the server, port and database name.');
    return new DatabaseReadError('read_failed', connecting ? 'Could not connect to the database.' : 'The database refused the read.');
}

/** A text as a SQL string literal (only for the time zone name, which is checked first). */
const zoneLiteral = (zone: string): string => `'${zone.replace(/'/g, "''")}'`;
const ZONE_OK = /^[A-Za-z0-9_+\-/]{1,64}$/;

/**
 * Run one statement the server built, in a read-only transaction, with the host checked and the
 * limits applied. `values` are bound, never spliced.
 */
export async function readPostgres(creds: PostgresCreds, sql: string, values: unknown[] = [], options: ReadOptions = {}): Promise<ReadResult> {
    const address = await assertDatabaseHost(creds.host, creds.port, creds.database).catch((e: unknown) => { throw failureOf(e, true); });
    const pg = driver();
    const timeout = options.timeoutMs ?? statementTimeoutMs();
    const zone = options.timeZone && ZONE_OK.test(options.timeZone) ? options.timeZone : 'UTC';
    const client = new pg.Client({
        host: address, port: creds.port, database: creds.database, user: creds.user, password: creds.password,
        ssl: creds.sslmode === 'disable' ? false : { servername: creds.host, rejectUnauthorized: creds.sslmode === 'verify-full' },
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        ...(timeout > 0 ? { statement_timeout: timeout, query_timeout: timeout + 5000 } : {}),
        options: '-c default_transaction_read_only=on',
        application_name: 'beeflow-source',
        // A date is its text, a timestamp without a zone a NaiveTimestamp: neither is read in this server's zone.
        types: { getTypeParser: (oid: number, format?: string) => (oid === OID_DATE ? (t: string) => t : oid === OID_TIMESTAMP ? (t: string) => new NaiveTimestamp(t) : pg.types.getTypeParser(oid, format)) },
    });
    client.on('error', () => undefined);
    let connecting = true;
    try {
        await client.connect();
        connecting = false;
        await client.query('BEGIN READ ONLY');
        await client.query(`SET LOCAL TIME ZONE ${zoneLiteral(zone)}`);
        if (timeout > 0) await client.query(`SET LOCAL statement_timeout = ${Math.floor(timeout)}`);
        const out = await client.query(sql, values);
        const maxRows = options.maxRows ?? Infinity;
        const truncated = out.rows.length > maxRows;
        const rows = truncated ? out.rows.slice(0, maxRows) : out.rows;
        const limit = maxReadBytes();
        if (limit > 0 && JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? String(v) : v)).length > limit) {
            throw new DatabaseReadError('read_too_large', 'The database answered with more data than one read may bring. Choose fewer columns or lower the rows per read.');
        }
        return { rows, truncated };
    } catch (e) {
        throw failureOf(e, connecting);
    } finally {
        await client.query('ROLLBACK').catch(() => undefined);
        await client.end().catch(() => undefined);
    }
}
