/**
 * Guarded updates of many stored rows by id: every row gets the values it carries, but only a row
 * whose stored value differs in at least one of those fields is written (`IS DISTINCT FROM` on
 * Postgres, `IS NOT` on SQLite). A row whose values are already stored is not touched: no
 * `updated_at` change, and it is not counted as changed. The keyed upsert (upsertByKey.mts) and
 * the derive backfill (derive/deriveBackfill.mts) write their changed rows through here.
 *
 * SPLIT TO THE ENGINE'S LIMIT. An engine's `batch()` takes at most MAX_BATCH_STATEMENTS statements
 * (stores/lib/appEngineLimits.mts) and refuses more; the statements go in batches of at most that.
 *
 *   Postgres: SET-BASED, one UPDATE … FROM jsonb_populate_recordset per SET_ROWS rows with the same
 *   fields. The rows travel as one JSON parameter, read as the table's own row type, so every
 *   value is compared and stored in the column's type exactly as a bound parameter of the
 *   per-row form would be. The guard is the same, per row. A page of a thousand rows is then two
 *   statements in ONE batch, so one transaction.
 *   SQLite: one guarded UPDATE per row (compileGuardedUpdate), in batches of MAX_BATCH_STATEMENTS;
 *   more rows than that are more than one transaction.
 *
 * Answers how many rows really changed, per set of rows the caller hands in (a caller counts some
 * rows apart). A failure after some batches committed throws with `changed` on the error: what
 * those batches changed, per set.
 */

import { createRequire } from 'node:module';
import { MAX_BATCH_STATEMENTS } from '../../stores/lib/appEngineLimits.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Field = { key: string; type?: string; name?: string };
export type GuardedTable = { key: string; fields?: Field[] };
export type Statement = { sql: string; params: unknown[] };
/** One row to update: its id and the values it should hold. */
export type GuardedRow = { id: string; values: Obj; expected?: Record<string, string | null> };
export type GuardedDeps = {
    dialect: string;
    /** One batch of statements, run in one transaction by the app's engine. */
    batch: (statements: Statement[]) => Promise<unknown>;
};
/** A failure part-way: what the batches that committed changed, per set. */
export type GuardedFailure = Error & { changed?: number[] };

/** Rows per set-based statement (Postgres). */
export const SET_ROWS = MAX_BATCH_STATEMENTS;

const base = nodeRequire('../../core/dataEngine/queryCompilerBase') as {
    qi: (n: string) => string;
    coerceValue: (v: unknown, f: Field, dialect: string) => unknown;
    fieldMap: (t: GuardedTable) => Map<string, Field>;
};

/** The fields of `values` an update writes: fields of the table that are stored, no computed or autonumber field. */
export function writableColumns(table: GuardedTable, values: Obj, fields: Map<string, Field> = base.fieldMap(table)): string[] {
    return Object.keys(values).filter((k) => fields.has(k) && fields.get(k)?.type !== 'computed' && fields.get(k)?.type !== 'autonumber');
}

/** The guarded UPDATE of one row (null when it carries no field an update writes). */
export function compileGuardedUpdate(table: GuardedTable, id: string, values: Obj, dialect: string, expected?: GuardedRow['expected']): Statement | null {
    const fields = base.fieldMap(table);
    const cols = writableColumns(table, values, fields);
    if (!cols.length) return null;
    const vals = cols.map((k) => base.coerceValue(values[k], fields.get(k) as Field, dialect));
    const distinct = cols.map((k) => (dialect === 'pg' ? `${base.qi(k)} IS DISTINCT FROM ?` : `${base.qi(k)} IS NOT ?`)).join(' OR ');
    const checks = Object.entries(expected ?? {});
    const equal = dialect === 'pg' ? 'IS NOT DISTINCT FROM' : 'IS';
    const guard = checks.map(([key]) => ` AND CAST(${base.qi(key)} AS TEXT) ${equal} ?`).join('');
    return {
        sql: `UPDATE ${base.qi(table.key)} SET ${base.qi('updated_at')} = ?, ${cols.map((k) => `${base.qi(k)} = ?`).join(', ')} WHERE ${base.qi('id')} = ? AND (${distinct})${guard}`,
        params: [new Date().toISOString(), ...vals, id, ...vals, ...checks.map(([, value]) => value)],
    };
}

/**
 * The guarded UPDATE of many rows that carry the same fields `cols`, set-based (Postgres only).
 * The ids must be distinct: of two source rows for one stored row Postgres would apply either.
 */
export function compileSetUpdate(table: GuardedTable, rows: GuardedRow[], cols: string[]): Statement {
    const fields = base.fieldMap(table);
    const data = rows.map((r) => {
        const out: Obj = { id: r.id };
        for (const k of cols) out[k] = base.coerceValue(r.values[k], fields.get(k) as Field, 'pg');
        return out;
    });
    const t = base.qi(table.key);
    const set = cols.map((k) => `${base.qi(k)} = bf_v.${base.qi(k)}`).join(', ');
    const distinct = cols.map((k) => `bf_t.${base.qi(k)} IS DISTINCT FROM bf_v.${base.qi(k)}`).join(' OR ');
    const expected = Object.keys(rows[0]?.expected ?? {});
    const snapshot = expected.length ? ' CROSS JOIN (SELECT ?::jsonb AS rows) AS bf_s' : '';
    const guard = expected.map((key) => ` AND CAST(bf_t.${base.qi(key)} AS TEXT) IS NOT DISTINCT FROM (bf_s.rows -> bf_t.id ->> ?::text)`).join('');
    const params = expected.length ? [JSON.stringify(Object.fromEntries(rows.map((r) => [r.id, r.expected]))), ...expected] : [];
    return {
        sql: `UPDATE ${t} AS bf_t SET ${base.qi('updated_at')} = ?, ${set} FROM jsonb_populate_recordset(NULL::${t}, ?::jsonb) AS bf_v`
            + `${snapshot} WHERE bf_t.${base.qi('id')} = bf_v.${base.qi('id')} AND (${distinct})${guard}`,
        params: [new Date().toISOString(), JSON.stringify(data), ...params],
    };
}

type Planned = { statement: Statement; set: number };

/** The rows of one set by the fields they carry, in chunks of SET_ROWS rows with distinct ids. */
function setChunks(table: GuardedTable, rows: GuardedRow[]): Array<{ cols: string[]; rows: GuardedRow[] }> {
    const fields = base.fieldMap(table);
    const groups = new Map<string, { cols: string[]; chunks: Array<{ rows: GuardedRow[]; ids: Set<string> }> }>();
    for (const row of rows) {
        const cols = writableColumns(table, row.values, fields);
        if (!cols.length) continue;
        const sig = JSON.stringify([cols, Object.keys(row.expected ?? {})]);
        const group = groups.get(sig) ?? { cols, chunks: [] };
        groups.set(sig, group);
        let open = group.chunks[group.chunks.length - 1];
        if (!open || open.rows.length >= SET_ROWS || open.ids.has(row.id)) {
            open = { rows: [], ids: new Set() };
            group.chunks.push(open);
        }
        open.rows.push(row);
        open.ids.add(row.id);
    }
    return [...groups.values()].flatMap((g) => g.chunks.map((c) => ({ cols: g.cols, rows: c.rows })));
}

/** Every statement of every set, in order, with the set it belongs to. */
export function planGuardedUpdates(table: GuardedTable, sets: GuardedRow[][], dialect: string): Planned[] {
    const out: Planned[] = [];
    sets.forEach((rows, set) => {
        if (dialect === 'pg') {
            for (const chunk of setChunks(table, rows)) out.push({ statement: compileSetUpdate(table, chunk.rows, chunk.cols), set });
            return;
        }
        for (const row of rows) {
            const statement = compileGuardedUpdate(table, row.id, row.values, dialect, row.expected);
            if (statement) out.push({ statement, set });
        }
    });
    return out;
}

const changesAt = (results: unknown, i: number): number => (Array.isArray(results) ? Number((results[i] as { changes?: number })?.changes) || 0 : 0);

/** Update the rows of every set (see the header); answers how many rows really changed, per set. */
export async function runGuardedUpdates(table: GuardedTable, sets: GuardedRow[][], deps: GuardedDeps): Promise<number[]> {
    const changed = sets.map(() => 0);
    const planned = planGuardedUpdates(table, sets, deps.dialect);
    for (let at = 0; at < planned.length; at += MAX_BATCH_STATEMENTS) {
        const part = planned.slice(at, at + MAX_BATCH_STATEMENTS);
        let results: unknown;
        try {
            results = await deps.batch(part.map((p) => p.statement));
        } catch (e) {
            throw Object.assign(e instanceof Error ? e : new Error(String(e)), { changed: [...changed] }) as GuardedFailure;
        }
        part.forEach((p, i) => { changed[p.set] += changesAt(results, i); });
    }
    return changed;
}
