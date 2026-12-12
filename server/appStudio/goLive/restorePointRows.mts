/**
 * The rows of a restore point in an app's own schema: `_bf_removed_<tableId>`, one table per app
 * table that lost columns or was removed. A leaf (it imports nothing), so the erase register of the
 * warehouse (warehouse/erase.mts) can name its erase path without an import cycle.
 *
 *   point_id   the restore point (studio_app_restore_points.id in the core database)
 *   row_id     the id of the row the values belong to
 *   row_key    the source key of a row of a raw table (`_bf_key`), so erasing a key reaches it
 *   vals       a removed column: { <fieldId>: value } per row; a removed table: the whole row by column
 *
 * Only rows with a value are kept. The values are the row's own: they never leave the app's schema,
 * and no answer, log line or audit row quotes one (the restore point itself only counts them).
 */

type Obj = Record<string, unknown>;
export type TxRun = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes: number }>;

export const RESTORE_TABLE_PREFIX = '_bf_removed_';
/** Postgres keeps 63 bytes of a name; an id that does not fit (or is no plain identifier) is hashed. */
const MAX_IDENT = 63;

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** A short stable hash of a text (FNV-1a, 64 bits as hex): the name of a table id that does not fit. */
function shortHash(text: string): string {
    let h = 0xcbf29ce484222325n;
    for (const ch of new TextEncoder().encode(text)) {
        h ^= BigInt(ch);
        h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    return h.toString(16).padStart(16, '0');
}

/** The restore table of an app table: `_bf_removed_<tableId>`. */
export function restoreTableName(tableId: string): string {
    const id = String(tableId);
    const plain = /^[A-Za-z0-9_]+$/.test(id) && RESTORE_TABLE_PREFIX.length + id.length <= MAX_IDENT;
    return RESTORE_TABLE_PREFIX + (plain ? id : `h${shortHash(id)}`);
}

/** Whether a table of the app's schema is a restore table. */
export function isRestoreTable(name: string): boolean {
    return typeof name === 'string' && name.startsWith(RESTORE_TABLE_PREFIX) && name.length > RESTORE_TABLE_PREFIX.length;
}

/** The restore table, qualified with the app's schema when one is given. */
export function restoreTableRef(tableId: string, schema?: string | null): string {
    const name = quote(restoreTableName(tableId));
    return schema ? `${quote(schema)}.${name}` : name;
}

/** The statement that makes the restore table (idempotent). */
export function restoreTableDdl(tableId: string, schema?: string | null): string {
    return `CREATE TABLE IF NOT EXISTS ${restoreTableRef(tableId, schema)} (
        point_id TEXT NOT NULL,
        row_id TEXT NOT NULL,
        row_key TEXT,
        vals JSONB NOT NULL,
        PRIMARY KEY (point_id, row_id)
    )`;
}

/** The function and the two triggers that make a deleted row leave the restore table (see forgetTriggerDdl). */
const FORGET_FUNCTION = '_bf_forget_restore_rows';
const FORGET_ON_DELETE = '_bf_forget_deleted_rows';
const FORGET_ON_TRUNCATE = '_bf_forget_truncated_rows';

/**
 * The statements that tie the restore table of an app table to the rows of that table, in the
 * database itself: whatever deletes rows of the table (a record, a filter, a transaction, a delete
 * rule, a details link, a replace, a sync, a retention purge, an import, emptying it) or truncates
 * it, the same statement takes their kept values out of the restore table. One function per app
 * schema, one pair of statement-level triggers per table; a restore table that is gone is skipped.
 * Idempotent: run when a point of the table is made and when a removed table comes back.
 */
export function forgetTriggerDdl(tableId: string, tableKey: string, schema: string): string[] {
    const fn = `${quote(schema)}.${quote(FORGET_FUNCTION)}`;
    const table = `${quote(schema)}.${quote(tableKey)}`;
    const arg = restoreTableRef(tableId, schema).replace(/'/g, "''");
    return [
        `CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $forget$
BEGIN
    IF to_regclass(TG_ARGV[0]) IS NULL THEN RETURN NULL; END IF;
    IF TG_OP = 'TRUNCATE' THEN
        EXECUTE format('DELETE FROM %s', TG_ARGV[0]);
    ELSE
        EXECUTE format('DELETE FROM %s r WHERE r.row_id IN (SELECT g.id::text FROM _bf_gone g)', TG_ARGV[0]);
    END IF;
    RETURN NULL;
END
$forget$`,
        `DROP TRIGGER IF EXISTS ${quote(FORGET_ON_DELETE)} ON ${table}`,
        `CREATE TRIGGER ${quote(FORGET_ON_DELETE)} AFTER DELETE ON ${table} REFERENCING OLD TABLE AS _bf_gone FOR EACH STATEMENT EXECUTE FUNCTION ${fn}('${arg}')`,
        `DROP TRIGGER IF EXISTS ${quote(FORGET_ON_TRUNCATE)} ON ${table}`,
        `CREATE TRIGGER ${quote(FORGET_ON_TRUNCATE)} AFTER TRUNCATE ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION ${fn}('${arg}')`,
    ];
}

/** A list of texts as one parameter, read back with jsonb_array_elements_text (the app engine sends a list as JSON text). */
const TEXT_LIST = '(SELECT jsonb_array_elements_text(?::jsonb))';

/**
 * The erase path of the register (warehouse/erase.mts): the restore rows of erased source keys of
 * one table go. Answers how many rows went.
 */
export async function eraseRestoreKeys(run: TxRun, ctx: { tableId: string; keys: readonly string[] }): Promise<number> {
    if (!ctx.keys.length) return 0;
    const name = restoreTableName(ctx.tableId);
    const { rows } = await run('SELECT to_regclass(?) IS NOT NULL AS present', [quote(name)]);
    if (rows[0]?.present !== true) return 0;
    return (await run(`DELETE FROM ${quote(name)} WHERE row_key IN ${TEXT_LIST}`, [ctx.keys])).changes;
}

/**
 * The source keys of the kept rows of one table whose subject fields (per restore point, the field
 * ids that named a person) hold the value `match` compares (erase.mts subjectMatch, given the SQL of
 * the value's text; the value is the parameter after each field id).
 */
export async function restoreSubjectKeys(run: TxRun, tableId: string, points: ReadonlyArray<{ pointId: string; fieldIds: readonly string[] }>, value: string, match: (column: string) => string): Promise<string[]> {
    const name = restoreTableName(tableId);
    const { rows: present } = await run('SELECT to_regclass(?) IS NOT NULL AS present', [quote(name)]);
    if (present[0]?.present !== true) return [];
    const keys = new Set<string>();
    for (const p of points) {
        if (!p.fieldIds.length) continue;
        const where = p.fieldIds.map(() => match('(vals->>?)')).join(' OR ');
        const { rows } = await run(
            `SELECT DISTINCT row_key AS k FROM ${quote(name)} WHERE point_id = ? AND row_key IS NOT NULL AND (${where})`,
            [p.pointId, ...p.fieldIds.flatMap((f) => [f, value])],
        );
        for (const r of rows) keys.add(String(r.k));
    }
    return [...keys];
}
