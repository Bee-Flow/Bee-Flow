/**
 * The checks of a model table (`table.checks`) and its freshness (`table.freshness`): what a refresh
 * asks of the rows it built, before they take the live table's place (refreshRun.mts).
 *
 *   { kind: "not_null", field, severity }              rows where the field is empty
 *   { kind: "unique", fields: [...], severity }         rows whose values repeat another row's
 *   { kind: "grain", fields: [...], label?, severity }  what one row is ("one row per customer"): rows whose
 *                                                       values repeat another row's, like unique; at most one
 *                                                       per table, `label` the words a person reads for a row
 *   { kind: "allowed_values", field, values, severity } rows whose value is none of `values` (empty passes)
 *   { kind: "row_count", min?, max?, severity }         the number of rows outside min…max (0 or 1)
 *   { kind: "expression", expr, severity }              rows where the expression (recipe dialect,
 *                                                       recipeDialect.mts) is not true
 *   { kind: "relationship", field, table, toField, severity }
 *                                                       rows whose value is not in `toField` of `table`
 *                                                       (a table of this app a recipe can read)
 *   severity "block": a failing check keeps the old table; the refresh waits for the owner, who lets
 *   the new rows through or not. "warn": the new rows take its place and the run says which check
 *   failed. Each check may have a `name` a person reads. At most 50 checks.
 *
 *   freshness: { warnAfterMinutes?, errorAfterMinutes? }: how old the data of a model table may get
 *   before it counts as behind and late (shown beside the table; nothing is held for it). The age
 *   is read on the clock of the sources (freshness.mts): how far behind the raw tables it reads
 *   are, and at least the time since its last refresh when they changed after it began.
 *
 * A result holds counts only, never a value of a row. Every name is one of the table's fields (or of
 * the table a relationship names), quoted; every value is bound; an expression is built from its
 * parsed tree only.
 */

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { parseRecipeExpr, recipeExprSql, typeOfExpr } from '../../core/dataEngine/recipeDialect.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);

export const CHECK_KINDS: readonly string[] = Object.freeze(['not_null', 'unique', 'grain', 'allowed_values', 'row_count', 'expression', 'relationship']);
export const CHECK_SEVERITIES: readonly string[] = Object.freeze(['warn', 'block']);
const MAX_CHECKS = 50;
const MAX_VALUES = 100;
const KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
    not_null: ['field'], unique: ['fields'], grain: ['fields', 'label'], allowed_values: ['field', 'values'], row_count: ['min', 'max'],
    expression: ['expr'], relationship: ['field', 'table', 'toField'],
});

const fieldKeys = (t: Obj): Set<string> => new Set((Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => String(f.key)));
const fieldType = (t: Obj, key: string): string | null => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).find((f) => f.key === key)?.type as string ?? null;

/** The table of the model a relationship may point at: another table with its own storage (never itself, never linked). */
function relationTable(model: unknown, self: Obj, ref: unknown): Obj | null {
    if (typeof ref !== 'string' || !ref) return null;
    return tablesOf(model).find((t) => (t.id === ref || t.key === ref) && t.id !== self.id && (t.source === undefined || t.source === null)) ?? null;
}

/** A list of 1 to 8 different fields of the table (a unique check, a grain). */
function fieldsErrors(c: Obj, keys: Set<string>, where: string): string[] {
    const ok = Array.isArray(c.fields) && c.fields.length >= 1 && c.fields.length <= 8 && c.fields.every((f) => typeof f === 'string' && keys.has(f)) && new Set(c.fields).size === c.fields.length;
    return ok ? [] : [`${where}.fields must list 1 to 8 different fields of the table`];
}

type KindCheck = (c: Obj, at: { model: unknown; table: Obj; keys: Set<string>; field: boolean; where: string }) => string[];

const FIELD_NEEDED = (where: string): string => `${where}.field must be a field of the table`;
const wholeOrUnset = (v: unknown): boolean => v === undefined || (Number.isInteger(v) && (v as number) >= 0);

/** What is wrong with a check of each kind (its own words; `field`: whether `c.field` is a field of the table). */
const KIND_CHECKS: Readonly<Record<string, KindCheck>> = Object.freeze({
    not_null: (_c, { field, where }) => (field ? [] : [FIELD_NEEDED(where)]),
    unique: (c, { keys, where }) => fieldsErrors(c, keys, where),
    grain: (c, { keys, where }) => [
        ...fieldsErrors(c, keys, where),
        ...(c.label === undefined || (typeof c.label === 'string' && c.label.trim() && c.label.length <= 120) ? [] : [`${where}.label must be a text of 1 to 120 characters`]),
    ],
    allowed_values: (c, { field, where }) => {
        const ok = Array.isArray(c.values) && c.values.length >= 1 && c.values.length <= MAX_VALUES && c.values.every((v) => ['string', 'number', 'boolean'].includes(typeof v));
        return [...(field ? [] : [FIELD_NEEDED(where)]), ...(ok ? [] : [`${where}.values must list 1 to ${MAX_VALUES} plain values`])];
    },
    row_count: (c, { where }) => (wholeOrUnset(c.min) && wholeOrUnset(c.max) && (c.min !== undefined || c.max !== undefined) ? [] : [`${where} needs min, max or both, whole numbers from 0`]),
    expression: (c, { table, keys, where }) => {
        const p = parseRecipeExpr(c.expr);
        if (!p.ok) return [`${where}.expr: ${p.error}`];
        const typed = typeOfExpr(p.node, (name) => (keys.has(name) ? (fieldType(table, name) as never) : null));
        if (typed.errors.length) return typed.errors.map((e) => `${where}.expr: ${e}`);
        return typed.type === 'bool' || typed.type === 'any' ? [] : [`${where}.expr must say yes or no about a row`];
    },
    relationship: (c, { model, table, field, where }) => {
        const other = relationTable(model, table, c.table);
        if (!field || !other) return [`${where} needs field (a field of the table) and table (another table of this app)`];
        return typeof c.toField === 'string' && fieldKeys(other).has(c.toField) ? [] : [`${where}.toField must be a field of ${String(other.key)}`];
    },
});

function kindErrors(model: unknown, table: Obj, c: Obj, where: string): string[] {
    const check = Object.hasOwn(KIND_CHECKS, String(c.kind)) ? KIND_CHECKS[String(c.kind)] : null;
    if (!check) return [`${where}.kind must be one of ${CHECK_KINDS.join(', ')}`];
    const keys = fieldKeys(table);
    return check(c, { model, table, keys, field: typeof c.field === 'string' && keys.has(c.field), where });
}

/** The sentences of what is wrong with a model table's checks and freshness. */
export function checksErrors(model: unknown, table: Obj, where: string): string[] {
    const out: string[] = [];
    if (table.checks !== undefined) {
        const checks = table.checks;
        if (!Array.isArray(checks) || checks.length > MAX_CHECKS) return [`${where}.checks must list at most ${MAX_CHECKS} checks`];
        checks.forEach((c, i) => {
            const w = `${where}.checks[${i}]`;
            if (!isObject(c)) { out.push(`${w} must be an object`); return; }
            const allowed = ['kind', 'severity', 'name', ...(KEYS[String(c.kind)] ?? [])];
            const extra = Object.keys(c).filter((k) => !allowed.includes(k));
            if (extra.length) out.push(`${w} has unknown keys: ${extra.join(', ')}`);
            if (!CHECK_SEVERITIES.includes(String(c.severity))) out.push(`${w}.severity must be "warn" or "block"`);
            if (c.name !== undefined && (typeof c.name !== 'string' || c.name.length > 120)) out.push(`${w}.name must be a short text`);
            out.push(...kindErrors(model, table, c, w));
        });
        if (checks.filter((c) => isObject(c) && c.kind === 'grain').length > 1) out.push(`${where}.checks says twice what one row is: keep one grain check`);
    }
    if (table.freshness !== undefined) {
        const f = table.freshness;
        const mins = (v: unknown) => v === undefined || (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 525600);
        if (!isObject(f) || Object.keys(f).some((k) => k !== 'warnAfterMinutes' && k !== 'errorAfterMinutes') || !mins(f.warnAfterMinutes) || !mins(f.errorAfterMinutes)) {
            out.push(`${where}.freshness must be { warnAfterMinutes?, errorAfterMinutes? }, whole minutes from 1 to 525600`);
        }
    }
    return out;
}

/** The SQL of one check over `on` (the table a refresh filled): one row with `n`, the rows (or 1) that fail it. */
export function checkSql(model: unknown, table: Obj, c: Obj, on: string): { sql: string; params: unknown[] } {
    const t = qi(on);
    switch (c.kind) {
        case 'not_null': return { sql: `SELECT count(*) AS n FROM ${t} WHERE ${qi(String(c.field))} IS NULL`, params: [] };
        case 'unique':
        case 'grain': {
            const cols = (c.fields as string[]).map(qi).join(', ');
            return { sql: `SELECT COALESCE(sum("c"), 0) AS n FROM (SELECT count(*) AS "c" FROM ${t} GROUP BY ${cols} HAVING count(*) > 1) AS "d"`, params: [] };
        }
        case 'allowed_values': {
            const values = (c.values as unknown[]).map(String);
            return { sql: `SELECT count(*) AS n FROM ${t} WHERE ${qi(String(c.field))} IS NOT NULL AND CAST(${qi(String(c.field))} AS text) NOT IN (SELECT jsonb_array_elements_text(?::jsonb))`, params: [JSON.stringify(values)] };
        }
        case 'row_count': {
            const conds = [...(c.min !== undefined ? ['count(*) < ?'] : []), ...(c.max !== undefined ? ['count(*) > ?'] : [])];
            return { sql: `SELECT CASE WHEN ${conds.join(' OR ')} THEN 1 ELSE 0 END AS n FROM ${t}`, params: [...(c.min !== undefined ? [c.min] : []), ...(c.max !== undefined ? [c.max] : [])] };
        }
        case 'expression': {
            const p = parseRecipeExpr(c.expr);
            if (!p.ok) throw new Error('expression check: no tree');
            const keys = fieldKeys(table);
            const part = recipeExprSql(p.node, (name) => (keys.has(name) ? qi(name) : null));
            return { sql: `SELECT count(*) AS n FROM ${t} WHERE (${part.sql}) IS NOT TRUE`, params: part.params };
        }
        default: {
            const other = relationTable(model, table, c.table) as Obj;
            const live = other.layer === 'raw' ? ' AND "o"."_bf_deleted_at" IS NULL' : '';
            return {
                sql: `SELECT count(*) AS n FROM ${t} AS "m" WHERE "m".${qi(String(c.field))} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${qi(String(other.key))} AS "o" WHERE CAST("o".${qi(String(c.toField))} AS text) = CAST("m".${qi(String(c.field))} AS text)${live})`,
                params: [],
            };
        }
    }
}

export type Grain = { fields: string[]; label: string | null; severity: string };

/** What one row of a model table is (its grain check), or null when it does not say. */
export function grainOf(table: unknown): Grain | null {
    const c = isObject(table) && Array.isArray(table.checks) ? table.checks.find((x) => isObject(x) && x.kind === 'grain') : null;
    if (!isObject(c) || !Array.isArray(c.fields)) return null;
    return { fields: c.fields.map(String), label: typeof c.label === 'string' ? c.label : null, severity: String(c.severity) };
}

/**
 * The checks of a table with its grain set to `grain` (a grain check of severity `block` unless
 * said), or taken away with no fields; the other checks stay as they are, in their order.
 */
export function checksWithGrain(table: Obj, grain: { fields: string[]; label?: string | null; severity?: string }): Obj[] {
    const others = (Array.isArray(table.checks) ? table.checks : []).filter((c): c is Obj => isObject(c) && c.kind !== 'grain');
    if (!grain.fields.length) return others;
    const label = typeof grain.label === 'string' && grain.label.trim() ? { label: grain.label.trim() } : {};
    return [{ kind: 'grain', fields: [...grain.fields], ...label, severity: grain.severity ?? 'block' }, ...others];
}

export type CheckResult = { index: number; kind: string; name: string | null; severity: string; failing: number };

/** The checks that ask each row on its own: run over the rows a refresh in parts wrote, they answer for those rows. */
const ROW_CHECKS: ReadonlySet<string> = new Set(['not_null', 'allowed_values', 'expression', 'relationship']);

/**
 * Run every check of model table `table` over table `on`: the counts, never a value. A refresh in
 * parts gives `{ rows, whole }`: the checks of one row at a time read only the rows it wrote, the
 * others (unique, grain, row count) the whole table they are now part of.
 */
export async function runChecks(run: (sql: string, params?: unknown[]) => Promise<{ rows: Obj[] }>, model: unknown, table: Obj, on: string | { rows: string; whole: string }): Promise<CheckResult[]> {
    if (!isModelTable(table) || !Array.isArray(table.checks)) return [];
    const out: CheckResult[] = [];
    for (const [index, c] of (table.checks as unknown[]).entries()) {
        if (!isObject(c)) continue;
        const over = typeof on === 'string' ? on : (ROW_CHECKS.has(String(c.kind)) ? on.rows : on.whole);
        const q = checkSql(model, table, c, over);
        const n = Number((await run(q.sql, q.params)).rows[0]?.n ?? 0);
        out.push({ index, kind: String(c.kind), name: typeof c.name === 'string' ? c.name : null, severity: String(c.severity), failing: n });
    }
    return out;
}

/** The checks that failed as one sentence of counts: what a run says ("2 checks failed: …"). */
export function failedText(results: readonly CheckResult[]): string {
    const failed = results.filter((r) => r.failing > 0);
    const kindText = (kind: string): string => (kind === 'grain' ? 'one row per its grain' : kind.replace('_', ' '));
    const one = (r: CheckResult): string => `${r.name ? `"${r.name}"` : `${kindText(r.kind)} (check ${r.index + 1})`}: ${r.kind === 'row_count' ? 'the number of rows is outside its range' : `${r.failing} row(s)`}`;
    return `${failed.length} check(s) failed: ${failed.map(one).join('; ')}.`;
}

export type Freshness = 'fresh' | 'behind' | 'late' | 'unknown';

/** How old the data of a model table is now (seconds): its sources' lag when nothing changed since its last refresh began, else at least the time since that refresh ended. */
function ageSeconds(lastDoneAt: string, now: number, sourceLagSeconds: number | null, inputs?: { changedAt: number | null; refreshStartedAt: string | null }): number {
    const sinceRefresh = (now - Date.parse(lastDoneAt)) / 1000;
    if (!inputs || sourceLagSeconds === null) return Math.max(sinceRefresh, sourceLagSeconds ?? 0);
    const began = Date.parse(inputs.refreshStartedAt ?? lastDoneAt);
    const unchanged = Number.isFinite(began) && (inputs.changedAt === null || inputs.changedAt <= began);
    return unchanged ? sourceLagSeconds : Math.max(sinceRefresh, sourceLagSeconds);
}

/**
 * How fresh a model table is, on the clock of the sources (freshness.mts): its data is as old as
 * how far behind the stalest raw table it reads is now (`sourceLagSeconds`, null when none of them
 * has a lag yet), and, when one of those raw tables changed after its last refresh began, at least
 * the time since that refresh ended. So a table whose source stops loading turns behind and late
 * with it, and a table whose sources load on time but change nothing stays as fresh as they are.
 *
 * `inputs`: when the raw tables it reads last changed (`changedAt`, ms; null: no change seen) and
 * when the last refresh began (`refreshStartedAt`). Without it, or without a lag of the raw tables,
 * the time since the last refresh counts.
 */
export function freshnessOf(table: Obj, lastDoneAt: string | null, now = Date.now(), sourceLagSeconds: number | null = null, inputs?: { changedAt: number | null; refreshStartedAt: string | null }): Freshness {
    const f = isObject(table.freshness) ? table.freshness : null;
    if (!f) return 'unknown';
    if (!lastDoneAt) return 'late';
    const mins = ageSeconds(lastDoneAt, now, sourceLagSeconds, inputs) / 60;
    if (typeof f.errorAfterMinutes === 'number' && mins > f.errorAfterMinutes) return 'late';
    if (typeof f.warnAfterMinutes === 'number' && mins > f.warnAfterMinutes) return 'behind';
    return 'fresh';
}

/** A check of a model table as the screen lists it (CHECK_KINDS names the kinds; `label`: a grain's words for a row). */
export type CheckView = {
    kind: string; severity: string; name: string | null; field: string | null; fields: string[]; label: string | null;
    values: Array<string | number | boolean>; min: number | null; max: number | null; expr: string | null; table: string | null; toField: string | null;
};

const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function checkViewOf(c: Obj): CheckView {
    return {
        kind: str(c.kind), severity: str(c.severity, 'warn'), name: typeof c.name === 'string' && c.name ? c.name : null,
        field: typeof c.field === 'string' ? c.field : null, fields: Array.isArray(c.fields) ? c.fields.map(String) : [], label: typeof c.label === 'string' && c.label ? c.label : null,
        values: Array.isArray(c.values) ? c.values.filter((v): v is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof v)) : [],
        min: numOrNull(c.min), max: numOrNull(c.max), expr: typeof c.expr === 'string' ? c.expr : null,
        table: typeof c.table === 'string' ? c.table : null, toField: typeof c.toField === 'string' ? c.toField : null,
    };
}
