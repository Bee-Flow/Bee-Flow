/**
 * The model tables' screens, without React: a step of a recipe as a sentence, the steps a person
 * adds (a filter, a derived column) as the recipe language spells them, and who reads a table.
 * The recipe language is the server's (core/dataEngine/recipeSteps/types.mts): a step is an object
 * with one key, its kind.
 */
import type { ModelTableView, RecipeStep } from '@/api/studioWarehouseModels';
import { columnStepText, joinRowsSuffix } from './columnStepText';

type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;

/** The filter conditions a person picks from, with the words they read. */
export const FILTER_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'isNull', 'isNotNull'] as const;
type FilterOp = typeof FILTER_OPS[number];
const OP_FALLBACK: Record<FilterOp, string> = {
    eq: 'is', neq: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most', contains: 'contains', isNull: 'is empty', isNotNull: 'is not empty',
};

/** True for a condition that takes no value. */
export const opWithoutValue = (op: string): boolean => op === 'isNull' || op === 'isNotNull';

export function opText(op: string, t: T): string {
    return (FILTER_OPS as readonly string[]).includes(op) ? t(`studio_warehouse.op.${op}`, OP_FALLBACK[op as FilterOp]) : op;
}

/** The kind and body of a step. */
export function partsOf(step: RecipeStep): { kind: string; body: unknown } {
    const kind = Object.keys(step)[0] ?? '';
    return { kind, body: step[kind] };
}

type Clause = { field?: unknown; op?: unknown; value?: unknown };

function clauseText(c: Clause, t: T): string {
    const op = String(c.op ?? '');
    const value = opWithoutValue(op) ? '' : ` ${JSON.stringify(c.value ?? '')}`;
    return `${String(c.field ?? '')} ${opText(op, t)}${value}`;
}

/** A step as a sentence; `rawName` names a raw table by its id. */
export function stepText(step: RecipeStep, rawName: (id: string) => string, t: T): string {
    const { kind, body } = partsOf(step);
    if (kind === 'from') return t('studio_warehouse.steps.from', 'Start with {name}', { name: rawName(String(body)) });
    if (kind === 'filter') {
        const b = (body ?? {}) as { match?: unknown; filters?: unknown };
        const joiner = b.match === 'any' ? t('studio_warehouse.steps.filter_any', ' or ') : t('studio_warehouse.steps.filter_all', ' and ');
        const clauses = (Array.isArray(b.filters) ? b.filters : []).filter((c): c is Clause => !!c && typeof c === 'object' && 'field' in c);
        return t('studio_warehouse.steps.filter', 'Keep the rows where {text}', { text: clauses.map((c) => clauseText(c, t)).join(joiner) });
    }
    if (kind === 'derive') {
        const entries = Object.entries((body ?? {}) as Record<string, unknown>);
        return entries.map(([name, formula]) => t('studio_warehouse.steps.derive', 'New column {name} = {formula}', { name, formula: String(formula) })).join('; ');
    }
    if (kind === 'join') return joinText(body, rawName, t);
    if (kind === 'group') return groupText(body, t);
    if (kind === 'union') return t('studio_query.step.union', 'Add the rows of {table}', { table: rawName(String((body as { table?: unknown } | null)?.table ?? '')) });
    if (kind === 'dedupe') return dedupeText(body, t);
    return columnStepText(kind, body, t) ?? t('studio_warehouse.steps.unknown', 'A step this screen cannot show');
}

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function joinText(body: unknown, rawName: (id: string) => string, t: T): string {
    const b = (body ?? {}) as { table?: unknown; on?: unknown; rows?: unknown };
    const pairs = (Array.isArray(b.on) ? b.on : []).map((p) => t('studio_query.step.join_pair', '{here} with {there}', { here: String((p as unknown[])[0] ?? ''), there: String((p as unknown[])[1] ?? '') }));
    return t('studio_query.step.join', 'Add the columns of {table}, matching {pairs}', { table: rawName(String(b.table ?? '')), pairs: pairs.join(', ') }) + joinRowsSuffix(b.rows, t);
}

/** An aggregate as a phrase: `sum(amount)` is "total of amount". */
function aggregatePhrase(text: string, t: T): string {
    const { fn, column } = splitAggregate(text);
    const words: Record<string, string> = {
        sum: 'total of {column}', avg: 'average of {column}', min: 'smallest {column}', max: 'largest {column}', count: 'number of rows', countDistinct: 'number of different {column}',
    };
    return Object.hasOwn(words, fn) ? t(`studio_query.fn.${fn}`, words[fn], { column }) : text;
}

/** `sum(amount)` as its function and column (an empty column for `count()`). */
export function splitAggregate(text: string): { fn: string; column: string } {
    const open = text.indexOf('(');
    return open < 0 || !text.endsWith(')') ? { fn: text, column: '' } : { fn: text.slice(0, open).trim(), column: text.slice(open + 1, -1).trim() };
}

function groupText(body: unknown, t: T): string {
    const b = (body ?? {}) as { by?: unknown; aggregates?: unknown };
    const aggs = Object.entries((b.aggregates ?? {}) as Record<string, unknown>).map(([name, text]) => t('studio_query.step.aggregate_as', '{what} as {name}', { what: aggregatePhrase(String(text), t), name }));
    const by = listOf(b.by).join(', ');
    return aggs.length
        ? t('studio_query.step.group', 'Group by {by}: {aggregates}', { by, aggregates: aggs.join('; ') })
        : t('studio_query.step.group_plain', 'Group by {by}', { by });
}

function dedupeText(body: unknown, t: T): string {
    const b = (body ?? {}) as { by?: unknown; latest?: unknown };
    return t('studio_query.step.dedupe', 'Keep one row per {by}: the one with the latest {latest}', { by: listOf(b.by).join(', '), latest: String(b.latest ?? '') });
}

/** A filter step on one column: the value as a number when the column holds numbers. */
export function filterStep(field: string, op: string, value: string, numeric: boolean): RecipeStep {
    if (opWithoutValue(op)) return { filter: { filters: [{ field, op }] } };
    const n = Number(value);
    return { filter: { filters: [{ field, op, value: numeric && value.trim() !== '' && Number.isFinite(n) ? n : value }] } };
}

/** A step that adds one column from a formula. */
export function deriveStep(name: string, formula: string): RecipeStep {
    return { derive: { [name]: formula } };
}

/** A column name as the recipe language takes it: lower case letters, digits and _, from a letter. */
export function columnNameOf(input: string): string {
    const s = input.trim().toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 63);
    return /^[a-z]/.test(s) ? s : s ? `c_${s}`.slice(0, 63) : '';
}

/** Who reads the table, as a short text: "Only you" or "Read by …" with the roles' names. */
export function accessText(table: Pick<ModelTableView, 'access'>, roles: ReadonlyArray<{ key: string; name: string }>, t: T): string {
    if (!table.access.roles.length) return t('studio_warehouse.models.only_you', 'Only you');
    const names = table.access.roles.map((k) => roles.find((r) => r.key === k)?.name || k);
    return t('studio_warehouse.models.read_by', 'Read by {roles}', { roles: names.join(', ') });
}

/** The steps of a table as the recipe language spells them. */
export function stepsOf(table: Pick<ModelTableView, 'steps'>): RecipeStep[] {
    return table.steps.map((s) => ({ [s.kind]: s.body }));
}
