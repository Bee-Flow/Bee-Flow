/**
 * Rows into an app's test twin (./twin.mts): the test data and a test's own rows, inserted parents
 * first along the relations of the model (a relation to a row not in yet is filled in afterwards,
 * so self-references and cycles fit), each relative date resolved on the day of the database
 * and each `{ "$ref": "<table>.<key>" }` read as the id of the named row. A named row's id is
 * stable (`<prefix>_k_<key>`), so a test reads the same row every run.
 */

import { parentsFirst } from './seedCopies.mts';
import type { TxRun } from '../warehouse/erase.mts';
import { findTable, isObject, readRef, resolveDeep, tablesOf } from './fixtures.mts';
import type { Clock, Obj, Row, TableRef } from './fixtures.mts';
import { personaUserId } from './personas.mts';

export type Compile = (table: unknown, values: Obj, opts: Obj) => { sql: string; params: unknown[] };

/** Row ids of test data: stable, so a test reads the same row every run. */
export const rowId = (prefix: string, row: Row, i: number): string => (typeof row.$key === 'string' ? `${prefix}_k_${row.$key}` : `${prefix}_n_${i + 1}`);

/** The tables of the model with every table after the tables its relations point at. */
function tablesParentsFirst(model: unknown): TableRef[] {
    const tables = tablesOf(model);
    const byId = new Map(tables.map((t) => [t.id, t]));
    const edges: Array<{ child: string; parent: string }> = [];
    for (const t of tables) {
        for (const f of t.fields) {
            const rel = isObject(f.relation) ? f.relation : null;
            const parent = rel ? byId.get(String(rel.table ?? '')) : null;
            if (f.type === 'relation' && parent) edges.push({ child: t.key, parent: parent.key });
        }
    }
    const order = parentsFirst(tables.map((t) => t.key), edges);
    return order.map((k) => tables.find((t) => t.key === k)).filter((t): t is TableRef => !!t);
}

export type KeyMap = Map<string, Map<string, string>>;

/** Test data that does not fit the data model: the test is an error with this sentence. */
export class TestDataError extends Error {
    readonly key: string;
    readonly values: Record<string, string | number>;
    constructor(message: string, key: string, values: Record<string, string | number>) {
        super(message);
        this.key = key;
        this.values = values;
    }
}

function refId(model: unknown, keys: KeyMap, v: unknown, where: { table: string; field: string }): unknown {
    const ref = readRef(v);
    if (!ref) return v;
    const target = findTable(model, ref.table);
    const id = target ? keys.get(target.key)?.get(ref.key) : undefined;
    if (!id) throw new TestDataError(`A row of ${where.table} points at "${ref.table}.${ref.key}" in "${where.field}", and the test data has no such row.`, 'studio_tests.err_data_ref_missing', { table: where.table, field: where.field, ref: `${ref.table}.${ref.key}` });
    return id;
}

/**
 * Insert `rowsByTable` (by table id or key) into the twin on `run`, parents first, every relative
 * date resolved on `clock` and every `$ref` read through `keys` (which the inserted rows join).
 */
export type Insert = { twin: { ownerId: string; organizationId: string | null; model: Obj }; rowsByTable: Record<string, Row[]>; keys: KeyMap; clock: Clock; prefix: string; compile: Compile };

/** The keys of the rows to insert, so a row may point at a row of a later table, or a later row of its own. */
export function keysOf(model: Obj, wanted: Map<string, Row[]>, keys: KeyMap, prefix: string): void {
    for (const t of tablesOf(model)) {
        (wanted.get(t.key) ?? []).forEach((row, i) => {
            if (typeof row.$key !== 'string') return;
            const map = keys.get(t.key) ?? new Map<string, string>();
            map.set(row.$key, rowId(prefix, row, i));
            keys.set(t.key, map);
        });
    }
}

/** Rows by table id or key, as rows by the table's key (tables the model does not have are left out). */
export function wantedRows(model: Obj, rowsByTable: Record<string, Row[]>): Map<string, Row[]> {
    const wanted = new Map<string, Row[]>();
    for (const [ref, rows] of Object.entries(rowsByTable)) {
        const t = findTable(model, ref);
        if (t && rows.length) wanted.set(t.key, rows);
    }
    return wanted;
}

/** A database refusal of a row of test data that the data model allows to be named in a sentence. */
const ROW_REFUSALS = new Set(['relation_violation', 'required_value', 'unique_violation', 'invalid_value', '23503', '23502', '23505']);

/** A refusal of the database for a row of test data, as a sentence; anything else is thrown on. */
function refusalOf(e: unknown, where: { table: string; n: number }): unknown {
    const code = (e as { code?: unknown } | null)?.code;
    if (typeof code !== 'string' || !(ROW_REFUSALS.has(code) || code.startsWith('22'))) return e;
    const why = e instanceof Error && e.message ? e.message : code;
    return new TestDataError(`Row ${where.n} of ${where.table} does not fit the table: ${why}.`, 'studio_tests.err_data_row_refused', { table: where.table, n: where.n, why });
}

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const relationKeys = (t: TableRef): Set<string> => new Set(t.fields.filter((f) => f.type === 'relation').map((f) => String(f.key ?? '')));

type Later = { table: TableRef; id: string; n: number; values: Obj };

/** One row's values; a relation to a row this insert has not put in yet waits in `later`. */
function rowValues(ins: Insert, t: TableRef, row: Row, pending: ReadonlySet<string>): { now: Obj; later: Obj } {
    const relations = relationKeys(t);
    const now: Obj = {};
    const later: Obj = {};
    for (const [k, v] of Object.entries(row)) {
        if (k.startsWith('$')) continue;
        const value = refId(ins.twin.model, ins.keys, resolveDeep(v, ins.clock), { table: t.name, field: k });
        if (relations.has(k) && typeof value === 'string' && pending.has(value)) { later[k] = value; now[k] = null; } else now[k] = value;
    }
    return { now, later };
}

/**
 * Insert `rowsByTable` in two passes: every row first, a relation to a row not in yet left empty;
 * then those relations. So a row may point at a later row of its own table, and two tables may
 * point at each other. A row the database refuses is a TestDataError with a sentence.
 */
export async function insertRows(run: TxRun, ins: Insert): Promise<number> {
    const { twin, rowsByTable, keys, prefix, compile } = ins;
    const wanted = wantedRows(twin.model, rowsByTable);
    keysOf(twin.model, wanted, keys, prefix);
    const order = tablesParentsFirst(twin.model);
    const pending = new Set<string>(order.flatMap((t) => (wanted.get(t.key) ?? []).map((row, i) => rowId(prefix, row, i))));
    const later: Later[] = [];
    let n = 0;
    for (const t of order) {
        const rows = wanted.get(t.key) ?? [];
        const table = (twin.model.tables as Obj[]).find((x) => x.key === t.key);
        for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i];
            const id = rowId(prefix, row, i);
            const { now, later: wait } = rowValues(ins, t, row, pending);
            const createdBy = typeof row.$by === 'string' ? personaUserId(row.$by.slice('persona:'.length)) : twin.ownerId;
            const { sql, params } = compile(table, now, { id, createdBy, orgId: twin.organizationId, dialect: 'pg' });
            try { await run(sql, params); } catch (e) { throw refusalOf(e, { table: t.name, n: i + 1 }); }
            pending.delete(id);
            if (Object.keys(wait).length) later.push({ table: t, id, n: i + 1, values: wait });
            n += 1;
        }
    }
    for (const l of later) {
        const cols = Object.keys(l.values);
        try {
            await run(`UPDATE ${quoteIdent(l.table.key)} SET ${cols.map((c) => `${quoteIdent(c)} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => l.values[c]), l.id]);
        } catch (e) { throw refusalOf(e, { table: l.table.name, n: l.n }); }
    }
    return n;
}

/** The day and the moment on the database, in the app's zone (the engine sets it per transaction). */
export async function dbClock(run: TxRun): Promise<Clock> {
    const { rows } = await run(`SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS d, to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS n`);
    return { today: String(rows[0]?.d), now: String(rows[0]?.n) };
}
