/**
 * What the query editor shows beside the first rows of a step (the rows themselves are
 * `previewRecipe`, modelTables.mts): how many rows each step leaves (`measureSteps`) and the
 * profile of its columns (`profileStep`). A recipe reads raw tables, model tables and app tables of
 * the app (also through other model tables), and every row of them as the owner does, so all of it
 * is the owner's alone: a builder never sees a raw row, not in a preview, a count's reason or a
 * profile (appStudio/layerReadRole.mts: a raw table is the owner's alone, at the root of any chain);
 * the routes answer a builder `owner_only` and a stranger 404, and the functions here refuse anyone
 * but the owner again. A step whose guard fails (a join on keys that repeat) says so as its problem.
 *
 * The statements are read-only, run in the app's schema and under the statement time-out of the
 * `preview` kind of app transaction (STUDIO_QUERY_PREVIEW_MS); the routes count them as reads for
 * the rate limits. Every name in them comes from the model and the plan, quoted; a value a person
 * typed into a step is bound by the step's own compile, never joined into the text.
 *
 * THE MEASURE. How many rows a step leaves is counted per step: `SELECT COUNT(*)` over the SQL of
 * the recipe up to that step, cut at STUDIO_QUERY_COUNT_ROWS + 1 rows, one statement for all steps
 * (one UNION ALL arm per step). `EXPLAIN (ANALYZE)` is not used: Postgres inlines a step that the
 * next one reads once, so the plan has no node per step with an actual row count (queryPreview.test.js
 * asks the plan and fails when that changes). A count past the cap says "more than" (`capped`),
 * never a made-up number.
 *
 * THE EFFECT. A step kind that counts what it does (a merge, a retype: StepKind.effect) gets one more
 * statement over the steps before it, under the same cap: the rows of each of a merge's four answers
 * before one is chosen, and the values a retype could not read (they become empty, never an error).
 */

import { createRequire } from 'node:module';

import { ownerOnlyTable } from '../layerReadRole.mts';
import { compileRecipe, compileStepEffect, planRecipe, recipeRoots, type RecipePlan } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { assertWarehouse, candidateOf, type ModelApp, type ModelDeps, realModelDeps } from './modelTables.mts';
import { profileColumns, profileRows, profileStatements, readProfile, type ProfileResult } from './columnProfile.mts';
import { personalFieldsOf, tableOf } from './personalKeys.mts';
import { rowIdKeyOf } from './rawRows.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
export const OPEN = (): { where: string; params: unknown[] } => ({ where: '1=1', params: [] });

/** Rows a step is counted up to (STUDIO_QUERY_COUNT_ROWS, default 100000; 0: every row). */
export function countRows(): number {
    return envInt('STUDIO_QUERY_COUNT_ROWS', 100_000, { min: 0 });
}

export type StepMeasure = {
    index: number;
    /** Rows after the step (at most the cap); null when the step cannot run, with `problem`. */
    rows: number | null;
    /** True when there are more rows than were counted: say "more than {rows}". */
    capped: boolean;
    problem: string | null;
    /**
     * What the step does, counted (a step kind with an effect only): a merge's rows with a match,
     * without one here and without one there, and the rows of each of its four answers; a retype's
     * values per column it could not read. Absent for other steps and a step that cannot run.
     */
    effect?: Record<string, unknown>;
};

export type QueryInput = { tableId?: string; steps: unknown[]; upTo?: number };

/** The owner only: raw rows are read here. */
export function requireOwner(app: ModelApp, userId: string): void {
    if (!userId || userId !== app.userId) throw new HttpError(403, 'owner_only', 'Only the owner of the app reads the rows of its raw data.');
}

/** The model, and the table the steps belong to (a saved model table, or an unsaved one). */
export async function modelAndBase(app: ModelApp, input: QueryInput, deps: ModelDeps): Promise<{ model: Obj; base: Obj }> {
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    if (!model) throw new HttpError(404, 'table_not_found', 'This app has no data model.');
    const base = input.tableId ? tablesOf(model).find((x) => x.id === input.tableId && isModelTable(x)) : { id: 'tbl_preview', key: 'preview', layer: 'model' };
    if (!base) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    return { model, base };
}

/** The tables the plan reads, straight and at the root of every chain, must be the owner's when the one rule says so. */
export function assertOwnerReads(model: Obj, plan: RecipePlan, candidate: Obj, app: ModelApp, userId: string): void {
    const ids = [...(plan.shape?.inputs ?? []), ...recipeRoots(model, candidate).inputs];
    const raw = ids.map((id) => tableOf(model, id)).filter((t) => t && ownerOnlyTable(t));
    if (raw.length) requireOwner(app, userId);
}

/** The sentence of the first guard of a compiled step that fails (a join on keys that repeat), or null. */
export async function guardProblem(app: ModelApp, guards: ReadonlyArray<{ sql: string; params: unknown[]; message: string }>, deps: ModelDeps): Promise<string | null> {
    for (const g of guards) {
        const rows = await deps.read(app, g.sql, g.params);
        if (Number(rows[0]?.n ?? 0) > 0) return g.message;
    }
    return null;
}

/** How many rows every step of a recipe leaves, in one statement (see the header). */
export async function measureSteps(app: ModelApp, userId: string, input: QueryInput, deps: ModelDeps = realModelDeps()): Promise<{ steps: StepMeasure[]; cap: number }> {
    requireOwner(app, userId);
    const { model, base } = await modelAndBase(app, input, deps);
    const cap = countRows();
    const out: StepMeasure[] = [];
    const arms: string[] = [];
    const params: unknown[] = [];
    const effects: Array<{ index: number; candidate: Obj }> = [];
    let stopped = false;
    for (const index of input.steps.keys()) {
        const candidate = candidateOf(model, base, input.steps.slice(0, index + 1));
        const plan = planRecipe(model, candidate);
        if (stopped || plan.errors.length) { out.push({ index, rows: null, capped: false, problem: plan.errors[0] ?? null }); continue; }
        assertOwnerReads(model, plan, candidate, app, userId);
        const compiled = compileRecipe(model, candidate, { access: OPEN, rowIdKey: rowIdKeyOf(candidate), ...(cap > 0 ? { limit: cap + 1 } : {}) });
        const guarded = await guardProblem(app, compiled.guards, deps);
        // A step a guard stops is not counted, and neither are the steps after it.
        if (guarded) { stopped = true; out.push({ index, rows: null, capped: false, problem: guarded }); continue; }
        arms.push(`SELECT ${index} AS i, COUNT(*) AS n FROM (${compiled.sql}) q${index}`);
        params.push(...compiled.params);
        out.push({ index, rows: 0, capped: false, problem: null });
        effects.push({ index, candidate });
    }
    if (arms.length) {
        const answer = await deps.read(app, arms.join(' UNION ALL '), params);
        for (const r of answer) {
            const m = out[Number(r.i)];
            const n = Number(r.n);
            m.capped = cap > 0 && n > cap;
            m.rows = m.capped ? cap : n;
        }
    }
    for (const { index, candidate } of effects) {
        const effect = compileStepEffect(model, candidate, index, { access: OPEN, rowIdKey: rowIdKeyOf(candidate), cap });
        if (effect) out[index].effect = effect.read((await deps.read(app, effect.sql, effect.params))[0] ?? {});
    }
    return { steps: out, cap };
}

export type StepProfile = ProfileResult & { index: number; errors: string[] };

/**
 * The profile of the columns after step `upTo` (the last step without it): the first
 * STUDIO_QUERY_PROFILE_ROWS rows of it, and `truncated` when there are more, so a profile of a
 * prefix always says so. The sentences of what is wrong with the steps come back instead of a profile.
 */
export async function profileStep(app: ModelApp, userId: string, input: QueryInput, deps: ModelDeps = realModelDeps()): Promise<StepProfile> {
    requireOwner(app, userId);
    const { model, base } = await modelAndBase(app, input, deps);
    const index = Number.isInteger(input.upTo) ? Math.max(0, Math.min(input.steps.length - 1, input.upTo as number)) : input.steps.length - 1;
    const candidate = candidateOf(model, base, input.steps.slice(0, index + 1));
    const plan = planRecipe(model, candidate);
    const none: StepProfile = { index, errors: plan.errors, columns: [], rows: 0, truncated: false, cap: profileRows(), leftOut: 0 };
    if (plan.errors.length) return none;
    assertOwnerReads(model, plan, candidate, app, userId);
    const cap = profileRows();
    const compiled = compileRecipe(model, candidate, { access: OPEN, rowIdKey: rowIdKeyOf(candidate), ...(cap > 0 ? { limit: cap + 1 } : {}) });
    const statements = profileStatements({ sql: compiled.sql, params: compiled.params }, plan.output, { rows: cap, columns: profileColumns() });
    const counts = await deps.read(app, statements.counts.sql, statements.counts.params);
    const top = await deps.read(app, statements.top.sql, statements.top.params);
    const personal = personalFieldsOf(model, candidate);
    return { index, errors: [], ...readProfile(statements, { counts, top }, personal, cap) };
}
