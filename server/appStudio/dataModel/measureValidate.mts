/**
 * The save-time judgement of `model.measures` (core/dataEngine/measures/measureCalc.mts has the
 * shape). Silent for a model without measures. Every finding is a sentence that names the
 * measure; a limit names its setting, because each installation sets its own and a model made
 * elsewhere may be over it here.
 *
 * Refused, among the rest: a measure on a raw table or a linked table, a field or path that does
 * not exist or has no column, a path longer than STUDIO_MEASURE_MAX_PATH_HOPS, a row expression
 * or calculation that does not parse or names something it may not, a calculation without a
 * measure, a circle of calculations, and more levels than STUDIO_MEASURE_MAX_CALC_DEPTH.
 */

import { createRequire } from 'node:module';
import { parseExpr, namesIn } from '../../core/dataEngine/exprTree.mts';
import {
    measuresOf, isCalc, paramsOf, calcLevels, baseMeasuresOf, SEMI_ADDITIVE_FNS, ROW_EXPR_OPTIONS, CALC_OPTIONS, type Measure,
} from '../../core/dataEngine/measures/measureCalc.mts';
import {
    findTable, tableRefusal, walkPath, valueKind, filterValue, tableIdentity, answersDate, type Model, type Table, type Field, type ValueKind,
} from '../../core/dataEngine/measures/measurePaths.mts';
import { measureLimit, limitWords, rangeWords } from '../../core/dataEngine/measures/measureLimits.mts';
import { calendarErrors } from './calendarValidate.mts';
import { measureVariantErrors } from './measureVariantValidate.mts';

const nodeRequire = createRequire(import.meta.url);
const { AGG_FNS, DATE_BUCKETS, KEY_RE, DATA_LIMITS } = nodeRequire('../../core/dataEngine/dataModel/vocabulary') as {
    AGG_FNS: readonly string[]; DATE_BUCKETS: readonly string[]; KEY_RE: RegExp; DATA_LIMITS: { MAX_NAME_LEN: number };
};

/** The filter operators of a measure's `where` and of a measure query's `filters`. */
export const MEASURE_FILTER_OPS: readonly string[] = Object.freeze(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull', 'isNotNull']);
export const MEASURE_ID_RE = /^msr_[a-z0-9]{4,}$/;
const MEASURE_KEYS = new Set(['id', 'key', 'name', 'description', 'table', 'agg', 'where', 'dateField', 'grain', 'format', 'calc', 'params', 'asOf', 'variants', 'versionOf']);
const AGG_KEYS = new Set(['fn', 'field', 'expr', 'orderBy', 'per']);
const FORMAT_STYLES: readonly string[] = Object.freeze(['number', 'currency', 'percent']);
const DATE_TYPES = new Set(['date', 'datetime']);

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The errors of one filter clause (`where` of a measure, `filters` of a query) against `table`. */
export function clauseErrors(model: Model, table: Table, clause: unknown, where: string, maxHops: number): string[] {
    if (!isObject(clause)) return [`${where} is an object { field | path, op, value }`];
    const extra = Object.keys(clause).filter((k) => !['field', 'path', 'op', 'value'].includes(k));
    if (extra.length) return [`${where} has unknown keys: ${extra.join(', ')}`];
    const target = clause.path ?? clause.field;
    const walked = walkPath(model, table, target, maxHops);
    const out: string[] = [];
    if ('error' in walked) out.push(`${where}: ${walked.error}`);
    if (!MEASURE_FILTER_OPS.includes(clause.op as string)) out.push(`${where}.op is one of ${MEASURE_FILTER_OPS.join(', ')}`);
    out.push(...valueErrors(clause, 'error' in walked ? null : walked.field, where));
    return out;
}

/** The value of a clause: its shape for the operator, and whether its column can compare it (the read refuses the same). */
function valueErrors(clause: Record<string, unknown>, field: Field | null, where: string): string[] {
    if (clause.op === 'isNull' || clause.op === 'isNotNull') return [];
    const list = clause.op === 'in' || clause.op === 'notIn';
    if (list && (!Array.isArray(clause.value) || clause.value.length === 0 || clause.value.length > measureLimit('inValues'))) return [`${where}.value is a list of values, ${rangeWords('inValues')}`];
    if (!list && !['string', 'number', 'boolean'].includes(typeof clause.value)) return [`${where}.value is a text, a number or true/false`];
    if (!field) return [];
    const first = (list ? clause.value as unknown[] : [clause.value]).map((v) => filterValue(field, v)).find((r) => 'error' in r);
    return first && 'error' in first ? [`${where}.value: ${first.error}`] : [];
}

/** Which kinds of field an aggregate reads: the rest would fail in the database. */
const INPUT_KINDS: Readonly<Record<string, readonly ValueKind[]>> = Object.freeze({
    sum: ['number'], avg: ['number'], p50: ['number'], p90: ['number'], last: ['number'], first: ['number'],
    min: ['number', 'date'], max: ['number', 'date'],
});

function formatErrors(format: unknown, where: string): string[] {
    if (format === undefined) return [];
    if (!isObject(format)) return [`${where}.format is an object { style, currency?, decimals? }`];
    const out: string[] = [];
    if (format.style !== undefined && !FORMAT_STYLES.includes(format.style as string)) out.push(`${where}.format.style is one of ${FORMAT_STYLES.join(', ')}`);
    if (format.currency !== undefined && !(typeof format.currency === 'string' && /^[A-Z]{3}$/.test(format.currency))) out.push(`${where}.format.currency is a three-letter currency code`);
    if (format.decimals !== undefined && !(Number.isInteger(format.decimals) && (format.decimals as number) >= 0 && (format.decimals as number) <= 6)) out.push(`${where}.format.decimals is a whole number from 0 to 6`);
    const extra = Object.keys(format).filter((k) => !['style', 'currency', 'decimals'].includes(k));
    if (extra.length) out.push(`${where}.format has unknown keys: ${extra.join(', ')}`);
    return out;
}

/** The errors of the input of an aggregate: its field or its row expression. */
function inputErrors(model: Model, table: Table, agg: Record<string, unknown>, where: string): string[] {
    const out: string[] = [];
    const fn = agg.fn as string;
    if (agg.field !== undefined && agg.expr !== undefined) out.push(`${where}.agg takes field or expr, not both`);
    if (agg.field === undefined && agg.expr === undefined && fn !== 'count') out.push(`${where}.agg.${fn} needs a field or an expr`);
    if (agg.field !== undefined) {
        const walked = walkPath(model, table, agg.field, 0);
        const kinds = Object.hasOwn(INPUT_KINDS, fn) ? INPUT_KINDS[fn] : null;
        if ('error' in walked) out.push(`${where}.agg.field: ${walked.error}`);
        else if (kinds && !kinds.includes(valueKind(walked.field))) {
            out.push(`${where}.agg.${fn} reads ${kinds.join(' or ')} fields; "${String(agg.field)}" holds ${valueKind(walked.field)}`);
        }
    }
    if (agg.expr === undefined) return out;
    const r = parseExpr(agg.expr, ROW_EXPR_OPTIONS);
    if (!r.ok) return [...out, `${where}.agg.expr does not read: ${r.error}`];
    for (const name of namesIn(r.node)) {
        const walked = walkPath(model, table, name, 0);
        if ('error' in walked) out.push(`${where}.agg.expr: ${walked.error}`);
    }
    return out;
}

/** The errors of `last` / `first`: the order they pick by and the keys they pick per. */
function semiErrors(model: Model, table: Table, agg: Record<string, unknown>, where: string, maxHops: number): string[] {
    const out: string[] = [];
    const walked = walkPath(model, table, agg.orderBy, maxHops);
    if ('error' in walked) out.push(`${where}.agg.orderBy (the order "${String(agg.fn)}" picks by): ${walked.error}`);
    const per = agg.per === undefined ? [] : agg.per;
    if (!Array.isArray(per) || per.length > measureLimit('perFields')) return [...out, `${where}.agg.per is a list of ${limitWords('perFields')} fields or paths`];
    for (const p of per) {
        const w = walkPath(model, table, p, maxHops);
        if ('error' in w) out.push(`${where}.agg.per: ${w.error}`);
    }
    return out;
}

function aggErrors(model: Model, table: Table, m: Measure, where: string, maxHops: number): string[] {
    if (!isObject(m.agg)) return [`${where}.agg is an object { fn, field? | expr? }`];
    const agg = m.agg;
    const out: string[] = [];
    const extra = Object.keys(agg).filter((k) => !AGG_KEYS.has(k));
    if (extra.length) out.push(`${where}.agg has unknown keys: ${extra.join(', ')}`);
    const fn = agg.fn as string;
    const semi = SEMI_ADDITIVE_FNS.includes(fn);
    if (!AGG_FNS.includes(fn) && !semi) out.push(`${where}.agg.fn is one of ${[...AGG_FNS, ...SEMI_ADDITIVE_FNS].join(', ')}`);
    out.push(...inputErrors(model, table, agg, where));
    if (semi) out.push(...semiErrors(model, table, agg, where, maxHops));
    else if (agg.orderBy !== undefined || agg.per !== undefined) out.push(`${where}.agg.orderBy and agg.per belong to "last" and "first" only`);
    return out;
}

function baseErrors(model: Model, m: Measure, where: string, maxHops: number): string[] {
    const table = findTable(model, m.table);
    if (!table) return [`${where}.table ${JSON.stringify(m.table ?? null)} is no table of this app`];
    const refused = tableRefusal(table);
    if (refused) return [`${where}: ${refused}`];
    const out = aggErrors(model, table, m, where, maxHops);
    if (m.where !== undefined) {
        if (!Array.isArray(m.where) || m.where.length > measureLimit('whereClauses')) out.push(`${where}.where is a list of ${limitWords('whereClauses')} clauses`);
        else m.where.forEach((c, i) => out.push(...clauseErrors(model, table, c, `${where}.where[${i}]`, maxHops)));
    }
    out.push(...dateErrors(model, table, m, where));
    if (m.params !== undefined) out.push(`${where}.params belong to a calculation`);
    return out;
}

/** The date of a base measure: its field, its grain, and reading a changing value as it was on it. */
function dateErrors(model: Model, table: NonNullable<ReturnType<typeof findTable>>, m: Measure, where: string): string[] {
    const out: string[] = [];
    if (m.dateField !== undefined) {
        const walked = walkPath(model, table, m.dateField, 0);
        if ('error' in walked) out.push(`${where}.dateField: ${walked.error}`);
        else if (!DATE_TYPES.has(String(walked.field.type))) out.push(`${where}.dateField "${String(m.dateField)}" is a date or date-time field`);
    }
    if (m.grain !== undefined) {
        if (!DATE_BUCKETS.includes(m.grain as string)) out.push(`${where}.grain is one of ${DATE_BUCKETS.join(', ')}`);
        if (m.dateField === undefined) out.push(`${where}.grain needs a dateField`);
    }
    // "then": a changing value of a linked table of things is read as it was on the date (measures/measureTime.mts).
    if (m.asOf !== undefined && (m.asOf !== 'then' || m.dateField === undefined)) out.push(`${where}.asOf is "then", with a dateField: the date a changing value is read on`);
    return out;
}

function calcErrors(m: Measure, where: string, measureKeys: ReadonlySet<string>): string[] {
    const out: string[] = [];
    for (const k of ['table', 'agg', 'where', 'dateField', 'grain', 'asOf']) if (m[k as keyof Measure] !== undefined) out.push(`${where}.${k} does not belong to a calculation`);
    const params = m.params === undefined ? [] : m.params;
    if (!Array.isArray(params) || params.length > measureLimit('params')) out.push(`${where}.params is a list of ${limitWords('params')} parameters`);
    else params.forEach((p, i) => {
        if (!isObject(p) || typeof p.name !== 'string' || !KEY_RE.test(p.name)) out.push(`${where}.params[${i}].name is a lower-case key`);
        else if (measureKeys.has(p.name)) out.push(`${where}.params[${i}].name "${p.name}" is also the key of a measure`);
        if (isObject(p) && p.type !== undefined && p.type !== 'number') out.push(`${where}.params[${i}].type is "number"`);
        if (isObject(p) && !(typeof p.default === 'number' && Number.isFinite(p.default))) out.push(`${where}.params[${i}].default is a number`);
    });
    const r = parseExpr(m.calc, CALC_OPTIONS);
    if (!r.ok) return [...out, `${where}.calc does not read: ${r.error}`];
    if (['cmp', 'logic', 'not', 'bool', 'str', 'null'].includes(r.node.k)) out.push(`${where}.calc is a number: put a comparison inside CASE WHEN … THEN … END`);
    const paramNames = new Set(paramsOf(m).map((p) => p.name));
    const names = namesIn(r.node);
    const unknown = names.filter((n) => !measureKeys.has(n) && !paramNames.has(n));
    if (unknown.length) out.push(`${where}.calc names ${unknown.map((n) => `"${n}"`).join(', ')}: no measure or parameter of it`);
    if (!names.some((n) => measureKeys.has(n) && !paramNames.has(n))) out.push(`${where}.calc names no measure`);
    return out;
}

/** A calculation rests on base measures of one table (the read scans one), none of which is a date. */
function calcBaseErrors(model: Model, m: Measure, where: string, all: Measure[]): string[] {
    const byKey = new Map(all.map((x) => [x.key, x]));
    const bases = [...baseMeasuresOf(String(m.key), all)].map((k) => byKey.get(k)).filter((x): x is Measure => !!x);
    const out: string[] = [];
    const tables = new Set(bases.map((b) => tableIdentity(model, b.table) ?? String(b.table)));
    if (tables.size > 1) out.push(`${where}.calc reads measures of different tables; a calculation combines measures of one table`);
    const dated = bases.filter((b) => answersDate(model, b)).map((b) => `"${String(b.key)}"`);
    if (dated.length) out.push(`${where}.calc calculates with ${dated.join(', ')}, which answer a date`);
    return out;
}

function identityErrors(m: Measure, where: string, ids: Set<string>, keys: Set<string>): string[] {
    const out: string[] = [];
    const extra = Object.keys(m).filter((k) => !MEASURE_KEYS.has(k));
    if (extra.length) out.push(`${where} has unknown keys: ${extra.join(', ')}`);
    if (typeof m.id !== 'string' || !MEASURE_ID_RE.test(m.id)) out.push(`${where}.id must match msr_<hex>`);
    else if (ids.has(m.id)) out.push(`${where}.id "${m.id}" is duplicated`);
    else ids.add(m.id);
    if (typeof m.key !== 'string' || !KEY_RE.test(m.key)) out.push(`${where}.key ${JSON.stringify(m.key ?? null)} is a lower-case key`);
    else if (keys.has(m.key)) out.push(`${where}.key "${m.key}" is duplicated`);
    else keys.add(m.key);
    if (m.name !== undefined && (typeof m.name !== 'string' || m.name.length > DATA_LIMITS.MAX_NAME_LEN)) out.push(`${where}.name is a text of at most ${DATA_LIMITS.MAX_NAME_LEN} characters`);
    if (m.description !== undefined && (typeof m.description !== 'string' || m.description.length > 1000)) out.push(`${where}.description is a text of at most 1000 characters`);
    return out;
}

/** The errors of `model.measures` and `model.calendar` (calendarValidate.mts); empty for a model without them. */
export function measureErrors(model: unknown, env: Record<string, string | undefined> = process.env): string[] {
    return [...calendarErrors(model), ...measureListErrors(model, env)];
}

function measureListErrors(model: unknown, env: Record<string, string | undefined>): string[] {
    if (!isObject(model) || model.measures === undefined) return [];
    if (!Array.isArray(model.measures)) return ['model.measures is a list'];
    const max = measureLimit('perApp', env);
    if (model.measures.length > max) {
        return [`too many measures: ${model.measures.length}; a data model holds ${limitWords('perApp', env)}`];
    }
    const maxHops = measureLimit('pathHops', env);
    const ids = new Set<string>();
    const keys = new Set<string>();
    const out: string[] = [];
    const measures = model.measures as unknown[];
    measures.forEach((m, i) => {
        if (!isObject(m)) out.push(`measures[${i}] is an object`);
        else out.push(...identityErrors(m as Measure, `measures[${i}]`, ids, keys));
    });
    const all = measuresOf(model);
    all.forEach((m, i) => {
        const where = `measures[${i}] ("${String(m.key)}")`;
        if (isCalc(m)) out.push(...calcErrors(m, where, keys), ...calcBaseErrors(model as Model, m, where, all));
        else if (m.calc !== undefined) out.push(`${where}.calc is a text`);
        else out.push(...baseErrors(model as Model, m, where, maxHops));
        out.push(...formatErrors(m.format, where), ...measureVariantErrors(model as Model, m, all, where));
    });
    const { levels, circular } = calcLevels(all);
    if (circular.length) out.push(`calculations go round in a circle: ${circular.sort().map((k) => `"${k}"`).join(', ')}`);
    const maxDepth = measureLimit('calcDepth', env);
    for (const [key, level] of levels) {
        if (level > maxDepth) out.push(`measure "${key}" stacks ${level} calculations; ${limitWords('calcDepth', env)}`);
    }
    return out;
}
