/**
 * The pieces both measure compilers build from (measureCompiler.mts for one fact table and no
 * variants, measurePipeline.mts for the rest): the input of a base measure in the scan, its fold,
 * and the value of a measure over the folded row, calculations and their parameters included.
 */

import { createRequire } from 'node:module';
import { exprToSql, parseExpr, type ExprNode, type SqlPart } from '../exprTree.mts';
import { isCalc, calcTree, paramsOf, SEMI_ADDITIVE_FNS, ROW_EXPR_OPTIONS, type Measure } from './measureCalc.mts';
import type { PathJoins } from './measurePaths.mts';
import { fail, guarded, allOf } from './measureFilters.mts';

const nodeRequire = createRequire(import.meta.url);
const core = nodeRequire('../queryCompilerCore') as { qi(name: string): string };
const { AGG_FNS, PERCENTILE_FNS } = nodeRequire('../dataModel/vocabulary') as {
    AGG_FNS: readonly string[]; PERCENTILE_FNS: Readonly<Record<string, number>>;
};

export const { qi } = core;
export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export type BaseColumns = { value: SqlPart; where: SqlPart | null; rank: SqlPart | null };

/** The input value of a base measure: its field, its row expression, or 1 for a plain count. */
export function valueSql(m: Measure, joins: PathJoins): SqlPart {
    const agg = isObject(m.agg) ? m.agg : {};
    if (typeof agg.field === 'string') return { sql: guarded(() => joins.fieldSql(agg.field)), params: [] };
    if (typeof agg.expr === 'string') {
        const r = parseExpr(agg.expr, ROW_EXPR_OPTIONS);
        if (!r.ok) return fail(`measure "${String(m.key)}": its expr does not read: ${r.error}`);
        return guarded(() => exprToSql(r.node, (path) => (path.length === 1 ? { sql: joins.fieldSql(path[0]), params: [] } : null)));
    }
    return { sql: '1', params: [] };
}

/** The columns one base measure adds to the scan; `partition` is what a last / first value is kept per. */
export function baseColumns(m: Measure, joins: PathJoins, partitionSql: string[]): BaseColumns {
    const value = valueSql(m, joins);
    const where = allOf(m.where, joins, 'whereClauses', `the where of "${String(m.key)}"`);
    const agg = isObject(m.agg) ? m.agg : {};
    if (!SEMI_ADDITIVE_FNS.includes(agg.fn as string)) return { value, where, rank: null };
    // last / first: per group and key, the row that comes first by orderBy (rows outside the
    // measure's own where last), so the outer fold takes only that row.
    const order = guarded(() => joins.columnSql(String(agg.orderBy)));
    const per = (Array.isArray(agg.per) ? agg.per : []).map((p) => guarded(() => joins.columnSql(String(p))));
    const partition = [...partitionSql, ...per];
    const inWhere = where ? `CASE WHEN ${where.sql} THEN 0 ELSE 1 END, ` : '';
    const dir = agg.fn === 'last' ? 'DESC' : 'ASC';
    return {
        value,
        where,
        rank: {
            // The last period of a picture in time (measureTime.mts): every row of it counts, so the rank ties.
            sql: `${agg.lastPeriod === true ? 'RANK()' : 'ROW_NUMBER()'} OVER (${partition.length ? `PARTITION BY ${partition.join(', ')} ` : ''}ORDER BY ${inWhere}${order} ${dir} NULLS LAST)`,
            params: where ? [...where.params] : [],
        },
    };
}

export function aggFn(m: Measure): string {
    return String(isObject(m.agg) ? m.agg.fn : '');
}

/** Does the measure fold to a sum or a count (an empty period is then 0, not empty)? */
export function isAdditive(m: Measure): boolean {
    const fn = aggFn(m);
    return fn === 'sum' || fn === 'count';
}

/**
 * The fold of a base measure over `value`, counting the rows where `cond` holds: a double, or a
 * date as text (min / max of a date). A last / first value counts only the rank-1 row (`rank`).
 */
export function foldOver(m: Measure, value: string, cond: string, rank: string | null, isDate: boolean): string {
    const fn = aggFn(m);
    const filter = ` FILTER (WHERE ${cond})`;
    let expr: string;
    if (SEMI_ADDITIVE_FNS.includes(fn)) expr = `SUM(${value}) FILTER (WHERE ${cond} AND ${rank} = 1)`;
    else if (Object.hasOwn(PERCENTILE_FNS, fn)) expr = `PERCENTILE_DISC(${PERCENTILE_FNS[fn]}) WITHIN GROUP (ORDER BY ${value})${filter}`;
    else if (fn === 'countDistinct') expr = `COUNT(DISTINCT ${value})${filter}`;
    else if (AGG_FNS.includes(fn)) expr = `${fn.toUpperCase()}(${value})${filter}`;
    else return fail(`measure "${String(m.key)}" has an unknown aggregate: ${fn}`);
    return `CAST(${expr} AS ${isDate ? 'text' : 'double precision'})`;
}

/** The value of a parameter of a calculation: the query's own, else the measure's default. */
export function paramValue(m: Measure, name: string, given: Record<string, unknown>): number {
    if (Object.hasOwn(given, name)) {
        const v = given[name];
        if (typeof v !== 'number' || !Number.isFinite(v)) fail(`params.${name} is a number`);
        return v as number;
    }
    return paramsOf(m).find((p) => p.name === name)?.default ?? 0;
}

/** What calcSql reads: the measures by key, the column of a base measure, the query's params, the measures that answer a date. */
export type CalcCtx = {
    byKey: Map<string, Measure>;
    column: (key: string) => string;
    given: Record<string, unknown>;
    dates: ReadonlySet<string>;
};

/** The SQL of a measure over a folded row: a base measure's column, or its calculation. */
export function calcSql(key: string, ctx: CalcCtx, depth = 0): SqlPart {
    const m = ctx.byKey.get(key);
    if (!m) return fail(`unknown measure: ${key}`);
    if (!isCalc(m)) return { sql: ctx.column(key), params: [] };
    if (depth > 64) return fail(`measure "${key}": its calculations go too deep`);
    const tree = calcTree(m) as ExprNode | null;
    if (!tree) return fail(`measure "${key}": its calculation does not read`);
    const params = new Set(paramsOf(m).map((p) => p.name));
    return guarded(() => exprToSql(tree, (path) => {
        const name = path.join('.');
        if (params.has(name)) return { sql: 'CAST(? AS double precision)', params: [paramValue(m, name, ctx.given)] };
        if (ctx.dates.has(name)) return fail(`measure "${key}" calculates with "${name}", which is a date`);
        return calcSql(name, ctx, depth + 1);
    }));
}
