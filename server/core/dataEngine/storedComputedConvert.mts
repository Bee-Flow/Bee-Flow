/**
 * One Postgres schema of App Studio tables (an app's, or a datatable scope's)
 * whose stored computed fields are still generated columns, brought to the form
 * the planner makes today: plain columns that the table's row trigger assigns
 * (dataModel/storedComputedTrigger.mts).
 *
 * A schema made before that keeps working as it is: its generated columns hold
 * the same rules. What it cannot take is the next data model change, which
 * plans for plain columns, so the conversion runs once per schema: by the
 * planner for the table a plan touches (the first statement of step 4b), and
 * here for every table of the schema, from the server's start-up pass
 * (boot/startupComputedTriggers.mts) or from whoever is about to work on the
 * schema.
 *
 * Per table of the model that has stored computed fields and exists:
 *   1. every generated column loses its expression and keeps its values
 *      (ALTER COLUMN … DROP EXPRESSION, no rewrite of the table), and a stored
 *      computed field that has no column gets one;
 *   2. each field's expression is checked against the table;
 *   3. the function and the trigger are made.
 * A table whose check fails is left exactly as it was (a savepoint), named in
 * the answer, and tried again the next time. No row is rewritten: the values the
 * generated columns computed are the values the trigger would assign. Only a
 * table where a stored computed field had no column at all has its rows
 * computed once, after the trigger is there.
 *
 * When every table went through, the schema's `_meta` row `computed_mode` says
 * `trigger`.
 *
 * The caller owns the transaction and has set the search path to the schema.
 */

import { createRequire } from 'node:module';
import type { DepTable } from './dataModel/computedDeps.mts';
import { backfillSql, prepareColumnsSql, probeSql, storedComputedTriggerDdl, storedFieldsInOrder } from './dataModel/storedComputedTrigger.mts';

const nodeRequire = createRequire(import.meta.url);
const { isPhysical } = nodeRequire('./dataModel/migrationShape') as { isPhysical(table: unknown): boolean };

export type Queryable = {
    query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};

export const COMPUTED_MODE_KEY = 'computed_mode';
export const COMPUTED_MODE_TRIGGER = 'trigger';

export interface ConvertFailure {
    tableId: string;
    table: string;
    /** The SQLSTATE of what Postgres refused; never its message, which can quote values. */
    code: string;
}

export interface ConvertOutcome {
    /** Tables that now have their trigger. */
    tables: number;
    /** Generated columns that became plain columns. */
    columns: number;
    failed: ConvertFailure[];
}

type ModelTable = DepTable & { id: string; key: string };

const GENERATED_IN_SCHEMA = `SELECT c.relname AS table_name, count(*) AS n
       FROM pg_catalog.pg_attribute a
       JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = (SELECT n.oid FROM pg_catalog.pg_namespace n WHERE n.nspname = current_schema()) AND c.relkind = 'r'
        AND a.attgenerated = 's' AND a.attnum > 0 AND NOT a.attisdropped
      GROUP BY c.relname`;

const TABLES_IN_SCHEMA = `SELECT c.relname AS table_name FROM pg_catalog.pg_class c
      WHERE c.relnamespace = (SELECT n.oid FROM pg_catalog.pg_namespace n WHERE n.nspname = current_schema()) AND c.relkind = 'r'`;

/** The tables of a model that have a table in the database and stored computed fields. */
function convertibleTables(model: unknown): ModelTable[] {
    const tables = model && typeof model === 'object' && Array.isArray((model as { tables?: unknown }).tables)
        ? (model as { tables: unknown[] }).tables : [];
    return tables.filter((t): t is ModelTable => {
        if (!t || typeof t !== 'object') return false;
        const table = t as ModelTable;
        return typeof table.id === 'string' && typeof table.key === 'string' && isPhysical(table) && storedFieldsInOrder(table).length > 0;
    });
}

/** One table: columns as the trigger expects them, the checks, the function and the trigger. */
function tableStatements(table: ModelTable): string[] {
    const stored = storedFieldsInOrder(table);
    return [prepareColumnsSql(table.key, stored), ...stored.map((f) => probeSql(table, f)), ...storedComputedTriggerDdl(table)];
}

const MISSING_COLUMNS = `SELECT count(*) AS n FROM json_array_elements_text($2::json) AS w(name)
      WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
                         WHERE a.attrelid = to_regclass($1) AND a.attname = w.name AND a.attnum > 0 AND NOT a.attisdropped)`;

/** Does a stored computed field of the table have no column yet? Its rows then need their values. */
async function lacksStoredColumn(client: Queryable, table: ModelTable): Promise<boolean> {
    const keys = storedFieldsInOrder(table).map((f) => f.key);
    const { rows } = await client.query(MISSING_COLUMNS, [`"${table.key.replace(/"/g, '""')}"`, JSON.stringify(keys)]);
    return Number(rows[0] && rows[0].n) > 0;
}

/** Run a table's statements so that a failure leaves the table, and the transaction, as they were. */
async function convertTable(client: Queryable, table: ModelTable): Promise<ConvertFailure | null> {
    await client.query('SAVEPOINT stored_computed_convert');
    try {
        const fill = await lacksStoredColumn(client, table);
        for (const sql of tableStatements(table)) await client.query(sql);
        if (fill) await client.query(backfillSql(table.key));
        await client.query('RELEASE SAVEPOINT stored_computed_convert');
        return null;
    } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT stored_computed_convert');
        const code = e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string' ? (e as { code: string }).code : '';
        return { tableId: table.id, table: table.key, code };
    }
}

/** The generated columns of the schema on the search path, per table. */
async function generatedColumns(client: Queryable): Promise<Map<string, number>> {
    const { rows } = await client.query(GENERATED_IN_SCHEMA);
    return new Map(rows.map((r) => [String(r.table_name), Number(r.n) || 0]));
}

/** Record in the schema that its stored computed fields are kept by triggers. */
async function markConverted(client: Queryable): Promise<void> {
    await client.query('CREATE TABLE IF NOT EXISTS "_meta" (key TEXT PRIMARY KEY, value TEXT)');
    await client.query(
        `INSERT INTO "_meta" (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [COMPUTED_MODE_KEY, COMPUTED_MODE_TRIGGER],
    );
}

/**
 * Convert the schema on the search path for `model` (see the header). Safe to
 * call on a schema that is already converted: it then changes nothing but the
 * function and trigger text, which is the same.
 */
export async function convertSchemaToTriggers(client: Queryable, model: unknown): Promise<ConvertOutcome> {
    const present = new Set((await client.query(TABLES_IN_SCHEMA)).rows.map((r) => String(r.table_name)));
    const before = await generatedColumns(client);
    const outcome: ConvertOutcome = { tables: 0, columns: 0, failed: [] };
    const tables = convertibleTables(model).filter((t) => present.has(t.key));
    for (const table of tables) {
        const failure = await convertTable(client, table);
        if (failure) outcome.failed.push(failure);
        else outcome.tables += 1;
    }
    // A generated column of a table the model no longer computes (a retired column, a field that
    // is plain now) keeps its values and stops being generated; a table that failed is left alone.
    const failedKeys = new Set(outcome.failed.map((f) => f.table));
    const modelKeys = new Set(tables.map((t) => t.key));
    for (const key of before.keys()) {
        if (!modelKeys.has(key) && !failedKeys.has(key)) await client.query(prepareColumnsSql(key, []));
    }
    const after = await generatedColumns(client);
    for (const [key, n] of before) outcome.columns += n - (after.get(key) || 0);
    if (!outcome.failed.length) await markConverted(client);
    return outcome;
}

/** The value of the schema's `computed_mode` mark, or null (no mark, or no `_meta` table). */
export async function computedModeOf(client: Queryable): Promise<string | null> {
    const reg = await client.query(`SELECT to_regclass('"_meta"') AS t`);
    if (!reg.rows[0] || !reg.rows[0].t) return null;
    const { rows } = await client.query(`SELECT value FROM "_meta" WHERE key = $1`, [COMPUTED_MODE_KEY]);
    return rows[0] && typeof rows[0].value === 'string' ? rows[0].value : null;
}
