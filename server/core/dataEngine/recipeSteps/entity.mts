/**
 * `{ entity: { key: ["<column>", …], columns: ["<column>", …], rule, order?, unknown? } }`: a table
 * of things made from rows where they repeat. Order lines carry the customer on every line; this step
 * keeps one row per customer number (`key`) with the columns that go with it (`columns`).
 *
 *   rule "newest"  the row with the highest `order` (a date, a number) decides the columns; ties go
 *                  to the lowest id, so a refresh picks the same row (the newest-row step, dedupe.mts)
 *   rule "first"   the row with the lowest `order` decides (without `order`: the first loaded row)
 *   rule "common"  per column, the value that occurs most often for the key (ties: the lowest value)
 *   unknown        the text the text columns of the Unknown row read ("Unknown customer"); absent: empty
 *
 * A key that is empty (no value, or only spaces) is no thing: such rows collapse into one fixed
 * Unknown row, which is always there, also when no row lacks its key, so rows that point at it never
 * drop out of a total. A key that is filled is kept as it is (not trimmed), so it still matches the
 * same value in the table it was split from.
 *
 * THE ID. Every row gets an id from its key alone: the keyed digest of the key values, HMAC-SHA256
 * with the table's own secret (the compiler's `rowIdKey`, the one a group's rows use: group.mts), so
 * the same customer keeps its id at every refresh and swap of the table, also when its name or region
 * changes at the source, and another table gives the same customer another id. The Unknown row's id
 * is the digest of the empty key, the same at every refresh too. The prefix `en_` tells such an id
 * from a group's (`gr_`).
 *
 * Lineage: a key column passes as a group key, a column of the thing passes; the key and `order`
 * decide which rows exist (`rowReads`). The rows are no longer rows of the table before (they have
 * new ids), so the recipe is not row-preserving. LAYER: core/, pure.
 */

import { keyedIdSql } from './group.mts';
import { columnListErrors, columnOf, isObject, mergeReads, onlyColumnsOf, qi, readsOfColumns, unknownKeys } from './shared.mts';
import type { Column, Shape, StepKind } from './types.mts';

export const ENTITY_RULES: readonly string[] = Object.freeze(['newest', 'first', 'common']);
const MAX_KEY = 4;
const MAX_COLUMNS = 50;
const MAX_LABEL = 120;
/** The column types whose empty text counts as no key, and that take the Unknown row's text. */
const TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'richtext', 'select']);

/** Whether key column `k` of the shape before the step is text (its empty text is no key). */
export const isTextKey = (before: Shape | null, k: string): boolean => TEXT_TYPES.has(String(columnOf(before, k)?.type));

export type EntityBody = { key: string[]; columns: string[]; rule: 'newest' | 'first' | 'common'; order?: string; unknown?: string };

function columnsErrors(body: Record<string, unknown>, before: Shape | null, where: string): string[] {
    const list = body.columns;
    if (Array.isArray(list) && list.length === 0) return [];
    const out = columnListErrors(list, before, MAX_COLUMNS, `${where}.columns`);
    if (!out.length && Array.isArray(body.key) && (list as unknown[]).some((c) => (body.key as unknown[]).includes(c))) out.push(`${where}.columns names a column of the key`);
    return out;
}

function ruleErrors(body: Record<string, unknown>, before: Shape | null, where: string): string[] {
    if (!ENTITY_RULES.includes(String(body.rule))) return [`${where}.rule must be one of ${ENTITY_RULES.join(', ')}`];
    if (body.order !== undefined && !columnOf(before, body.order)) return [`${where}.order must name a column at this step`];
    if (body.rule === 'newest' && body.order === undefined) return [`${where}.order names the column that says which row is the newest`];
    return [];
}

export const entityStep: StepKind = {
    kind: 'entity',
    check(body, before, ctx) {
        const where = `${ctx.where}.entity`;
        if (!isObject(body)) return [`${where} must be { key: [ … ], columns: [ … ], rule }`];
        const out = [
            ...unknownKeys(body, ['key', 'columns', 'rule', 'order', 'unknown'], where),
            ...columnListErrors(body.key, before, MAX_KEY, `${where}.key`),
            ...columnsErrors(body, before, where),
            ...ruleErrors(body, before, where),
        ];
        if (body.unknown !== undefined && (typeof body.unknown !== 'string' || !body.unknown.trim() || body.unknown.length > MAX_LABEL)) out.push(`${where}.unknown must be a text of 1 to ${MAX_LABEL} characters`);
        return out;
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = body as EntityBody;
        const keys: Column[] = o.key.map((k) => ({ ...(columnOf(b, k) as Column), how: 'group_key' }));
        const cols: Column[] = o.columns.map((k) => ({ ...(columnOf(b, k) as Column), how: 'pass' }));
        return { ...b, columns: [...keys, ...cols], rowReads: mergeReads(b.rowReads, readsOfColumns(b, [...o.key, ...(o.order ? [o.order] : [])])), rowPreserving: false };
    },
    compile(body, before, from, ctx) {
        const o = body as EntityBody;
        const secret = ctx.rowIdKey?.();
        if (!secret) throw new Error('entity: the ids of its rows need the secret of the table (rowIdKey).');
        const isText = (k: string): boolean => isTextKey(before, k);
        const keys = o.key.map(qi);
        const picked = pickedSql(o, from, isText);
        // The Unknown row: no key, and the label (a bound value) in the text columns of the thing.
        const label = o.unknown !== undefined;
        const unknown = [...keys.map((k) => `NULL AS ${k}`), ...o.columns.map((c) => (label && isText(c) ? `CAST(? AS text) AS ${qi(c)}` : `NULL AS ${qi(c)}`))];
        const id = keyedIdSql('en_', keys, secret);
        const cols = [...keys, ...o.columns.map(qi)];
        return {
            sql: `SELECT ${[`${id.sql} AS "id"`, 'NOW() AS "created_at"', 'NOW() AS "updated_at"', 'CAST(NULL AS text) AS "created_by"', ...cols].join(', ')} FROM ((${picked}) UNION ALL (SELECT ${unknown.join(', ')})) AS "u"`,
            params: [...id.params, ...(label ? o.columns.filter(isText).map(() => o.unknown) : [])],
            columns: [...o.key, ...o.columns],
        };
    },
    needs(body, before) {
        const o = body as EntityBody;
        return onlyColumnsOf(before, [...o.key, ...o.columns, ...(o.order ? [o.order] : [])]);
    },
};

/** A key column as the step reads it: an empty text (no value, or only spaces) is no key (the header). */
export function entityKeySql(name: string, isText: boolean): string {
    return isText ? `CASE WHEN btrim(${qi(name)}) = '' THEN NULL ELSE ${qi(name)} END` : qi(name);
}

/**
 * One row per filled key, the columns of the thing chosen by the rule, over the rows of `from` whose
 * key is filled (an empty text key reads as no key).
 */
function pickedSql(o: EntityBody, from: string, isText: (k: string) => boolean): string {
    const keys = o.key.map(qi);
    const names = [...new Set([...o.key, ...o.columns, ...(o.order ? [o.order] : [])])];
    const read = names.map((n) => (o.key.includes(n) ? `${entityKeySql(n, isText(n))} AS ${qi(n)}` : qi(n)));
    const rows = `(SELECT ${[...read, '"id"', '"created_at"'].join(', ')} FROM ${qi(from)}) AS "e" WHERE ${keys.map((k) => `${k} IS NOT NULL`).join(' AND ')}`;
    if (o.rule === 'common') {
        const cols = o.columns.map((c) => `mode() WITHIN GROUP (ORDER BY ${qi(c)}) AS ${qi(c)}`);
        return `SELECT ${[...keys, ...cols].join(', ')} FROM ${rows} GROUP BY ${keys.join(', ')}`;
    }
    const order = o.rule === 'newest' ? `${qi(o.order as string)} DESC NULLS LAST` : o.order ? `${qi(o.order)} ASC NULLS LAST` : '"created_at" ASC';
    return `SELECT DISTINCT ON (${keys.join(', ')}) ${[...keys, ...o.columns.map(qi)].join(', ')} FROM ${rows} ORDER BY ${keys.join(', ')}, ${order}, "id"`;
}
