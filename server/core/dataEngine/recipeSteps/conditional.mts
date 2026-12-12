/**
 * `{ conditional: { name: "size", cases: [{ when: "amount >= 10000", then: "'Large'" }, …], else?: "'Small'" } }`:
 * a new column with conditions: the value of the first case whose condition holds, else the `else`
 * value (empty without one). "Large when amount is at least 10,000, else Small".
 *
 * Every condition and value is an expression in the recipe dialect (recipeDialect.mts), read by the
 * one parser (exprTree.mts) and turned into SQL from its tree only, as a derive is: a name is a
 * column of the step before, quoted; a text is a bound value. The step is one CASE of those trees,
 * so it is exactly the expression `case when … then … else … end` written as a form.
 *
 * Lineage: the new column reads the columns every condition and value names (a condition decides
 * its value, so it is read too), and is `computed`. LAYER: core/, pure.
 */

import { parseRecipeExpr, recipeExprSql, typeOfExpr } from '../recipeDialect.mts';
import { namesIn, type ExprNode } from '../exprTree.mts';
import { columnOf, haveOf, isKept, isNewColumnName, isObject, onlyColumnsOf, qi, readsOfColumns, unknownKeys } from './shared.mts';
import type { ColumnType, Shape, StepKind } from './types.mts';

const MAX_CASES = 20;

type Body = { name: string; cases: Array<{ when: string; then: string }>; else?: string };

/** The step as one CASE tree, or the sentences of what does not parse. */
function treeOf(body: Body): { node: ExprNode | null; errors: string[] } {
    const errors: string[] = [];
    const parse = (text: unknown, at: string): ExprNode | null => {
        const p = parseRecipeExpr(text);
        if (!p.ok) errors.push(`${at}: ${p.error}`);
        return p.ok ? p.node : null;
    };
    const whens = body.cases.map((c, i) => ({ when: parse(c.when, `cases[${i}].when`), then: parse(c.then, `cases[${i}].then`) }));
    const otherwise = body.else === undefined ? null : parse(body.else, 'else');
    if (errors.length) return { node: null, errors };
    return { node: { k: 'case', whens: whens as Array<{ when: ExprNode; then: ExprNode }>, else: otherwise }, errors };
}

function shapeErrors(body: Record<string, unknown>, before: Shape | null, where: string): string[] {
    const out = unknownKeys(body, ['name', 'cases', 'else'], where);
    if (!isNewColumnName(body.name)) out.push(`${where}.name is not a column name (lower case letters, digits and _, starting with a letter)`);
    else if (columnOf(before, body.name)) out.push(`${where}: "${body.name}" is already a column; a new column has a new name`);
    const cases = body.cases;
    if (!Array.isArray(cases) || cases.length < 1 || cases.length > MAX_CASES || !cases.every((c) => isObject(c) && typeof c.when === 'string' && typeof c.then === 'string' && Object.keys(c).length === 2)) {
        out.push(`${where}.cases must list 1 to ${MAX_CASES} conditions, each { "when": "<condition>", "then": "<value>" }`);
    }
    if (body.else !== undefined && typeof body.else !== 'string') out.push(`${where}.else must be an expression`);
    return out;
}

const typeIn = (before: Shape | null) => (name: string): ColumnType | null => columnOf(before, name)?.type ?? null;

export const conditionalStep: StepKind = {
    kind: 'conditional',
    check(body, before, ctx) {
        const where = `${ctx.where}.conditional`;
        if (!isObject(body)) return [`${where} must be { name, cases: [ { when, then } ], else? }`];
        const out = shapeErrors(body, before, where);
        if (out.length) return out;
        const tree = treeOf(body as Body);
        if (!tree.node) return tree.errors.map((e) => `${where}.${e}`);
        const c = tree.node as Extract<ExprNode, { k: 'case' }>;
        c.whens.forEach((w, i) => {
            const t = typeOfExpr(w.when, typeIn(before));
            out.push(...t.errors.map((e) => `${where}.cases[${i}].when: ${e}`));
            if (!t.errors.length && t.type !== 'bool' && t.type !== 'any') out.push(`${where}.cases[${i}].when must be a condition (a comparison such as amount >= 10000)`);
        });
        const values = [...c.whens.map((w) => w.then), ...(c.else ? [c.else] : [])].map((n) => typeOfExpr(n, typeIn(before)));
        for (const v of values) out.push(...v.errors.map((e) => `${where}: ${e}`));
        const kinds = new Set(values.map((v) => (v.type === 'richtext' || v.type === 'select' ? 'text' : v.type)).filter((t) => t !== 'any'));
        if (kinds.size > 1) out.push(`${where}: every value must be of one kind (all texts, or all numbers, …)`);
        return [...new Set(out)];
    },
    lineage(body, before) {
        const b = before as Shape;
        const o = body as Body;
        const node = treeOf(o).node as ExprNode;
        return {
            ...b,
            columns: [...b.columns, { key: o.name, type: typeOfExpr(node, typeIn(b)).type, reads: readsOfColumns(b, namesIn(node)), how: 'derived', computed: true }],
        };
    },
    compile(body, before, from, ctx) {
        const o = body as Body;
        const columns = haveOf(ctx, before);
        // A column nobody reads later is not made (column pruning).
        if (!isKept(ctx, o.name)) return { sql: `SELECT * FROM ${qi(from)}`, params: [], columns };
        const sql = recipeExprSql(treeOf(o).node as ExprNode, (name) => (columnOf(before, name) ? qi(name) : null));
        return { sql: `SELECT ${qi(from)}.*, ${sql.sql} AS ${qi(o.name)} FROM ${qi(from)}`, params: sql.params, columns: [...columns, o.name] };
    },
    needs(body, before, after) {
        const o = body as Body;
        const rest = [...after].filter((k) => k !== o.name);
        return onlyColumnsOf(before, after.has(o.name) ? [...rest, ...namesIn(treeOf(o).node as ExprNode)] : rest);
    },
    passesFilter: () => true,
};
