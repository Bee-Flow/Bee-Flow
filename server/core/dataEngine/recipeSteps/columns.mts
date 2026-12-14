/**
 * Two steps on the columns themselves, never on the rows:
 *
 *   { keep:   ["<column>", …] }                 only these columns go on, in this order
 *   { rename: { "<column>": "<new name>", … } }  columns with a new name (two may swap names)
 *
 * Every name is a column of the step before; a new name follows the key grammar of the data model
 * and is quoted like every other name. Neither changes a value or a row, so a filter on a column
 * they leave alone may move before them (`passesFilter`).
 *
 * Lineage: a kept column passes as it was; a renamed one keeps its reads and how it came about under
 * its new name, so a personal mark or a column right follows it. LAYER: core/, pure.
 */

import { CARRIED_COLUMNS, columnListErrors, columnOf, haveOf, isKept, isNewColumnName, isObject, onlyColumnsOf, qi } from './shared.mts';
import type { Shape, StepKind } from './types.mts';

/** The most columns one keep or rename step names. */
const MAX_COLUMNS = 200;

const carried = (): string[] => CARRIED_COLUMNS.map(qi);

export const keepStep: StepKind = {
    kind: 'keep',
    check(body, before, ctx) {
        return columnListErrors(body, before, MAX_COLUMNS, `${ctx.where}.keep`);
    },
    lineage(body, before) {
        const b = before as Shape;
        return { ...b, columns: (body as string[]).map((k) => columnOf(b, k)).filter((c) => c !== null) };
    },
    compile(body, before, from, ctx) {
        const have = new Set(haveOf(ctx, before));
        const columns = (body as string[]).filter((k) => have.has(k) && isKept(ctx, k));
        return { sql: `SELECT ${[...carried(), ...columns.map(qi)].join(', ')} FROM ${qi(from)}`, params: [], columns };
    },
    needs(body, before, after) {
        return onlyColumnsOf(before, (body as string[]).filter((k) => after.has(k)));
    },
    passesFilter: () => true,
};

function renameErrors(body: unknown, before: Shape | null, where: string): string[] {
    if (!isObject(body) || !Object.keys(body).length || Object.keys(body).length > MAX_COLUMNS) return [`${where} must name 1 to ${MAX_COLUMNS} columns with their new names: { "<column>": "<new name>" }`];
    const out: string[] = [];
    const entries = Object.entries(body);
    for (const [from, to] of entries) {
        if (!columnOf(before, from)) out.push(`${where} names ${JSON.stringify(from)}, not a column at this step`);
        if (!isNewColumnName(to)) out.push(`${where}: ${JSON.stringify(to)} is not a column name (lower case letters, digits and _, starting with a letter)`);
    }
    const names = entries.map(([, to]) => to);
    if (new Set(names).size !== names.length) out.push(`${where} gives two columns the same name`);
    // A new name may be one that is renamed away in the same step (two columns swap names), never one that stays.
    const stays = (before?.columns ?? []).filter((c) => !Object.hasOwn(body, c.key)).map((c) => c.key);
    for (const to of names) if (typeof to === 'string' && stays.includes(to)) out.push(`${where}: "${to}" is already a column`);
    return out;
}

/** The name a column has after a rename. */
const renamed = (body: Record<string, unknown>, k: string): string => (Object.hasOwn(body, k) ? String(body[k]) : k);

export const renameStep: StepKind = {
    kind: 'rename',
    check(body, before, ctx) {
        return renameErrors(body, before, `${ctx.where}.rename`);
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = body as Record<string, unknown>;
        return { ...b, columns: b.columns.map((c) => ({ ...c, key: renamed(o, c.key) })) };
    },
    compile(body, before, from, ctx) {
        const o = body as Record<string, unknown>;
        const pairs = haveOf(ctx, before).map((k) => [k, renamed(o, k)] as const).filter(([, to]) => isKept(ctx, to));
        const list = pairs.map(([k, to]) => (k === to ? qi(k) : `${qi(k)} AS ${qi(to)}`));
        return { sql: `SELECT ${[...carried(), ...list].join(', ')} FROM ${qi(from)}`, params: [], columns: pairs.map(([, to]) => to) };
    },
    needs(body, before, after) {
        const o = body as Record<string, unknown>;
        return onlyColumnsOf(before, before.columns.map((c) => c.key).filter((k) => after.has(renamed(o, k))));
    },
    passesFilter: () => true,
};
