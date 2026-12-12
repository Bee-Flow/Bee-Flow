/**
 * The pure rules of a DATABASE SOURCE and a PUSH SOURCE (databaseSource.mts reads the database,
 * inbox.mts takes the pushes): the shape of the `database` block, the identifiers a query is built
 * from, and what a push source's version is. They import nothing from the stores, so the validator
 * (dataModel/connectorValidate.js) and the readers ask them the same way.
 *
 *   { id, kind: 'database', name?, database: { engine, connection?, schema?, relation, columns }, load }
 *     engine      "postgres" or "firebird"
 *     server      the host the saved connection points at, written by the SERVER at every save from the
 *                 owner's saved connection (databasePin.mts; both engines); what a client sends is
 *                 replaced. It is part of what the owner confirms: the confirmation keeps it per source
 *                 (sourceState.mts), and a load stops when the connection now points at another host
 *     connection  the id of the owner's saved database connection (postgres); a Firebird source reads
 *                 with the owner's Firebird connection of Settings → Connections and names none
 *     schema      a schema of the database (postgres), optional
 *     relation    the table or view to read
 *     columns     the columns to read, 1 to MAX_DATABASE_COLUMNS
 *
 * The query is never typed: the server builds it from these names (databaseSource.mts), every name
 * quoted for the engine's dialect and every value bound. A name here is data, not SQL: any text
 * without control characters is a valid name, because quoting makes it harmless; what is refused is
 * a name that is empty, too long or holds a character no database accepts in a name.
 *
 *   { id, kind: 'push', name?, load: { strategy: 'push', key, version: { field, kind } } }
 *     A system sends rows to the source's address. `version.field` is the column that says which
 *     copy of a row is newer; an older copy never overwrites a newer one.
 */

import { DATABASE_ENGINES, VERSION_KINDS } from '../../core/dataEngine/dataModel/warehouseWords.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export const MAX_IDENTIFIER_LENGTH = 128;
export const MAX_DATABASE_COLUMNS = 400;
const CONNECTION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a name a query may be built from: text of 1 to 128 characters without a control character. */
export function isIdentifier(v: unknown): v is string {
    if (typeof v !== 'string' || !v || v.length > MAX_IDENTIFIER_LENGTH) return false;
    for (const ch of v) if (ch < ' ' || ch === '\u007f') return false;
    return true;
}

export type DatabaseConfig = { engine: 'postgres' | 'firebird'; connection?: string; server?: string; schema?: string; relation: string; columns: string[] };

/** The database block of a connector, or null when it has none that reads. */
export function databaseConfigOf(connector: Obj): DatabaseConfig | null {
    const d = isObject(connector.database) ? connector.database : null;
    if (!d || (d.engine !== 'postgres' && d.engine !== 'firebird') || !isIdentifier(d.relation)) return null;
    const columns = Array.isArray(d.columns) ? d.columns.filter(isIdentifier) : [];
    return {
        engine: d.engine, relation: d.relation, columns,
        ...(typeof d.connection === 'string' ? { connection: d.connection } : {}),
        ...(typeof d.server === 'string' && d.server ? { server: d.server } : {}),
        ...(isIdentifier(d.schema) ? { schema: d.schema } : {}),
    };
}

const DATABASE_KEYS = new Set(['engine', 'connection', 'server', 'schema', 'relation', 'columns']);
const MAX_SERVER_LENGTH = 253;

/** The engine's own rules for the saved connection and the schema. */
function connectionErrors(d: Obj, where: string): string[] {
    const out: string[] = [];
    if (d.engine === 'postgres' && !(typeof d.connection === 'string' && CONNECTION_ID_RE.test(d.connection))) out.push(`${where}.connection must be the id of one of the owner's saved database connections`);
    if (d.engine === 'firebird' && d.connection !== undefined) out.push(`${where}.connection is not used by a firebird source: it reads with the owner's Firebird connection`);
    if (d.server !== undefined && (typeof d.server !== 'string' || !d.server || d.server.length > MAX_SERVER_LENGTH || /[\u0000-\u001f\u007f]/.test(d.server))) out.push(`${where}.server is the host the saved connection points at, filled in by the server: the source stops when the connection points elsewhere`);
    if (d.schema !== undefined && (d.engine !== 'postgres' || !isIdentifier(d.schema))) out.push(`${where}.schema is the name of a schema (postgres only)`);
    return out;
}

/** The errors of a database connector's block (connectorValidate.js asks for them). */
export function databaseSourceErrors(connector: Obj, where: string): string[] {
    const d = connector.database;
    if (!isObject(d)) return [`${where} (database) needs database: { engine, connection?, schema?, relation, columns }`];
    const out: string[] = [];
    const extra = Object.keys(d).filter((k) => !DATABASE_KEYS.has(k));
    if (extra.length) out.push(`${where}.database has unknown keys: ${extra.join(', ')}`);
    if (!DATABASE_ENGINES.includes(String(d.engine))) out.push(`${where}.database.engine must be one of ${DATABASE_ENGINES.join(', ')}`);
    out.push(...connectionErrors(d, `${where}.database`));
    if (!isIdentifier(d.relation)) out.push(`${where}.database.relation must be the name of a table or view, at most ${MAX_IDENTIFIER_LENGTH} characters`);
    const columns = d.columns;
    if (!Array.isArray(columns) || !columns.length || columns.length > MAX_DATABASE_COLUMNS || !columns.every(isIdentifier)) out.push(`${where}.database.columns must list 1 to ${MAX_DATABASE_COLUMNS} column names`);
    else if (new Set(columns).size !== columns.length) out.push(`${where}.database.columns names a column twice`);
    if (!isObject(connector.load)) out.push(`${where} is a database source: it needs a load block`);
    return out;
}

/** The keys a database source has: it reads a saved connection and signs in nowhere else. */
const DATABASE_CONNECTOR_KEYS: ReadonlySet<string> = new Set(['id', 'kind', 'name', 'database', 'load']);

/** A whole `database` source: the checks every connector gets, no credential of its own, and its block. */
export function databaseConnectorErrors(connector: Obj, where: string, maxNameLen: number, secrets: (c: Obj, where: string, errors: string[]) => void): string[] {
    const out: string[] = [];
    if (typeof connector.name === 'string' && connector.name.length > maxNameLen) out.push(`${where}.name exceeds ${maxNameLen} chars`);
    secrets(connector, where, out);
    const extra = Object.keys(connector).filter((k) => !DATABASE_CONNECTOR_KEYS.has(k));
    if (extra.length) out.push(`${where} (database) has keys a database source does not take: ${extra.join(', ')}`);
    return [...out, ...databaseSourceErrors(connector, where)];
}

const PUSH_CONNECTOR_KEYS: ReadonlySet<string> = new Set(['id', 'kind', 'name', 'load']);

/** A whole `push` source: no address, no credential and no query of its own. */
export function pushConnectorErrors(connector: Obj, where: string, maxNameLen: number, secrets: (c: Obj, where: string, errors: string[]) => void): string[] {
    const out: string[] = [];
    if (typeof connector.name === 'string' && connector.name.length > maxNameLen) out.push(`${where}.name exceeds ${maxNameLen} chars`);
    secrets(connector, where, out);
    const extra = Object.keys(connector).filter((k) => !PUSH_CONNECTOR_KEYS.has(k));
    if (extra.length) out.push(`${where} (push) has keys a push source does not take: ${extra.join(', ')}`);
    if (!isObject(connector.load)) out.push(`${where} is a push source: it needs a load block`);
    return out;
}

/** The errors of a push source's `load.version`, or of a version on a source that does not push. */
export function versionErrors(load: Obj, fieldKeys: ReadonlySet<string>, where: string): string[] {
    const pushes = load.strategy === 'push';
    const v = load.version;
    if (!pushes) return v === undefined ? [] : [`${where}.version is only for strategy "push"`];
    if (!isObject(v)) return [`${where}.version is required for strategy "push": { field, kind } names the column that says which copy of a row is newer`];
    const out: string[] = [];
    const extra = Object.keys(v).filter((k) => k !== 'field' && k !== 'kind');
    if (extra.length) out.push(`${where}.version has unknown keys: ${extra.join(', ')}`);
    if (typeof v.field !== 'string' || !fieldKeys.has(v.field)) out.push(`${where}.version.field must be a field of the target table`);
    if (!VERSION_KINDS.includes(String(v.kind))) out.push(`${where}.version.kind must be one of ${VERSION_KINDS.join(', ')}`);
    return out;
}

/** The errors of a freshness goal: how late the raw table may be, in whole minutes. */
export function freshnessErrors(freshness: unknown, where: string): string[] {
    if (!isObject(freshness)) return [`${where} must be { targetMinutes }`];
    const extra = Object.keys(freshness).filter((k) => k !== 'targetMinutes');
    const n = freshness.targetMinutes;
    const bad = typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 525_600;
    return [...(extra.length ? [`${where} has unknown keys: ${extra.join(', ')}`] : []), ...(bad ? [`${where}.targetMinutes must be a whole number of minutes from 1 to 525600`] : [])];
}

/**
 * Which of two versions is newer: a number or a timestamp by its value, text by its characters.
 * A value that does not read as its kind is older than any that does (null when neither does).
 */
export function newerVersion(a: unknown, b: unknown, kind: string): 'a' | 'b' | 'same' | null {
    const read = (v: unknown): number | string | null => {
        if (v === null || v === undefined || v === '') return null;
        if (kind === 'number') { const n = Number(v); return Number.isFinite(n) ? n : null; }
        if (kind === 'timestamp') { const t = v instanceof Date ? v.getTime() : Date.parse(String(v)); return Number.isFinite(t) ? t : null; }
        return String(v);
    };
    const x = read(a);
    const y = read(b);
    if (x === null && y === null) return null;
    if (x === null) return 'b';
    if (y === null) return 'a';
    if (x === y) return 'same';
    return x > y ? 'a' : 'b';
}
