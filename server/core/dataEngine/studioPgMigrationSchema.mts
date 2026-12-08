/**
 * Moving an App Studio app from SQLite to Postgres: the schema the app gets in Postgres
 * (studioPgMigration.mts is the whole move).
 *
 * The statements come from the planner every model save uses, planMigration(empty model, model),
 * so a moved app has the tables, junction tables, indexes and computed columns a new app with
 * the same model has. Two things differ on the way:
 *
 *   - A required field's column has no NOT NULL (fieldForDdl): old rows may hold NULL there, as
 *     a column added to a table with rows does. The app enforces requiredness, as it does there.
 *
 *   - The foreign keys of relation fields are added AFTER the rows are in. Rows are copied table
 *     by table, and a row may point at a row of a later table or of its own table; a foreign key
 *     that is checked per insert would refuse those. Added afterwards (without a name, so
 *     Postgres gives it the name it gives the inline form), the key checks every row at once.
 *
 * A stored computed field whose expression Postgres (or the planner) refuses is never changed on
 * the way: the move of the app fails, and the error names every such field and why
 * (studioPgMoveProblems.mts). The owner changes the field and saves, and that save moves the app.
 */

import { createRequire } from 'node:module';

import { MoveRefusedError, problemOf } from './studioPgMoveProblems.mts';
import type { MoveProblem } from './studioPgMoveProblems.mts';
import { topoOrder } from './dataModel/computedDeps.mts';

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

/** A stored computed field as the plain field of its result type (the column it would have without its expression). */
export function plainFieldOf(field: ModelField): ModelField {
    const { computed, ...rest } = field;
    const resultType = computed && computed.type;
    if (resultType === 'integer') return { ...rest, type: 'number', subtype: 'integer' };
    if (resultType === 'number') return { ...rest, type: 'number' };
    return { ...rest, type: 'text' };
}

/** The model with the given stored computed fields (by id) as plain fields: only to find which field Postgres refuses. */
function withPlainFields(model: DataModel, plainIds: ReadonlySet<string>): DataModel {
    if (plainIds.size === 0) return model;
    const tables = (Array.isArray(model.tables) ? model.tables : []).map((t) => ({
        ...t,
        fields: (t.fields || []).map((f) => (plainIds.has(f.id) && isStoredComputed(f) ? plainFieldOf(f) : f)),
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

/** The model the statements are planned from: columns as fieldForDdl plans them. */
function modelForDdl(model: DataModel, plainIds: ReadonlySet<string>): DataModel {
    const shaped = withPlainFields(model, plainIds);
    const tables = (shaped.tables || []).map((t) => ({ ...t, fields: (t.fields || []).map(fieldForDdl) }));
    return { ...shaped, tables };
}

export type PlanFn = (oldModel: unknown, newModel: unknown, opts: { dialect: string }) => { statements: string[] };
export type SchemaOpts = {
    /** The planner (a test hands in one that refuses); the one every model save uses by default. */
    plan?: PlanFn;
};

type StoredAt = { table: ModelTable; field: ModelField };

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

/**
 * Plan the schema for `model` with the stored computed fields in `plainIds` as plain columns,
 * and run every statement. Answers the error (of the planner or of a statement), or null. With
 * `keep` false nothing of it stays; a failure never leaves anything either.
 */
async function tryPlan(client: Queryable, model: DataModel, plainIds: ReadonlySet<string>, plan: PlanFn, keep: boolean): Promise<Error | null> {
    await client.query('SAVEPOINT studio_pg_schema');
    try {
        const { statements } = plan({ tables: [] }, modelForDdl(model, plainIds), { dialect: 'pg' });
        for (const sql of statements) await client.query(sql);
        await client.query(keep ? 'RELEASE SAVEPOINT studio_pg_schema' : 'ROLLBACK TO SAVEPOINT studio_pg_schema');
        return null;
    } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT studio_pg_schema');
        return asError(e);
    }
}

/** Every stored computed field of the model, per table in the order they read each other (what is read first). */
function storedFields(model: DataModel): StoredAt[] {
    const out: StoredAt[] = [];
    for (const table of physicalTables(model)) {
        const stored = (table.fields || []).filter(isStoredComputed);
        const byId = new Map(stored.map((f) => [f.id, f]));
        for (const id of topoOrder(table, stored.map((f) => f.id))) {
            const field = byId.get(id);
            if (field) out.push({ table, field });
        }
    }
    return out;
}

const placeOf = (s: StoredAt) => ({ table: s.table.key, tableId: s.table.id, field: s.field.key, fieldId: s.field.id });

/**
 * The schema could not be created as the model says. Which stored computed fields are to blame?
 *   - first every field on its own, every other one a plain column: what Postgres refuses there
 *     is that field's own expression;
 *   - then the others added one by one, in the order they read each other: a field that breaks
 *     what worked without it (it reads another stored field in a way Postgres does not take) is
 *     named too.
 * Throws `first` when the schema fails even with every stored computed field plain: then no field
 * is to blame and the database's error is the answer.
 */
async function diagnose(client: Queryable, model: DataModel, plan: PlanFn, first: Error): Promise<MoveProblem[]> {
    const stored = storedFields(model);
    const all = new Set(stored.map((s) => s.field.id));
    if (stored.length === 0 || await tryPlan(client, model, all, plan, false)) throw first;
    const problems: MoveProblem[] = [];
    const blamed = new Set<string>();
    for (const s of stored) {
        const others = new Set(all);
        others.delete(s.field.id);
        const err = await tryPlan(client, model, others, plan, false);
        if (err) { problems.push(problemOf(err, placeOf(s))); blamed.add(s.field.id); }
    }
    const plainIds = new Set(all);
    for (const s of stored) {
        if (blamed.has(s.field.id)) continue;
        plainIds.delete(s.field.id);
        const err = await tryPlan(client, model, plainIds, plan, false);
        if (err) { problems.push(problemOf(err, placeOf(s))); plainIds.add(s.field.id); }
    }
    if (problems.length === 0) throw first;
    return problems;
}

/**
 * Create the app's tables, junction tables and indexes in the schema the search path names,
 * exactly as the model says, or not at all: when Postgres (or the planner) refuses a stored
 * computed field, throws a MoveRefusedError that names every such field and why. Nothing of it
 * is left in the schema then, and the model is not touched.
 */
export async function createSchemaObjects(client: Queryable, model: DataModel, opts: SchemaOpts = {}): Promise<void> {
    const plan = opts.plan || planMigration;
    const err = await tryPlan(client, model, new Set(), plan, true);
    if (!err) return;
    const problems = await diagnose(client, model, plan, err);
    throw new MoveRefusedError(problems, { cause: err });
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
