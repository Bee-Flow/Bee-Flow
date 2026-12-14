/**
 * A new column for a model table, checked on the whole column in SQL, and found from examples:
 *
 *   checkColumn     a name and a formula (typed by a person, found from examples, or proposed by the
 *                   assistant) as one more step `{ derive: { <name>: <formula> } }` after the chosen
 *                   step: the step's own check and the recipe compiler judge it, then one statement
 *                   counts the rows of the step, how many get a value, how many a text with nothing
 *                   in it and, per example, whether the result for that row is the one wanted.
 *   suggestColumn   a few rows with the result wanted for each: the formula is searched by code in
 *                   the dialect's fixed set of functions (core/dataEngine/recipeExprSearch.mts),
 *                   never by asking a model, and every candidate is checked as above.
 *
 * Nothing is saved here and no row goes anywhere: the answer holds names, counts and the formula.
 * The statements are read-only, run under the preview time-out, count at most STUDIO_QUERY_COUNT_ROWS
 * rows (a count past it says "capped") and bind every value: a formula reaches SQL only as the
 * parsed tree of the recipe dialect, and a name only as a quoted column of the plan. The owner's
 * alone, like every read of raw rows (queryPreview.mts).
 */

import { createRequire } from 'node:module';

import { namesIn } from '../../core/dataEngine/exprTree.mts';
import { parseRecipeExpr } from '../../core/dataEngine/recipeDialect.mts';
import { searchExpression, type ExampleRow } from '../../core/dataEngine/recipeExprSearch.mts';
import { compileRecipe, planRecipe, type Column } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { assertOwnerReads, countRows, guardProblem, modelAndBase, OPEN, requireOwner, type QueryInput } from './queryPreview.mts';
import { candidateOf, realModelDeps, type ModelApp, type ModelDeps } from './modelTables.mts';
import { personalFieldsOf } from './personalKeys.mts';
import { rowIdKeyOf } from './rawRows.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;

/** Examples one request may carry (STUDIO_QUERY_EXAMPLES, default 20; 0: as many as the body limit allows). */
export function exampleCap(): number {
    return envInt('STUDIO_QUERY_EXAMPLES', 20, { min: 0 });
}

/** Formulas the search builds at most (STUDIO_QUERY_SUGGEST_CANDIDATES, default 50000; 0: as many as the longest formula allows). */
export function suggestCandidates(): number {
    return envInt('STUDIO_QUERY_SUGGEST_CANDIDATES', 50_000, { min: 0 });
}

const VALUE_MAX = 1000;
const OUTPUT_MAX = 400;
const BEST_OF = 3;
const q = (name: string): string => `"${name.replace(/"/g, '""')}"`;

export type ColumnInput = QueryInput & { name: string; expr: string; examples?: ExampleRow[] };
export type ExampleVerdict = { of: number; confirmed: number; wrong: number; unknown: number };

export type ColumnCheck = {
    ok: boolean;
    /** The sentences of what is wrong with the formula or the steps; empty when ok. */
    errors: string[];
    name: string;
    expr: string;
    /** The step to add: `{ derive: { <name>: <formula> } }`. */
    step: { derive: Record<string, string> };
    type: string | null;
    /** The kind of person data the new column would carry (it reads a personal column), or null. */
    personal: string | null;
    /** The columns of the step the formula reads. */
    reads: string[];
    /** Rows counted (at most `cap`), rows with a value, rows with a text of nothing; null before the counts ran. */
    rows: number | null;
    filled: number | null;
    empty: number | null;
    capped: boolean;
    cap: number;
    /** What the examples say about the formula, over the counted rows. */
    examples: ExampleVerdict | null;
};

/**
 * A sentence of the recipe's check without the place in the recipe it starts with: the check says
 * `table.recipe.steps[2].derive "total": "x" is not a column at this step`, and a person who typed one
 * formula reads `"x" is not a column at this step`.
 */
export function plainSentence(sentence: string): string {
    if (!sentence.startsWith('table.recipe.steps[')) return sentence;
    const at = sentence.indexOf('].');
    const rest = at < 0 ? '' : sentence.slice(at + 2);
    const space = rest.indexOf(' ');
    const kind = space < 0 ? '' : rest.slice(0, space);
    if (kind !== 'derive' && kind !== 'derive:') return sentence;
    const tail = rest.slice(kind.length).trim();
    // `derive "name": sentence` names the new column first; `derive: sentence` does not.
    const named = tail.startsWith('"') ? tail.indexOf('": ') : -1;
    return named > 0 ? tail.slice(named + 3) : tail;
}

const refusedCheck = (input: Pick<ColumnInput, 'name' | 'expr'>, errors: string[], reads: string[] = []): ColumnCheck => ({
    ok: false, errors: errors.map(plainSentence), name: input.name, expr: input.expr, step: { derive: { [input.name]: input.expr } },
    type: null, personal: null, reads, rows: null, filled: null, empty: null, capped: false, cap: countRows(), examples: null,
});

const textOf = (v: unknown): string | null => (v === null || v === undefined ? null : String(v).slice(0, VALUE_MAX));

/** The cleaned examples: only columns the step has, bounded, as text. */
export function cleanExamples(examples: readonly ExampleRow[] | undefined, columns: readonly Column[]): ExampleRow[] {
    const cap = exampleCap();
    const known = new Set(columns.map((c) => c.key));
    return (examples ?? []).slice(0, cap > 0 ? cap : undefined).map((e) => ({
        values: Object.fromEntries(Object.entries(e.values ?? {}).filter(([k]) => known.has(k)).map(([k, v]) => [k, textOf(v)])),
        output: String(e.output ?? '').slice(0, OUTPUT_MAX),
    }));
}

type Prefix = { model: Obj; base: Obj; steps: unknown[]; before: Obj; columns: Column[]; errors: string[] };

/** The steps up to the chosen one, with the table they make and its columns (or what is wrong with them). */
async function prefixOf(app: ModelApp, userId: string, input: QueryInput, deps: ModelDeps): Promise<Prefix> {
    requireOwner(app, userId);
    const { model, base } = await modelAndBase(app, input, deps);
    const upTo = Number.isInteger(input.upTo) ? Math.max(0, Math.min(input.steps.length - 1, input.upTo as number)) : input.steps.length - 1;
    const steps = input.steps.slice(0, upTo + 1);
    const before = candidateOf(model, base, steps);
    const plan = planRecipe(model, before);
    return { model, base, steps, before, columns: plan.output, errors: plan.errors };
}

/** The SQL that counts the rows of the new step: how many, with a value, with nothing, and per example whether the result is the wanted one. */
function countStatement(compiled: { sql: string; params: unknown[] }, name: string, textual: boolean, reads: readonly string[], examples: readonly ExampleRow[]): { sql: string; params: unknown[] } {
    const params: unknown[] = [...compiled.params];
    const arms: string[] = [`COUNT(*) AS total`, `COUNT(q.${q(name)}) AS filled`];
    if (textual) arms.push(`COUNT(*) FILTER (WHERE CAST(q.${q(name)} AS text) = '') AS empty`);
    examples.forEach((e, i) => {
        // The example's row: the columns the formula reads, each equal as text (an empty value equals an empty one).
        const same = reads.map((c) => `CAST(q.${q(c)} AS text) IS NOT DISTINCT FROM CAST(? AS text)`);
        const values = reads.map((c) => (Object.hasOwn(e.values, c) ? e.values[c] ?? null : null));
        const where = same.length ? same.join(' AND ') : 'FALSE';
        arms.push(`COUNT(*) FILTER (WHERE ${where}) AS seen${i}`);
        params.push(...values);
        arms.push(`COUNT(*) FILTER (WHERE ${where} AND COALESCE(CAST(q.${q(name)} AS text), '') = CAST(? AS text)) AS hit${i}`);
        params.push(...values, e.output);
    });
    return { sql: `WITH q AS MATERIALIZED (${compiled.sql}) SELECT ${arms.join(', ')} FROM q`, params };
}

function verdictOf(answer: Obj, examples: readonly ExampleRow[]): ExampleVerdict {
    const out: ExampleVerdict = { of: examples.length, confirmed: 0, wrong: 0, unknown: 0 };
    examples.forEach((_e, i) => {
        const seen = Number(answer[`seen${i}`]) || 0;
        const hit = Number(answer[`hit${i}`]) || 0;
        if (hit > 0) out.confirmed += 1;
        else if (seen > 0) out.wrong += 1;
        else out.unknown += 1;
    });
    return out;
}

/** Check a column (see the header). Throws 403 for anyone but the owner; a formula that cannot work comes back as `ok: false`. */
export async function checkColumn(app: ModelApp, userId: string, input: ColumnInput, deps: ModelDeps = realModelDeps()): Promise<ColumnCheck> {
    const prefix = await prefixOf(app, userId, input, deps);
    if (prefix.errors.length) return refusedCheck(input, prefix.errors);
    const reads = readsOf(input.expr, prefix.columns);
    const candidate = candidateOf(prefix.model, prefix.base, [...prefix.steps, { derive: { [input.name]: input.expr } }]);
    const plan = planRecipe(prefix.model, candidate);
    if (plan.errors.length) return refusedCheck(input, plan.errors, reads);
    assertOwnerReads(prefix.model, plan, candidate, app, userId);
    const column = plan.output.find((c) => c.key === input.name);
    const cap = countRows();
    const compiled = compileRecipe(prefix.model, candidate, { access: OPEN, rowIdKey: rowIdKeyOf(candidate), ...(cap > 0 ? { limit: cap + 1 } : {}) });
    const guarded = await guardProblem(app, compiled.guards, deps);
    if (guarded) return refusedCheck(input, [guarded], reads);
    const examples = cleanExamples(input.examples, prefix.columns);
    const statement = countStatement(compiled, input.name, column?.type === 'text', reads, examples);
    const answer = (await deps.read(app, statement.sql, statement.params))[0] ?? {};
    return {
        ok: true, errors: [], name: input.name, expr: input.expr, step: { derive: { [input.name]: input.expr } },
        type: column?.type ?? null, personal: personalFieldsOf(prefix.model, candidate)[input.name] ?? null, reads,
        ...countsOf(answer, cap), cap, examples: examples.length ? verdictOf(answer, examples) : null,
    };
}

/** The columns of the step a formula reads (none when it does not parse). */
export function readsOf(expr: string, columns: readonly Column[]): string[] {
    const parsed = parseRecipeExpr(expr);
    return parsed.ok ? namesIn(parsed.node).filter((n) => columns.some((col) => col.key === n)) : [];
}

/** The counts the statement answered: rows (at most the cap), rows with a value, rows with a text of nothing. */
function countsOf(answer: Obj, cap: number): { rows: number; filled: number; empty: number | null; capped: boolean } {
    const total = Number(answer.total) || 0;
    const capped = cap > 0 && total > cap;
    return { rows: capped ? cap : total, filled: Number(answer.filled) || 0, empty: Object.hasOwn(answer, 'empty') ? Number(answer.empty) || 0 : null, capped };
}

export type Suggestion = ColumnCheck & { matched: number; of: number };
export type Suggested = { suggestions: Suggestion[]; searched: number; cut: boolean; columns: string[] };

/** A name for the new column that no column of the step has yet. */
function freeName(wanted: string | undefined, columns: readonly Column[]): string {
    const clean = (wanted ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    const start = /^[a-z]/.test(clean) ? clean : 'new_column';
    const taken = new Set(columns.map((c) => c.key));
    let name = start;
    for (let n = 2; taken.has(name); n += 1) name = `${start}_${n}`;
    return name;
}

/**
 * A formula from examples (see the header): the best few, each checked on the whole column, the one
 * that is right on the most examples first, then the shortest.
 */
export async function suggestColumn(app: ModelApp, userId: string, input: QueryInput & { name?: string; examples: ExampleRow[] }, deps: ModelDeps = realModelDeps()): Promise<Suggested> {
    const prefix = await prefixOf(app, userId, input, deps);
    if (prefix.errors.length) throw new HttpError(422, 'invalid_recipe', prefix.errors[0], { errors: prefix.errors.slice(0, 10) });
    const examples = cleanExamples(input.examples, prefix.columns);
    if (!examples.length) throw new HttpError(422, 'no_examples', 'Give at least one row with the result you want for it.');
    const name = freeName(input.name, prefix.columns);
    const search = searchExpression(prefix.columns.map((c) => ({ key: c.key, type: c.type })), examples, suggestCandidates());
    const checked: Suggestion[] = [];
    for (const f of search.found.slice(0, BEST_OF)) {
        const check = await checkColumn(app, userId, { tableId: input.tableId, steps: prefix.steps, name, expr: f.expr, examples }, deps);
        if (check.ok) checked.push({ ...check, matched: f.matched, of: f.of });
    }
    checked.sort((a, b) => (b.examples?.confirmed ?? 0) - (a.examples?.confirmed ?? 0) || b.matched - a.matched || a.expr.length - b.expr.length);
    return { suggestions: checked, searched: search.built, cut: search.cut, columns: prefix.columns.map((c) => c.key) };
}
