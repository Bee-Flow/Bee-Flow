/**
 * Moving an App Studio app from SQLite to Postgres: the schema the app gets in Postgres
 * (studioPgMigration.mts is the whole move).
 *
 * The statements come from the planner every model save uses, planMigration(empty model, model),
 * so a moved app has the tables, junction tables, indexes and generated columns a new app with
 * the same model has. Three things differ on the way:
 *
 *   - A required field's column has no NOT NULL (fieldForDdl): old rows may hold NULL there, as
 *     a column added to a table with rows does. The app enforces requiredness, as it does there.
 *
 *   - The foreign keys of relation fields are added AFTER the rows are in. Rows are copied table
 *     by table, and a row may point at a row of a later table or of its own table; a foreign key
 *     that is checked per insert would refuse those. Added afterwards (without a name, so
 *     Postgres gives it the name it gives the inline form), the key checks every row at once.
 *
 *   - A stored computed field whose expression Postgres refuses becomes a plain column of its
 *     result type, that field only. The values SQLite computed travel with the rows, and the
 *     caller turns the model field into a plain field too: a computed field over a column nothing
 *     computes would stay empty on every new row.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const { planMigration } = nodeRequire('./dataModel/migrationPlan') as {
    planMigration(oldModel: unknown, newModel: unknown, opts: { dialect: string; onlyTableIds?: string[] }): { statements: string[] };
};
const { isPhysical } = nodeRequire('./dataModel/migrationShape') as { isPhysical(table: unknown): boolean };
const { isManyRelation } = nodeRequire('./dataModel/linkedFields') as { isManyRelation(field: unknown): boolean };

export type Queryable = {
    query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, any>>; rowCount?: number | null }>;
};

export type ModelField = {
    id: string; key: string; type?: string; subtype?: string; required?: boolean; unique?: boolean; default?: unknown;
    relation?: { table?: string; fk?: boolean; many?: boolean; [k: string]: unknown } | null;
    computed?: { expr?: string; type?: string; stored?: boolean } | null;
    [k: string]: unknown;
};
export type ModelTable = { id: string; key: string; source?: unknown; fields?: ModelField[]; [k: string]: unknown };
export type DataModel = { tables?: ModelTable[]; [k: string]: unknown };

export type DemotedField = { table: string; tableId: string; field: string; fieldId: string; reason: string };

export function qi(name: string): string {
    return '"' + String(name).replace(/"/g, '""') + '"';
}

const isStoredComputed = (f: ModelField): boolean => f.type === 'computed' && !!f.computed && f.computed.stored === true;
const isSingleRelation = (f: ModelField): boolean => f.type === 'relation' && !!f.relation && !isManyRelation(f);

/** The tables of a model that have rows of their own (a linked table has no table in the app's database). */
export function physicalTables(model: DataModel): ModelTable[] {
    return (Array.isArray(model.tables) ? model.tables : [])
        .filter((t) => t && typeof t.id === 'string' && typeof t.key === 'string' && isPhysical(t));
}

/** A stored computed field as the plain field of its result type. */
export function plainFieldOf(field: ModelField): ModelField {
    const { computed, ...rest } = field;
    const resultType = computed && computed.type;
    if (resultType === 'integer') return { ...rest, type: 'number', subtype: 'integer' };
    if (resultType === 'number') return { ...rest, type: 'number' };
    return { ...rest, type: 'text' };
}

/** The model with the given fields (by id) turned into plain fields. */
export function demoteInModel(model: DataModel, demotedIds: ReadonlySet<string>): DataModel {
    if (demotedIds.size === 0) return model;
    const tables = (Array.isArray(model.tables) ? model.tables : []).map((t) => ({
        ...t,
        fields: (t.fields || []).map((f) => (demotedIds.has(f.id) && isStoredComputed(f) ? plainFieldOf(f) : f)),
    }));
    return { ...model, tables };
}

/**
 * One field as its column is planned: without NOT NULL from `required`, and a single relation
 * without its foreign key. A required field can hold NULL in SQLite (added to a table with rows,
 * or made required later: neither changes the column; and a value that does not fit its type
 * arrives as NULL), so Postgres would refuse those rows. Requiredness is enforced by the app, as
 * on the add-column path; a default still fills new rows.
 */
function fieldForDdl(field: ModelField): ModelField {
    const plain = field.required ? { ...field, required: false } : field;
    return isSingleRelation(plain) ? { ...plain, relation: { ...plain.relation, fk: false } } : plain;
}

/** The model the statements are planned from: demotions applied, columns as fieldForDdl plans them. */
function modelForDdl(model: DataModel, demotedIds: ReadonlySet<string>): DataModel {
    const demoted = demoteInModel(model, demotedIds);
    const tables = (demoted.tables || []).map((t) => ({ ...t, fields: (t.fields || []).map(fieldForDdl) }));
    return { ...demoted, tables };
}

const createPrefix = (table: ModelTable): string => `CREATE TABLE IF NOT EXISTS ${qi(table.key)} (`;

/** The statement that creates one table (the planner joins its indexes to it). */
function createStatementOf(model: DataModel, table: ModelTable, demotedIds: ReadonlySet<string>): string {
    const { statements } = planMigration({ tables: [] }, modelForDdl(model, demotedIds), { dialect: 'pg', onlyTableIds: [table.id] });
    const found = statements.find((s) => s.startsWith(createPrefix(table)));
    if (!found) throw new Error(`no CREATE TABLE was planned for table "${table.key}"`);
    return found;
}

/** Run one statement so that its failure leaves the transaction usable; with `keep` false nothing of it stays. */
async function attempt(client: Queryable, sql: string, keep: boolean): Promise<Error | null> {
    await client.query('SAVEPOINT studio_pg_ddl');
    try {
        await client.query(sql);
        await client.query(keep ? 'RELEASE SAVEPOINT studio_pg_ddl' : 'ROLLBACK TO SAVEPOINT studio_pg_ddl');
        return null;
    } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT studio_pg_ddl');
        return e instanceof Error ? e : new Error(String(e));
    }
}

type DemoteCtx = { client: Queryable; model: DataModel; table: ModelTable; settled: ReadonlySet<string> };

/** The stored computed fields of the table that Postgres refuses when each is the only one left computed. */
async function refusedAlone(ctx: DemoteCtx, stored: ModelField[]): Promise<Map<string, string>> {
    const refused = new Map<string, string>();
    for (const field of stored) {
        const others = stored.filter((f) => f.id !== field.id).map((f) => f.id);
        const err = await attempt(ctx.client, createStatementOf(ctx.model, ctx.table, new Set([...ctx.settled, ...others])), false);
        if (err) refused.set(field.id, err.message);
    }
    return refused;
}

/**
 * The table could not be created as planned. Find the stored computed fields to demote, as few as
 * it takes, and create the table with them as plain columns. Fields that Postgres refuses on
 * their own go first; when the rest still does not create together (one reads another), the
 * later one of each pair goes, last field first. Throws `first` when no demotion helps: then the
 * computed fields were not the problem.
 */
async function createWithDemotions(ctx: DemoteCtx, first: Error): Promise<Map<string, string>> {
    const stored = (ctx.table.fields || []).filter(isStoredComputed);
    if (stored.length === 0) throw first;
    const demoted = await refusedAlone(ctx, stored);
    const waiting = stored.filter((f) => !demoted.has(f.id)).reverse();
    for (;;) {
        const sql = createStatementOf(ctx.model, ctx.table, new Set([...ctx.settled, ...demoted.keys()]));
        const err = await attempt(ctx.client, sql, true);
        if (!err) return demoted;
        const next = waiting.shift();
        if (!next) throw first;
        demoted.set(next.id, err.message);
    }
}

/**
 * Create the app's tables, junction tables and indexes in the schema the search path names.
 * Answers the fields that had to become plain columns (empty when everything was created as
 * the model says).
 */
export async function createSchemaObjects(client: Queryable, model: DataModel): Promise<DemotedField[]> {
    const tables = physicalTables(model);
    const demotedIds = new Set<string>();
    const report: DemotedField[] = [];
    const { statements } = planMigration({ tables: [] }, modelForDdl(model, demotedIds), { dialect: 'pg' });
    for (const sql of statements) {
        const err = await attempt(client, sql, true);
        if (!err) continue;
        const table = tables.find((t) => sql.startsWith(createPrefix(t)));
        if (!table) throw err;
        const demoted = await createWithDemotions({ client, model, table, settled: demotedIds }, err);
        for (const [fieldId, reason] of demoted) {
            const field = (table.fields || []).find((f) => f.id === fieldId) as ModelField;
            demotedIds.add(fieldId);
            report.push({ table: table.key, tableId: table.id, field: field.key, fieldId, reason });
        }
    }
    return report;
}

/**
 * The foreign keys of the relation fields, as the statements that add them once the rows are in:
 * every single relation that would carry one in CREATE TABLE (core/dataEngine/dataModel/ddl.js
 * columnDef: not opted out with `fk: false`, the target named by id) whose target has a table.
 */
export function foreignKeyStatements(model: DataModel): string[] {
    const tables = physicalTables(model);
    const keyById = new Map(tables.map((t) => [t.id, t.key]));
    const out: string[] = [];
    for (const table of tables) {
        for (const field of table.fields || []) {
            if (!isSingleRelation(field) || field.relation?.fk === false) continue;
            const targetKey = keyById.get(String(field.relation?.table));
            if (targetKey) out.push(`ALTER TABLE ${qi(table.key)} ADD FOREIGN KEY (${qi(field.key)}) REFERENCES ${qi(targetKey)}(id)`);
        }
    }
    return out;
}
