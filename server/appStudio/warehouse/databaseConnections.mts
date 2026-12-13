/**
 * The saved database connections of an app's owner, for database sources (databaseSource.mts).
 *
 * Named accounts use the encrypted connections store, without mirroring into personal settings.
 * A Firebird source with no id keeps using the owner's Settings → Connections account.
 * Both paths check ownership. A missing or revoked named account never selects another one.
 *
 * `browseDatabase` lists the tables and views of a database, and the columns of one, with
 * statements this module builds (information_schema with bound values; the Firebird catalogue
 * with a bound name), through the same host check and limits as a load.
 */

import { createRequire } from 'node:module';

import { DATABASE_ENGINES } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { DatabaseReadError, type PostgresCreds } from '../../core/sourceDatabases/postgresSourceClient.mts';
import type { DatabaseDeps, FirebirdCreds } from './databaseSource.mts';
import { isIdentifier } from './databaseSourceRules.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const store = () => nodeRequire('../../stores/integrationConnectionStore') as {
    createConnection(o: Obj): Promise<{ id: string; label: string }>;
    listConnectionsForUser(userId: string, provider?: string | null): Promise<Array<{ id: string; label: string; status: string; secretMeta?: Obj }>>;
    getConnectionWithSecret(id: string): Promise<{ id: string; ownerUserId: string; provider: string; status: string; secret: Obj | null } | null>;
};

export const POSTGRES_PROVIDER = 'postgres';
// Keep Studio accounts separate from the personal Firebird integration and its default.
const FIREBIRD_PROVIDER = 'studio_firebird';
const firebird = () => (nodeRequire('../../core/sourceDatabases/firebirdPort.mts') as typeof import('../../core/sourceDatabases/firebirdPort.mts')).firebirdPort();
export const SSL_MODES: readonly string[] = Object.freeze(['disable', 'require', 'verify-full']);
const HOST_RE = /^[A-Za-z0-9.-]{1,253}$|^\[?[0-9A-Fa-f:]{2,45}\]?$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export type NewPostgresConnection = PostgresCreds & { label: string };

/** What is wrong with the server, the port or the security of a connection, or null. */
function addressError(host: string, port: number, sslmode: string): string | null {
    if (!HOST_RE.test(host)) return 'The server is a host name or an IP address, without a scheme or a path.';
    if (!Number.isInteger(port) || port < 1 || port > 65535) return 'The port is a number from 1 to 65535.';
    return SSL_MODES.includes(sslmode) ? null : `The connection security is one of ${SSL_MODES.join(', ')}.`;
}

/** The connection as a person gave it, or the reason it cannot be saved. */
export function checkNewConnection(input: Obj): NewPostgresConnection | { error: string } {
    const host = text(input.host, 253);
    const database = text(input.database, 128);
    const user = text(input.user, 128);
    const password = typeof input.password === 'string' ? input.password : '';
    const port = input.port === undefined || input.port === null || input.port === '' ? 5432 : Number(input.port);
    const sslmode = typeof input.sslmode === 'string' ? input.sslmode : 'require';
    const wrong = addressError(host, port, sslmode);
    if (wrong) return { error: wrong };
    if (!isIdentifier(database)) return { error: 'The database name is missing or too long.' };
    if (!isIdentifier(user)) return { error: 'The user name is missing or too long.' };
    if (!password || password.length > 255) return { error: 'The password is missing or too long.' };
    const label = text(input.label, 100) || `${database} on ${host}`;
    return { label, host, port, database, user, password, sslmode: sslmode as PostgresCreds['sslmode'] };
}

type Invalid = { error: string };
type Prepared = { label: string } & (
    { engine: 'postgres'; credentials: PostgresCreds } | { engine: 'firebird'; credentials: FirebirdCreds }
);

function prepareConnection(input: Obj): Prepared | Invalid {
    if (input.engine === 'firebird') {
        if (input.sslmode !== undefined) return { error: 'SSL mode is for PostgreSQL connections only.' };
        try {
            const credentials = firebird().validate(input);
            const label = text(input.label, 100) || `Firebird on ${credentials.host}`;
            return { engine: 'firebird', credentials, label };
        } catch {
            return { error: 'Check the Firebird server, port, database, account and character set.' };
        }
    }
    if (input.engine !== undefined && input.engine !== 'postgres') return { error: 'Unsupported database engine.' };
    if (input.charset !== undefined) return { error: 'The character set is for Firebird connections only.' };
    const pg = checkNewConnection(input);
    if ('error' in pg) return pg;
    const { label, ...credentials } = pg;
    return { engine: 'postgres', credentials, label };
}

export type ConnectionView = { id: string; label: string; engine: 'postgres' | 'firebird'; server: string | null; database: string | null };

/** Check the same catalogue used by the picker. Return counts only, without saving anything. */
export async function testConnection(input: Obj, deps: DatabaseDeps): Promise<{ relations: number; limited: boolean } | Invalid> {
    const c = prepareConnection(input);
    if ('error' in c) return c;
    const out = c.engine === 'postgres'
        ? await deps.postgres(c.credentials, PG_RELATIONS, [], { maxRows: MAX_RELATIONS, timeZone: 'UTC' })
        : await deps.firebird(c.credentials, FB_RELATIONS, [], { maxRows: MAX_RELATIONS });
    return { relations: out.rows.length, limited: out.truncated || out.rows.length >= MAX_RELATIONS };
}

/** Return only public metadata. A Firebird database can be an absolute path, so keep it sealed. */
export async function createDatabaseConnection(owner: { userId: string; orgId: string | null }, input: Obj): Promise<ConnectionView | Invalid> {
    const c = prepareConnection(input);
    if ('error' in c) return c;
    const provider = c.engine === 'postgres' ? POSTGRES_PROVIDER : FIREBIRD_PROVIDER;
    const host = c.credentials.host;
    const database = c.engine === 'postgres' ? c.credentials.database : null;
    const row = await store().createConnection({
        ownerUserId: owner.userId, orgId: owner.orgId, provider, label: c.label, kind: 'basic', mirror: false,
        secretObject: c.credentials, secretMeta: { engine: c.engine, host, database },
    });
    return { id: row.id, label: row.label, engine: c.engine, server: host, database };
}

async function listNamed(ownerId: string, engine: ConnectionView['engine']): Promise<ConnectionView[]> {
    const rows = await store().listConnectionsForUser(ownerId, engine === 'postgres' ? POSTGRES_PROVIDER : FIREBIRD_PROVIDER);
    return rows.filter((r) => r.status === 'active').map((r) => ({
        id: r.id, label: r.label, engine, server: text(r.secretMeta?.host, 253) || null, database: text(r.secretMeta?.database, 128) || null,
    }));
}

export async function listDatabaseConnections(ownerId: string): Promise<ConnectionView[]> {
    const [pg, named, fb] = await Promise.all([listNamed(ownerId, 'postgres'), listNamed(ownerId, 'firebird'), firebirdCredsOf(ownerId)]);
    if (fb) named.push({ id: 'firebird', label: 'Firebird', engine: 'firebird', server: fb.host, database: null });
    return [...pg, ...named];
}

async function ownedConnection(ownerId: string, connectionId: string, provider: string): Promise<Obj | null> {
    const row = await store().getConnectionWithSecret(connectionId).catch(() => null);
    if (!row || row.ownerUserId !== ownerId || row.provider !== provider || row.status !== 'active') return null;
    return row.secret;
}

/** The owner's PostgreSQL connection by id, or null when it is not theirs, not active, or not a database connection. */
export async function postgresCredsOf(ownerId: string, connectionId: string): Promise<PostgresCreds | null> {
    const s = await ownedConnection(ownerId, connectionId, POSTGRES_PROVIDER);
    if (!s) return null;
    const port = Number(s.port);
    if (typeof s.host !== 'string' || typeof s.database !== 'string' || typeof s.user !== 'string' || typeof s.password !== 'string' || !Number.isInteger(port)) return null;
    return { host: s.host, port, database: s.database, user: s.user, password: s.password, sslmode: SSL_MODES.includes(String(s.sslmode)) ? s.sslmode as PostgresCreds['sslmode'] : 'require' };
}

/** An absent id means Settings → Connections. Invalid named credentials fail closed. */
export async function firebirdCredsOf(ownerId: string, connectionId?: string): Promise<FirebirdCreds | null> {
    try {
        const port = firebird();
        if (connectionId === undefined) return await port.credsOf(ownerId);
        const saved = await ownedConnection(ownerId, connectionId, FIREBIRD_PROVIDER);
        return saved ? port.validate(saved) : null;
    } catch {
        return null;
    }
}

// ── Browsing: what can be a source ──────────────────────────────────────────────────────────

export type Relation = { schema: string | null; name: string; view: boolean };
export type BrowseColumn = { name: string; type: string };
export type BrowseInput = { engine: string; connection?: string; schema?: string; relation?: string };

const MAX_RELATIONS = 2000;
const PG_RELATIONS = `SELECT table_schema AS schema, table_name AS name, table_type AS kind FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') AND table_schema NOT LIKE 'pg\\_%' ORDER BY table_schema, table_name LIMIT ${MAX_RELATIONS}`;
const PG_COLUMNS = 'SELECT column_name AS name, data_type AS type FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position LIMIT 1000';
const FB_RELATIONS = `SELECT FIRST ${MAX_RELATIONS} TRIM(RDB$RELATION_NAME) AS NAME, RDB$VIEW_BLR AS VIEW_BLR FROM RDB$RELATIONS WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 ORDER BY 1`;
const FB_COLUMNS = `SELECT FIRST 1000 TRIM(rf.RDB$FIELD_NAME) AS NAME, TRIM(t.RDB$TYPE_NAME) AS TYPE FROM RDB$RELATION_FIELDS rf JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE LEFT JOIN RDB$TYPES t ON t.RDB$FIELD_NAME = 'RDB$FIELD_TYPE' AND t.RDB$TYPE = f.RDB$FIELD_TYPE WHERE rf.RDB$RELATION_NAME = ? ORDER BY rf.RDB$FIELD_POSITION`;

/**
 * The tables and views the connection can read (no relation given), or the columns of one. A
 * schema without a relation lists only that schema's. The connection is the owner's; a refusal is a
 * DatabaseReadError with a sentence of ours.
 */
export async function browseDatabase(ownerId: string, input: BrowseInput, deps: DatabaseDeps): Promise<{ relations: Relation[] } | { columns: BrowseColumn[] }> {
    if (!DATABASE_ENGINES.includes(input.engine)) throw new DatabaseReadError('database_incomplete', 'This kind of database is not supported.');
    const wantColumns = typeof input.relation === 'string' && input.relation !== '';
    if (wantColumns && !isIdentifier(input.relation)) throw new DatabaseReadError('database_incomplete', 'The table or view name is not valid.');
    if (input.engine === 'postgres') return browsePostgres(ownerId, input, wantColumns, deps);
    const creds = await deps.firebirdCreds(ownerId, input.connection);
    if (!creds) throw new DatabaseReadError('connection_unavailable', 'The Firebird connection is unavailable. Reconnect it in the source wizard.');
    const out = await deps.firebird(creds, wantColumns ? FB_COLUMNS : FB_RELATIONS, wantColumns ? [input.relation] : [], { maxRows: MAX_RELATIONS });
    if (wantColumns) return { columns: out.rows.map((r) => ({ name: String(r.NAME ?? r.name), type: String(r.TYPE ?? r.type ?? '').toLowerCase() })) };
    return { relations: out.rows.map((r) => ({ schema: null, name: String(r.NAME ?? r.name), view: r.VIEW_BLR !== null && r.VIEW_BLR !== undefined })) };
}

async function browsePostgres(ownerId: string, input: BrowseInput, wantColumns: boolean, deps: DatabaseDeps): Promise<{ relations: Relation[] } | { columns: BrowseColumn[] }> {
    const creds = typeof input.connection === 'string' ? await deps.postgresCreds(ownerId, input.connection) : null;
    if (!creds) throw new DatabaseReadError('connection_unavailable', 'The saved database connection is not available: connect the database again.');
    if (wantColumns) {
        const out = await deps.postgres(creds, PG_COLUMNS, [input.schema || 'public', input.relation], { maxRows: 1000, timeZone: 'UTC' });
        return { columns: out.rows.map((r) => ({ name: String(r.name), type: String(r.type) })) };
    }
    const out = await deps.postgres(creds, PG_RELATIONS, [], { maxRows: MAX_RELATIONS, timeZone: 'UTC' });
    return { relations: out.rows.map((r) => ({ schema: String(r.schema), name: String(r.name), view: r.kind === 'VIEW' })) };
}

