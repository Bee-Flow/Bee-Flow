/**
 * `{ filter: { match?: "all" | "any", filters: [ … ] } }`: keep the rows that match, in the filter
 * language of every read (queryCompilerFilter.mts: clauses `{ field, op, value }`, groups `any`,
 * `all`, `not`), over the columns of the step before. Every value is bound; every column is one of
 * the step before.
 *
 * Lineage: the columns pass as they are; the columns the filter reads decide which rows exist
 * (`rowReads`), so a column right on them reaches the whole table. LAYER: core/, pure.
 */

import { createRequire } from 'node:module';

import { compileWhere } from '../queryCompilerFilter.mts';
import { isObject, mergeReads, onlyColumnsOf, qi, readsOfColumns, unknownKeys, type Obj } from './shared.mts';
import type { Shape, StepKind } from './types.mts';

const nodeRequire = createRequire(import.meta.url);
const { fieldMap } = nodeRequire('../queryCompilerCore') as { fieldMap: (t: unknown) => Map<string, unknown> };

const OPEN = Object.freeze({ where: '1=1', params: [] as unknown[] });

/** The step before as the filter compiler reads a table. */
function tableOf(before: Shape | null): { id: string; key: string; fields: Array<{ key: string; type: string }> } {
    return { id: 'recipe_step', key: 'recipe_step', fields: (before?.columns ?? []).map((c) => ({ key: c.key, type: c.type === 'any' ? 'text' : c.type })) };
}

/** Every column a filter list names (clauses and the groups around them). */
export function filterFields(entries: unknown, out: string[] = []): string[] {
    for (const e of Array.isArray(entries) ? entries : [entries]) {
        if (!isObject(e)) continue;
        for (const g of ['any', 'all']) if (Array.isArray(e[g])) filterFields(e[g], out);
        if (e.not !== undefined) filterFields(e.not, out);
        for (const k of ['field', 'otherField']) if (typeof e[k] === 'string' && !out.includes(e[k] as string)) out.push(e[k] as string);
    }
    return out;
}

function whereOf(body: Obj, before: Shape | null): { where: string; params: unknown[] } {
    const table = tableOf(before);
    return compileWhere({ tableMeta: table, fm: fieldMap(table) as never, filters: body.filters, accessFilter: OPEN, dialect: 'pg', match: body.match ?? 'all' });
}

export const filterStep: StepKind = {
    kind: 'filter',
    check(body, before, ctx) {
        const where = `${ctx.where}.filter`;
        if (!isObject(body)) return [`${where} must be { match?, filters: [ … ] }`];
        const out = unknownKeys(body, ['match', 'filters'], where);
        if (!Array.isArray(body.filters) || !body.filters.length) out.push(`${where}.filters must list at least one condition`);
        if (out.length) return out;
        try {
            whereOf(body, before);
        } catch (err) {
            return [`${where}: ${(err as Error).message}`];
        }
        return [];
    },
    lineage(body, before) {
        const b = before as Shape;
        const named = filterFields(isObject(body) ? body.filters : []);
        return { ...b, rowReads: mergeReads(b.rowReads, readsOfColumns(b, named)) };
    },
    compile(body, before, from) {
        const w = whereOf(body as Obj, before);
        return { sql: `SELECT * FROM ${qi(from)} ${w.where}`, params: w.params };
    },
    needs(body, before, after) {
        return onlyColumnsOf(before, [...after, ...filterFields(isObject(body) ? body.filters : [])]);
    },
    passesFilter: () => true,
};

/**
 * The conditions of filters moved into the first read (compilePlan.mts), over the columns of the
 * table read (`shape`, the first step's), as one SQL condition with its bound values.
 */
export function pushedWhere(bodies: readonly unknown[], shape: Shape): { sql: string; params: unknown[] } {
    const parts = bodies.map((b) => whereOf(b as Obj, shape));
    // compileWhere answers "WHERE (1=1) AND …": the condition is what follows the word.
    return { sql: parts.map((w) => `(${w.where.slice('WHERE '.length)})`).join(' AND '), params: parts.flatMap((w) => w.params) };
}
