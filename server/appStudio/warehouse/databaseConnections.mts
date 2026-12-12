/**
 * The saved database connections of an app's owner, for database sources (databaseSource.mts).
 *
 * A PostgreSQL connection is a named connection of the connection store
 * (stores/integrationConnectionStore.js, provider `postgres`): its secret (host, port, database,
 * user, password, ssl mode) is sealed in the same vault as every other connection, with the
 * organisation's key, and is read here only to connect. No other credential store exists for it.
 * A Firebird source reads with the owner's Firebird connection of Settings → Connections.
 *
 * What leaves this module is never a secret: the list gives an id, a label, the engine and the
 * non-secret descriptors (server and database name); a failure is a sentence of ours.
 *
 * Only the owner of the app creates or reads a connection through the warehouse routes, and a
 * connection is used only by the app of its owner (`postgresCredsOf` compares the owner).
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
export const SSL_MODES: readonly string[] = Object.freeze(['disable', 'require', 'verify-full']);
const HOST_RE = /^[A-Za-z0-9.-]{1,253}$|^\[?[0-9A-Fa-f:]{2,45}\]?$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export type NewPostgresConnection = { label: string; host: string; port?: number; database: string; user: string; password: string; sslmode?: string };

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
    return { label, host, port, database, user, password, sslmode };
}

/** Save a PostgreSQL connection for the owner; answers what a list shows, never the secret. */
export async function createPostgresConnection(owner: { userId: string; orgId: string | null }, input: Obj): Promise<{ id: string; label: string; engine: 'postgres'; server: string; database: string } | { error: string }> {
    const c = checkNewConnection(input);
    if ('error' in c) return c;
    const row = await store().createConnection({
        ownerUserId: owner.userId, orgId: owner.orgId, provider: POSTGRES_PROVIDER, label: c.label, kind: 'basic', mirror: false,
        secretObject: { host: c.host, port: c.port, database: c.database, user: c.user, password: c.password, sslmode: c.sslmode },
        secretMeta: { engine: 'postgres', host: c.host, database: c.database },
    });
    return { id: row.id, label: row.label, engine: 'postgres', server: c.host, database: c.database };
}

export type ConnectionView = { id: string; label: string; engine: 'postgres' | 'firebird'; server: string | null; database: string | null };

/** The owner's saved database connections: PostgreSQL ones by id, and the Firebird one when it is set. */
export async function listDatabaseConnections(ownerId: string): Promise<ConnectionView[]> {
    const rows = await store().listConnectionsForUser(ownerId, POSTGRES_PROVIDER);
    const out: ConnectionView[] = rows.filter((r) => r.status === 'active').map((r) => ({
        id: r.id, label: r.label, engine: 'postgres', server: text(r.secretMeta?.host, 253) || null, database: text(r.secretMeta?.database, 128) || null,
    }));
    const fb = await firebirdCredsOf(ownerId);
    if (fb) out.push({ id: 'firebird', label: 'Firebird', engine: 'firebird', server: fb.host, database: null });
    return out;
}

/** The owner's PostgreSQL connection by id, or null when it is not theirs, not active, or not a database connection. */
export async function postgresCredsOf(ownerId: string, connectionId: string): Promise<PostgresCreds | null> {
    const row = await store().getConnectionWithSecret(connectionId).catch(() => null);
    if (!row || row.ownerUserId !== ownerId || row.provider !== POSTGRES_PROVIDER || row.status !== 'active' || !row.secret) return null;
    const s = row.secret;
    const port = Number(s.port);
    if (typeof s.host !== 'string' || typeof s.database !== 'string' || typeof s.user !== 'string' || typeof s.password !== 'string' || !Number.isInteger(port)) return null;
    return { host: s.host, port, database: s.database, user: s.user, password: s.password, sslmode: SSL_MODES.includes(String(s.sslmode)) ? s.sslmode as PostgresCreds['sslmode'] : 'require' };
}

/** The owner's Firebird connection (Settings → Connections), or null when it is not set or not valid. */
export async function firebirdCredsOf(ownerId: string): Promise<FirebirdCreds | null> {
    try {
        return await (nodeRequire('../../core/sourceDatabases/firebirdPort.mts') as typeof import('../../core/sourceDatabases/firebirdPort.mts')).firebirdPort().credsOf(ownerId);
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
    const creds = await deps.firebirdCreds(ownerId);
    if (!creds) throw new DatabaseReadError('connection_unavailable', 'The Firebird connection is not set: add it in Settings → Connections.');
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

