/**
 * `{ derive: { "<new column>": "<expression>", … } }`: new columns, each an expression over the
 * columns of the step before, in the recipe dialect (recipeDialect.mts). The expressions of one
 * step read the step before, not each other; a new column has a new name.
 *
 * The SQL of an expression is built from its parsed tree only: a name is a column of the step
 * before, quoted; a text is a bound value; a number is the digits the tokenizer read.
 *
 * Lineage: every new column reads the input columns of the columns its expression names, and is
 * `computed` (types.mts: a count of it is not a plain count). LAYER:
 * core/, pure.
 */

import { parseRecipeExpr, recipeExprSql, typeOfExpr } from '../recipeDialect.mts';
import { namesIn, type ExprNode } from '../exprTree.mts';
import { CARRIED_COLUMNS, COLUMN_KEY_RE, columnOf, haveOf, isKept, isObject, onlyColumnsOf, qi, readsOfColumns } from './shared.mts';
import type { Column, Shape, StepKind } from './types.mts';

/** The most columns one derive step makes. */
export const MAX_DERIVED_COLUMNS = 50;

type Parsed = { key: string; node: ExprNode };

function parsedOf(body: unknown): { parsed: Parsed[]; errors: string[] } {
    const parsed: Parsed[] = [];
    const errors: string[] = [];
    for (const [key, text] of Object.entries(isObject(body) ? body : {})) {
        const p = parseRecipeExpr(text);
        if (p.ok) parsed.push({ key, node: p.node });
        else errors.push(`"${key}": ${p.error}`);
    }
    return { parsed, errors };
}

export const deriveStep: StepKind = {
    kind: 'derive',
    check(body, before, ctx) {
        const where = `${ctx.where}.derive`;
        if (!isObject(body) || !Object.keys(body).length) return [`${where} must name at least one new column: { "<column>": "<expression>" }`];
        const keys = Object.keys(body);
        if (keys.length > MAX_DERIVED_COLUMNS) return [`${where} makes at most ${MAX_DERIVED_COLUMNS} columns`];
        const out: string[] = [];
        for (const key of keys) {
            if (!COLUMN_KEY_RE.test(key) || CARRIED_COLUMNS.includes(key)) out.push(`${where}: "${key}" is not a column name (lower case letters, digits and _, starting with a letter)`);
            else if (columnOf(before, key)) out.push(`${where}: "${key}" is already a column; a derived column has a new name`);
        }
        const { parsed, errors } = parsedOf(body);
        out.push(...errors.map((e) => `${where} ${e}`));
        for (const p of parsed) {
            const typed = typeOfExpr(p.node, (name) => columnOf(before, name)?.type ?? null);
            out.push(...typed.errors.map((e) => `${where} "${p.key}": ${e}`));
        }
        return out;
    },
    lineage(body, before) {
        const b = before as Shape;
        const added: Column[] = parsedOf(body).parsed.map((p) => ({
            key: p.key,
            type: typeOfExpr(p.node, (name) => columnOf(b, name)?.type ?? null).type,
            reads: readsOfColumns(b, namesIn(p.node)),
            how: 'derived',
            computed: true,
        }));
        return { ...b, columns: [...b.columns, ...added] };
    },
    compile(body, before, from, ctx) {
        const parts: string[] = [];
        const params: unknown[] = [];
        const made = parsedOf(body).parsed.filter((p) => isKept(ctx, p.key));
        for (const p of made) {
            const sql = recipeExprSql(p.node, (name) => (columnOf(before, name) ? qi(name) : null));
            parts.push(`${sql.sql} AS ${qi(p.key)}`);
            params.push(...sql.params);
        }
        const columns = [...haveOf(ctx, before), ...made.map((p) => p.key)];
        // A column nobody reads later is not made (column pruning): the step then passes its rows on.
        if (!parts.length) return { sql: `SELECT * FROM ${qi(from)}`, params, columns };
        return { sql: `SELECT ${qi(from)}.*, ${parts.join(', ')} FROM ${qi(from)}`, params, columns };
    },
    needs(body, before, after) {
        const made = parsedOf(body).parsed;
        const read = made.filter((p) => after.has(p.key)).flatMap((p) => namesIn(p.node));
        return onlyColumnsOf(before, [...[...after].filter((k) => !made.some((p) => p.key === k)), ...read]);
    },
    passesFilter: () => true,
};
