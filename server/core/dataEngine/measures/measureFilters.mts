/**
 * The filters of a measure query, and a measure's own `where`, compiled over the query's joins:
 *
 *   [{ field | path, op, value }]   ops: eq, neq, gt, gte, lt, lte, in, notIn, isNull, isNotNull
 *
 * Every value is a bound parameter, coerced to what its column holds (measurePaths.filterValue):
 * a value the column cannot compare with is a 422 that says why, never a database error. Also the
 * compiler's refusal (MeasureQueryError) and `guarded`, which turns the path and expression
 * compilers' own refusals into it.
 */

import { ExprSqlError, type SqlPart } from '../exprTree.mts';
import { filterValue, type PathJoins } from './measurePaths.mts';
import type { Clause } from './measureCalc.mts';
import { measureLimit, limitWords, rangeWords, type MeasureLimitName } from './measureLimits.mts';

/** `matrix_too_large`: a matrix with more cells than the installation draws (core/dataEngine/measures/matrix.mts). */
export type MeasureQueryCode = 'unknown_measure' | 'measure_query' | 'matrix_too_large';

/** A refusal of a measure query: 422 with a sentence the client may show as it is. */
export class MeasureQueryError extends Error {
    status = 422;
    safe = true;
    code: MeasureQueryCode;

    constructor(message: string, code: MeasureQueryCode = 'measure_query') {
        super(message);
        this.name = 'MeasureQueryError';
        this.code = code;
    }
}

export const FILTER_OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull', 'isNotNull', 'contains']);
const COMPARE: Readonly<Record<string, string>> = Object.freeze({ gt: '>', gte: '>=', lt: '<', lte: '<=' });

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
export const fail = (message: string): never => { throw new MeasureQueryError(message); };

/** A path of the query compiled, with the compiler's own refusals as 422s. */
export function guarded<T>(fn: () => T): T {
    try {
        return fn();
    } catch (err) {
        if (err instanceof MeasureQueryError) throw err;
        const e = err as Error;
        if (e && (e.name === 'CompileError' || e instanceof ExprSqlError)) throw new MeasureQueryError(e.message);
        throw err;
    }
}

/** A list operator (`in`, `notIn`) over a column. */
function listSql(col: string, op: string, values: unknown, coerce: (v: unknown) => unknown): SqlPart {
    if (!Array.isArray(values) || values.length === 0 || values.length > measureLimit('inValues')) fail(`${op} takes a list of values, ${rangeWords('inValues')}`);
    const list = (values as unknown[]).map(coerce);
    const marks = list.map(() => '?').join(', ');
    return op === 'in'
        ? { sql: `${col} IN (${marks})`, params: list }
        : { sql: `(${col} NOT IN (${marks}) OR ${col} IS NULL)`, params: list };
}

/** A filter value as its column compares it (measurePaths.filterValue), or a 422 that says why not. */
function coercerFor(joins: PathJoins, target: string): (v: unknown) => unknown {
    const field = joins.fieldAt(target);
    return (v) => {
        if (!field) return v;
        const r = filterValue(field, v);
        return 'error' in r ? fail(r.error) : r.value;
    };
}

/** Substring search for a report picker. Treat wildcard characters literally. */
function containsSql(col: string, value: unknown): SqlPart {
    if (typeof value !== 'string' || value.length > 1000) return fail('a contains filter takes text up to 1000 characters');
    return { sql: `strpos(lower(CAST(${col} AS text)), lower(CAST(? AS text))) > 0`, params: [value] };
}

/** The SQL of one filter clause over the query's joins. */
export function clauseSql(clause: unknown, joins: PathJoins): SqlPart {
    if (!isObject(clause)) return fail('a filter is { field | path, op, value }');
    const c = clause as Clause;
    const target = c.path ?? c.field;
    if (typeof target !== 'string' || !target) fail('a filter names a field or a path');
    const op = String(c.op);
    if (!FILTER_OPS.has(op)) fail(`unknown filter op: ${op}`);
    const col = guarded(() => joins.columnSql(target as string));
    if (op === 'isNull' || op === 'isNotNull') return { sql: `${col} IS ${op === 'isNull' ? '' : 'NOT '}NULL`, params: [] };
    if (op === 'contains') return containsSql(col, c.value);
    const coerce = coercerFor(joins, target as string);
    if (op === 'in' || op === 'notIn') return listSql(col, op, c.value, coerce);
    if (!['string', 'number', 'boolean'].includes(typeof c.value)) fail(`the value of a "${op}" filter is a text, a number or true/false`);
    const value = coerce(c.value);
    if (op === 'eq') return { sql: `${col} = ?`, params: [value] };
    if (op === 'neq') return { sql: `${col} IS DISTINCT FROM ?`, params: [value] };
    return { sql: `${col} ${COMPARE[op]} ?`, params: [value] };
}

/** AND over clauses: the SQL and its parameters, or null when there are none. */
export function allOf(clauses: unknown, joins: PathJoins, limit: MeasureLimitName, what: string): SqlPart | null {
    if (clauses === undefined || clauses === null) return null;
    if (!Array.isArray(clauses) || clauses.length > measureLimit(limit)) fail(`${what} is a list of ${limitWords(limit)} filters`);
    const parts = (clauses as unknown[]).map((c) => clauseSql(c, joins));
    if (parts.length === 0) return null;
    return { sql: parts.map((p) => `(${p.sql})`).join(' AND '), params: parts.flatMap((p) => p.params) };
}
