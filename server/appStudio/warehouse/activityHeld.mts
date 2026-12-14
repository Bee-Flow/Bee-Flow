/**
 * What waits in the Activity list, in detail (activity.mts):
 *
 *   held rows        a refresh a check held back (refreshRun.mts `check_held`, the rows in the table's
 *                    next table): the rows changed, new and gone next to the live table
 *                    (goLive/recipeReconcile.mts publishCounts), each check the new rows fail as a
 *                    pattern ("120 rows have an empty Customer no."), up to three of the rows the first
 *                    failing check names, and the measures and screens that read the table.
 *   quarantine       the values a load set aside (quarantine.mts, `_bf_rejects`) per raw table: a
 *                    pattern per column and reason ("17 rows have an Amount that is not a number") and
 *                    up to three of the values that did not fit.
 *
 * Example rows are shown only when no column of the table holds or carries a person's value
 * (personalKeys.mts personalFieldsOf); otherwise the counts alone. Every read is the preview kind of
 * statement in the app's schema, read-only; a read that fails leaves its part out (null), never the list.
 * Nothing here goes to the AI model.
 */

import { nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { parseRecipeExpr, recipeExprSql } from '../../core/dataEngine/recipeDialect.mts';
import { publishCounts } from '../goLive/recipeReconcile.mts';
import { usedByOf } from './dataModelView.mts';
import { checkSql } from './modelChecks.mts';
import type { ModelApp, ModelDeps } from './modelTables.mts';
import { personalFieldsOf } from './personalKeys.mts';
import { rejectCodeOf } from './rawRows.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' && v ? v : dflt);
const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);

/** Example rows a waiting item shows at most. */
export const EXAMPLE_ROWS = 3;
/** Columns an example row shows at most. */
const EXAMPLE_COLUMNS = 6;

/** What rows that wait have in common, as data a screen puts in words (studio_activity.pattern.<kind>). */
export type Pattern = {
    kind: 'not_null' | 'unique' | 'allowed_values' | 'row_count' | 'expression' | 'relationship' | 'quarantine';
    /** Rows it is true of (row_count: the rows of the new table). */
    n: number;
    /** The column's name. */
    field?: string;
    /** The check's own name, when it has one; an expression check without one: its expression. */
    name?: string;
    /** The other table of a relationship check. */
    table?: string;
    min?: number | null;
    max?: number | null;
    /** Quarantine: why the value could not be stored, as a code (studio_warehouse.reject.<code>) and in English. */
    code?: string | null;
    reason?: string;
};

export type Examples = { columns: Array<{ key: string; name: string }>; rows: Array<Record<string, string | number | boolean | null>> };
export type HeldCounts = { rowsLive: number; rowsNext: number; changed: number; added: number; removed: number };
export type HeldDetail = {
    counts: HeldCounts | null;
    patterns: Pattern[];
    examples: Examples | null;
    /** True when a column of the table is personal: the counts alone, no rows. */
    examplesHidden: boolean;
    /** What reads the table, by name: the figures and screens the new rows would move. */
    measures: string[];
    screens: string[];
};

type Read = ModelDeps['read'];

const nameOfField = (t: Obj, key: string): string => {
    const f = fieldsOf(t).find((x) => x.key === key);
    return str(f?.name, key);
};
const tableNamed = (model: Obj, ref: unknown): Obj | null => (Array.isArray(model.tables) ? model.tables.filter(isObject) : []).find((x) => x.id === ref || x.key === ref) ?? null;

const plain = (v: unknown): string | number | boolean | null => {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
    return JSON.stringify(v);
};

/** The pattern of one failing check over the new rows. */
function patternOf(model: Obj, t: Obj, c: Obj, failing: number, rowsNext: number | null): Pattern {
    const name = typeof c.name === 'string' && c.name ? { name: c.name } : {};
    const field = typeof c.field === 'string' ? { field: nameOfField(t, c.field) } : {};
    switch (c.kind) {
        case 'not_null': return { kind: 'not_null', n: failing, ...field, ...name };
        case 'unique':
        case 'grain': return { kind: 'unique', n: failing, field: (Array.isArray(c.fields) ? c.fields.map(String) : []).map((k) => nameOfField(t, k)).join(', '), ...name };
        case 'allowed_values': return { kind: 'allowed_values', n: failing, ...field, ...name };
        case 'row_count': return { kind: 'row_count', n: rowsNext ?? 0, min: typeof c.min === 'number' ? c.min : null, max: typeof c.max === 'number' ? c.max : null, ...name };
        case 'expression': return { kind: 'expression', n: failing, name: str(c.name, str(c.expr)) };
        default: return { kind: 'relationship', n: failing, ...field, table: str(tableNamed(model, c.table)?.name, str(c.table)), ...name };
    }
}

/** The statement of the rows of `on` that fail check `c` (no statement for a row count), the columns shown, at most EXAMPLE_ROWS. */
export function failingRowsSql(model: Obj, t: Obj, c: Obj, on: string): { sql: string; params: unknown[]; columns: string[] } | null {
    const columns = fieldsOf(t).map((f) => String(f.key)).slice(0, EXAMPLE_COLUMNS);
    if (!columns.length) return null;
    const m = (k: string): string => `"m".${qi(k)}`;
    const head = `SELECT ${columns.map((k) => `${m(k)} AS ${qi(k)}`).join(', ')} FROM ${qi(on)} AS "m" WHERE `;
    const tail = ` ORDER BY ${m(columns[0])} LIMIT ${EXAMPLE_ROWS}`;
    const keys = new Set(fieldsOf(t).map((f) => String(f.key)));
    const at = (where: string, params: unknown[] = []) => ({ sql: `${head}${where}${tail}`, params, columns });
    switch (c.kind) {
        case 'not_null': return at(`${m(String(c.field))} IS NULL`);
        case 'unique':
        case 'grain': {
            const fs = (Array.isArray(c.fields) ? c.fields.map(String) : []).filter((k) => keys.has(k));
            if (!fs.length) return null;
            return at(`(${fs.map(m).join(', ')}) IN (SELECT ${fs.map(qi).join(', ')} FROM ${qi(on)} GROUP BY ${fs.map(qi).join(', ')} HAVING count(*) > 1)`);
        }
        case 'allowed_values': return at(`${m(String(c.field))} IS NOT NULL AND CAST(${m(String(c.field))} AS text) NOT IN (SELECT jsonb_array_elements_text(?::jsonb))`, [JSON.stringify((Array.isArray(c.values) ? c.values : []).map(String))]);
        case 'expression': {
            const p = parseRecipeExpr(c.expr);
            if (!p.ok) return null;
            const part = recipeExprSql(p.node, (name) => (keys.has(name) ? m(name) : null));
            return at(`(${part.sql}) IS NOT TRUE`, part.params);
        }
        case 'relationship': {
            const other = tableNamed(model, c.table);
            if (!other) return null;
            const live = other.layer === 'raw' ? ' AND "o"."_bf_deleted_at" IS NULL' : '';
            return at(`${m(String(c.field))} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${qi(String(other.key))} AS "o" WHERE CAST("o".${qi(String(c.toField))} AS text) = CAST(${m(String(c.field))} AS text)${live})`);
        }
        default: return null;
    }
}

const hasPersonal = (model: Obj, t: Obj): boolean => Object.keys(personalFieldsOf(model, t)).length > 0;

async function present(app: ModelApp, read: Read, table: string): Promise<boolean> {
    return (await read(app, 'SELECT to_regclass(?) IS NOT NULL AS present', [qi(table)]))[0]?.present === true;
}

async function heldCounts(app: ModelApp, read: Read, t: Obj, next: string): Promise<HeldCounts | null> {
    const run = async (sql: string, params: unknown[] = []) => ({ rows: await read(app, sql, params), changes: 0 });
    const live = await present(app, read, str(t.key)) ? str(t.key) : null;
    const c = await publishCounts(run, live, { sql: `SELECT * FROM ${qi(next)}`, params: [] }, { liveDef: t, draftDef: t });
    return { rowsLive: c.rowsLive, rowsNext: c.rowsNext, changed: c.changed, added: c.added, removed: c.removed };
}

type Failing = { check: Obj; failing: number };

/** Every check of the table run over the new rows: those that fail, the blocking ones first. */
async function failingChecks(app: ModelApp, read: Read, model: Obj, t: Obj, next: string): Promise<Failing[]> {
    const out: Failing[] = [];
    for (const c of (Array.isArray(t.checks) ? t.checks.filter(isObject) : [])) {
        const q = checkSql(model, t, c, next);
        const n = Number((await read(app, q.sql, q.params))[0]?.n ?? 0);
        if (n > 0) out.push({ check: c, failing: n });
    }
    return out.sort((a, b) => Number(b.check.severity === 'block') - Number(a.check.severity === 'block'));
}

async function heldExamples(app: ModelApp, read: Read, at: { model: Obj; t: Obj; next: string }, failing: Failing[]): Promise<Examples | null> {
    const { model, t, next } = at;
    for (const f of failing) {
        const q = failingRowsSql(model, t, f.check, next);
        if (!q) continue;
        const rows = await read(app, q.sql, q.params);
        return { columns: q.columns.map((key) => ({ key, name: nameOfField(t, key) })), rows: rows.map((r) => Object.fromEntries(q.columns.map((k) => [k, plain(r[k])]))) };
    }
    return null;
}

const orNull = async <T,>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch { return null; } };

/** The detail of rows a check held back for model table `t` (the header). */
export async function heldDetail(app: ModelApp, model: Obj, t: Obj, read: Read): Promise<HeldDetail> {
    const next = nextTableName(str(t.id));
    const counts = await orNull(heldCounts(app, read, t, next));
    const failing = (await orNull(failingChecks(app, read, model, t, next))) ?? [];
    const hidden = hasPersonal(model, t);
    const examples = hidden ? null : await orNull(heldExamples(app, read, { model, t, next }, failing));
    const used = usedByOf(model, str(t.id), app.definition ?? null);
    return {
        counts,
        patterns: failing.map((f) => patternOf(model, t, f.check, f.failing, counts?.rowsNext ?? null)),
        examples: examples && examples.rows.length ? examples : null,
        examplesHidden: hidden,
        measures: used.filter((u) => u.kind === 'measure').map((u) => u.name),
        screens: used.filter((u) => u.kind === 'screen').map((u) => u.name),
    };
}

export type QuarantineWait = { tableId: string; since: string | null; total: number; patterns: Pattern[]; examples: Examples | null; examplesHidden: boolean };

const isoOf = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

/** The values set aside per raw table `rawIds` (the header): patterns per column and reason, examples of the largest. */
export async function quarantineWaits(app: ModelApp, model: Obj, rawIds: readonly string[], read: Read): Promise<QuarantineWait[]> {
    if (!rawIds.length || !(await orNull(present(app, read, '_bf_rejects')))) return [];
    const groups = await read(app, `SELECT table_id, field, reason, COUNT(*) AS n, MIN(created_at) AS since FROM "_bf_rejects" WHERE table_id IN (SELECT jsonb_array_elements_text(?::jsonb)) GROUP BY table_id, field, reason ORDER BY n DESC, table_id, field`, [JSON.stringify(rawIds)]);
    const out: QuarantineWait[] = [];
    for (const id of rawIds) {
        const mine = groups.filter((g) => String(g.table_id) === id);
        const t = tableNamed(model, id);
        if (!mine.length || !t) continue;
        const hidden = hasPersonal(model, t);
        const top = mine[0];
        const cells = hidden ? [] : await read(app, `SELECT cell_text FROM "_bf_rejects" WHERE table_id = ? AND field = ? AND reason = ? ORDER BY created_at DESC, row_key LIMIT ${EXAMPLE_ROWS}`, [id, top.field, top.reason]);
        const field = String(top.field);
        out.push({
            tableId: id,
            since: mine.map((g) => isoOf(g.since)).filter((x): x is string => !!x).sort()[0] ?? null,
            total: mine.reduce((n, g) => n + Number(g.n), 0),
            patterns: mine.map((g) => ({ kind: 'quarantine' as const, n: Number(g.n), field: nameOfField(t, String(g.field)), code: rejectCodeOf(String(g.reason)), reason: String(g.reason) })),
            examples: cells.length ? { columns: [{ key: field, name: nameOfField(t, field) }], rows: cells.map((c) => ({ [field]: plain(c.cell_text) })) } : null,
            examplesHidden: hidden,
        });
    }
    return out;
}
