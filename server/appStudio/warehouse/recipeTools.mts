/**
 * The assistant's tools for a model table's recipe, the steps that make it from the raw tables:
 *
 *   app_preview_recipe   { tableId?, steps?, upTo?, limit? }   the columns, a few rows and the profile of the
 *                        columns after a step; the saved steps of the table, or steps not saved yet
 *   app_propose_column   { tableId?, steps?, upTo?, name, expr, examples? }   one more column as a formula: checked by
 *                        the step's own check and counted over the whole column in SQL; nothing is saved
 *   app_set_recipe       { tableId, steps | patch, keep? } | { from, name?, steps? }   new steps for a model table, or a new
 *                        model table from a raw table; a person confirms it in the chat first
 *
 * All three are the OWNER's: not on the list a builder's turn may run (builderTurnRights.mts), refused
 * in a team run a builder started (team/agentGate.mts), and over MCP the owner's token only
 * (mcpOwnerOnly.mts). All three refuse while the AI in the query editor is off (queryAiSwitch.mts).
 *
 * WHAT GOES TO THE MODEL. A read tool answers rows and a profile only through aiDataPayload.mts and
 * profileForModel: the columns that hold a person's value, or carry one by their lineage, as a count
 * and never a value; the Privacy Shield over the text that is left, the text values of a profile
 * included; at most STUDIO_WH_AI_ROWS rows. Steps that filter, join, de-duplicate or group on such a
 * column, count a formula over it, or compute a new column from it are refused (recipeReadGuard.mts),
 * in a step given to a read and in one given to a write, before anything is read. A formula that reads such a column is refused for a
 * proposal; the owner makes that column by hand. Each answer that carries rows is written to the audit
 * list (studio_wh_query_ai_rows): the table and how many rows, never a value.
 *
 * WHAT IS SAVED. app_set_recipe saves through the data model store like the editor does
 * (modelTables.mts modelWithRecipe / modelWithNewTable): the same validation, the same check before
 * publication, the same audit and the same queued refresh. A model table it makes starts with the owner
 * alone; who else reads it changes only in the table's panel. A step is validated by its kind's own
 * check and compiled by the recipe compiler before anything is shown or saved: what the assistant
 * writes is a step, never SQL.
 */

import { planRecipe } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { isBuilderTurn, ownerOnlyRefusal } from '../builderTools/builderTurnRights.mts';
import { aiDataPayload, aiRowCap, payloadNote } from './aiDataPayload.mts';
import { maskedFieldsOf, maskedRefusal } from './maskedReadGuard.mts';
import { afterRecipeSaved, afterTableCreated, candidateOf, modelWithNewTable, modelWithRecipe, previewRecipe, previewRows, realModelDeps, type ModelDeps } from './modelTables.mts';
import { profileStep } from './queryPreview.mts';
import { profileForModel } from './columnProfile.mts';
import { queryAiAvailability } from './queryAiSwitch.mts';
import { checkColumn, readsOf, type ColumnCheck } from './recipeExprPropose.mts';
import { recipeReadRefusal } from './recipeReadGuard.mts';
import { personalFieldsOf, tableOf } from './personalKeys.mts';
import { appOf, gateOf, toolDeps, type Draft, type ToolDeps } from './toolDeps.mts';
import { expandRecipePatch } from '../dataPack/stepPatch.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What the three tools reach beyond the warehouse's own deps, in one object a test can change member by member. */
export interface RecipeToolDeps {
    queryAi: typeof queryAiAvailability;
    /** The reads and writes of a recipe (modelTables.mts), over the draft's own data model. */
    modelDeps(draft: Draft, tools: ToolDeps): ModelDeps;
}

export const recipeToolDeps: RecipeToolDeps = {
    queryAi: queryAiAvailability,
    modelDeps: (draft, tools) => ({ ...realModelDeps(), getModel: async () => (isObject(draft.dataModel) ? draft.dataModel : null), audit: tools.audit }),
};

/** The rows of a proposal the model sees to check its formula. */
const SAMPLE_ROWS = 5;

const OFF_HINT = 'Tell the user: the assistant in the query editor is turned off here. Nothing was read or changed.';

/** Null when the tools may run for this draft, else the refusal the model reads. */
async function gate(draft: Draft, deps: ToolDeps, rd: RecipeToolDeps): Promise<Obj | null> {
    // A builder of the app is never here (builderTurnRights.mts, agentGate.mts); a draft that says it is one is refused again.
    if (isBuilderTurn(draft) || (typeof draft.actorId === 'string' && draft.actorId && draft.actorId !== draft.userId)) return { ...ownerOnlyRefusal() };
    const refused = await gateOf(draft, deps);
    if (refused) return refused;
    const ai = await rd.queryAi(draft.orgId ?? null);
    return ai.ok ? null : { error: ai.message, code: ai.code, _fixHint: OFF_HINT };
}

/** A sentence for an error the recipe code throws (an HttpError), as the tool's refusal. */
async function attempt(work: () => Promise<Obj>): Promise<Obj> {
    try {
        return await work();
    } catch (e) {
        const err = e as { status?: number; code?: string; message?: string; details?: { errors?: string[]; impact?: unknown[] } };
        if (typeof err.status !== 'number') throw e;
        return { error: String(err.message ?? 'The recipe could not be read.'), ...(err.code ? { code: err.code } : {}), ...(err.details?.errors?.length ? { errors: err.details.errors } : {}), ...(err.details?.impact ? { impact: err.details.impact } : {}), _fixHint: err.code === 'model_fields_in_use' ? 'Tell the user what these steps break (the impact list). Only the user confirms it, on the card the chat shows when you call app_set_recipe: do not try to confirm it yourself.' : 'Fix the steps as the sentence says; app_inspect_catalog lists the step kinds and the formula functions.' };
    }
}

type Resolved = { tableId?: string; steps: unknown[]; base: Obj; last: number };

/** The table and the steps a call is about: the steps it gives, or the saved steps of the table. */
function resolve(draft: Draft, a: Obj): Resolved | Obj {
    const model = isObject(draft.dataModel) ? draft.dataModel : {};
    const tableId = typeof a.tableId === 'string' && a.tableId ? a.tableId : undefined;
    const table = tableId ? tableOf(model, tableId) : null;
    if (tableId && !(table && isModelTable(table))) return { error: `Unknown tableId ${JSON.stringify(tableId)}: it is not a model table of this app.`, _fixHint: 'app_get_data_model { view: "overview" } lists the model tables.' };
    const steps = Array.isArray(a.steps) ? a.steps : savedSteps(table);
    if (!steps?.length || !steps.every(isObject)) return { error: 'Give steps: a list of steps, each an object with one key (its kind), or the tableId of a model table that has some.', _fixHint: 'The first step is { from: "<raw table id>" }.' };
    const last = Number.isInteger(a.upTo) ? Math.max(0, Math.min(steps.length - 1, a.upTo as number)) : steps.length - 1;
    return { ...(tableId ? { tableId } : {}), steps, base: table ?? { id: 'tbl_preview', key: 'preview', layer: 'model' }, last };
}

/** The saved steps of a model table, or null. */
function savedSteps(table: Obj | null): unknown[] | null {
    return table && isObject(table.recipe) && Array.isArray(table.recipe.steps) ? table.recipe.steps : null;
}

const isResolved = (r: Resolved | Obj): r is Resolved => Array.isArray((r as Resolved).steps);

/** The saved steps of a model table of the draft's model ([] for a table not saved yet): what the owner wrote, not the assistant. */
const savedOf = (model: unknown, tableId: string | undefined): unknown[] => (tableId ? savedSteps(tableOf(model, tableId)) ?? [] : []);

const cap = (limit: unknown): number => {
    const own = Number.isInteger(limit) && (limit as number) >= 1 ? (limit as number) : 0;
    const ceiling = aiRowCap() || previewRows();
    return own ? Math.min(own, ceiling) : ceiling;
};

/** The audit line of an answer that sent rows to the model provider: which tool, which table, how many rows, how many columns left out. */
async function auditRows(draft: Draft, deps: ToolDeps, what: { tool: string; tableId: string }, p: { rows: readonly unknown[]; personalColumns?: readonly unknown[] }): Promise<void> {
    if (p.rows.length > 0) await deps.audit('studio_wh_query_ai_rows', { type: 'studio_app', id: String(draft.appId), orgId: draft.orgId ?? null }, draft.userId, { ...what, rows: p.rows.length, withheld: p.personalColumns?.length ?? 0 });
}

export async function previewRecipeTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, rd: RecipeToolDeps = recipeToolDeps): Promise<Obj> {
    const refused = await gate(draft, deps, rd);
    if (refused) return refused;
    return attempt(async () => {
        const a = isObject(args) ? args : {};
        const r = resolve(draft, a);
        if (!isResolved(r)) return r;
        const model = draft.dataModel as Obj;
        const candidate = candidateOf(model, r.base, r.steps.slice(0, r.last + 1));
        const masked = await recipeReadRefusal(draft, model, candidate, deps.payload, savedOf(model, r.tableId));
        if (masked) return { ...masked };
        const app = appOf(draft);
        const md = rd.modelDeps(draft, deps);
        const input = { ...(r.tableId ? { tableId: r.tableId } : {}), steps: r.steps, upTo: r.last };
        const shown = await previewRecipe(app, input, md);
        const personal = personalFieldsOf(model, candidate);
        const columns = shown.columns.map((c) => ({ key: c.key, type: c.type, ...(personal[c.key] ? { personal: true } : {}) }));
        if (shown.errors.length) return { tableId: r.tableId ?? null, upTo: r.last, errors: shown.errors, columns, _fixHint: 'These steps cannot run yet: fix them as the sentences say, then preview again.' };
        const profile = await profileForModel(await profileStep(app, app.userId, input, md), { tool: 'app_preview_recipe', appId: app.id, ownerId: app.userId, orgId: app.organizationId ?? null, optInIds: [] }, deps.payload);
        const p = await aiDataPayload({
            tool: 'app_preview_recipe', appId: app.id, ownerId: app.userId, orgId: app.organizationId ?? null,
            rows: shown.rows, personal, maxRows: cap(a.limit), optInIds: [], shield: true,
        }, deps.payload);
        await auditRows(draft, deps, { tool: 'app_preview_recipe', tableId: r.tableId ?? 'unsaved' }, p);
        const note = payloadNote(p);
        return {
            tableId: r.tableId ?? null, upTo: r.last, steps: r.steps.length, columns, rows: p.rows, truncated: p.truncated || shown.truncated,
            profile: { rows: profile.rows, truncated: profile.truncated, cap: profile.cap, leftOut: profile.leftOut, columns: profile.columns },
            ...(p.personalColumns ? { personalColumns: p.personalColumns } : {}),
            ...(note ? { _privacyNote: note } : {}),
            note: 'Nothing was saved. The profile covers the rows of the step as far as its cap reads; personal columns carry their counts only.',
        };
    });
}

/** The refusal of a proposal that reads a personal column or lets an example name one; null when it reads none. */
async function personalInputRefusal(draft: Draft, model: Obj, candidate: Obj, named: { reads: readonly string[]; examples: unknown }, deps: ToolDeps): Promise<Obj | null> {
    const masked = await maskedFieldsOf(draft, model, candidate, deps.payload);
    const given = (Array.isArray(named.examples) ? named.examples : []).flatMap((e) => (isObject(e) && isObject(e.values) ? Object.keys(e.values) : []));
    const hits = [...new Set([...named.reads, ...given])].filter((k) => Object.hasOwn(masked, k));
    if (!hits.length) return null;
    return { ...maskedRefusal(hits), _fixHint: `A formula over ${hits.map((h) => `"${h}"`).join(', ')} is made by the owner by hand in the query editor: the AI model does not read what a personal column holds. Propose a column over the other columns, or say so in one sentence.` };
}

/** A few rows of the columns the proposed formula reads and the new one, through the one door to the model (aiDataPayload.mts). */
async function proposalSample(draft: Draft, r: Resolved, check: ColumnCheck, deps: ToolDeps, md: ModelDeps): Promise<Awaited<ReturnType<typeof aiDataPayload>>> {
    const app = appOf(draft);
    const model = draft.dataModel as Obj;
    const withStep = [...r.steps.slice(0, r.last + 1), check.step];
    const shown = await previewRecipe(app, { ...(r.tableId ? { tableId: r.tableId } : {}), steps: withStep }, md);
    const keys = [...check.reads, check.name];
    const kinds = personalFieldsOf(model, candidateOf(model, r.base, withStep));
    return aiDataPayload({
        tool: 'app_propose_column', appId: app.id, ownerId: app.userId, orgId: app.organizationId ?? null,
        rows: shown.rows.slice(0, SAMPLE_ROWS).map((row) => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]))),
        personal: Object.fromEntries(Object.entries(kinds).filter(([k]) => keys.includes(k))), maxRows: Math.min(SAMPLE_ROWS, cap(undefined)), optInIds: [], shield: true,
    }, deps.payload);
}

/**
 * A proposal reaches the person as a card in the query editor of its table (the stream's tool result,
 * agent-hub hooks/appBuilderStream/columnProposals.ts), with its own button in their language. What
 * the model says beside it stays plain words: no formula, no id, no button label of its own.
 */
const PROPOSAL_NOTE = 'Nothing was saved. The proposal shows as a card in the query editor of this table, where the user adds it to the steps and saves them. '
    + 'Tell the user in one sentence, in their language and without the formula, a function name or an id, what the column holds and how many rows get a value, and that the card waits in the query editor. '
    + 'Save the steps with app_set_recipe only when the user asks you to save them.';

const NO_TABLE_HINT = 'Without tableId the card cannot show in the query editor: call app_propose_column again with the tableId of the model table (and upTo, the step to add it after), without steps.';

export async function proposeColumnTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, rd: RecipeToolDeps = recipeToolDeps): Promise<Obj> {
    const refused = await gate(draft, deps, rd);
    if (refused) return refused;
    return attempt(async () => {
        const a = isObject(args) ? args : {};
        const r = resolve(draft, a);
        if (!isResolved(r)) return r;
        if (typeof a.name !== 'string' || typeof a.expr !== 'string') return { error: 'Give name (the new column) and expr (its formula).', _fixHint: 'expr is written in the recipe language, for example split_part(full_name, \' \', 2); app_inspect_catalog lists the functions.' };
        const model = draft.dataModel as Obj;
        const prefix = r.steps.slice(0, r.last + 1);
        const before = candidateOf(model, r.base, prefix);
        const planned = planRecipe(model, before);
        if (planned.errors.length) return { errors: planned.errors, _fixHint: 'The steps before the new column cannot run: fix them first.' };
        const keptBy = await recipeReadRefusal(draft, model, before, deps.payload, savedOf(model, r.tableId));
        if (keptBy) return { ...keptBy };
        const reads = readsOf(a.expr, planned.output);
        const personal = await personalInputRefusal(draft, model, before, { reads, examples: a.examples }, deps);
        if (personal) return personal;
        const app = appOf(draft);
        const md = rd.modelDeps(draft, deps);
        const input = { ...(r.tableId ? { tableId: r.tableId } : {}), steps: prefix, name: a.name, expr: a.expr, ...(Array.isArray(a.examples) ? { examples: a.examples as never } : {}) };
        const check = await checkColumn(app, app.userId, input, md);
        if (!check.ok) return { ok: false, errors: check.errors, _fixHint: 'Fix the formula as the sentences say and propose again; nothing was saved.' };
        const p = await proposalSample(draft, r, check, deps, md);
        await auditRows(draft, deps, { tool: 'app_propose_column', tableId: r.tableId ?? 'unsaved' }, p);
        const note = payloadNote(p);
        return {
            proposal: {
                tableId: r.tableId ?? null, upTo: r.last, name: check.name, expr: check.expr, step: check.step, type: check.type,
                rows: check.rows, filled: check.filled, empty: check.empty, capped: check.capped, examples: check.examples,
            },
            sample: p.rows,
            ...(note ? { _privacyNote: note } : {}),
            ...(r.tableId ? {} : { _fixHint: NO_TABLE_HINT }),
            note: PROPOSAL_NOTE,
        };
    });
}

type Persisted = Awaited<ReturnType<ToolDeps['persist']>>;

/** Save the model through the draft's own path; the sentence of a refusal comes back as `error`. */
async function persistModel(draft: Draft, next: Obj, rebase: (server: Obj) => Obj, deps: ToolDeps): Promise<Persisted> {
    return deps.persist(draft, next, rebase);
}

type SavePlan = { made: ReturnType<typeof modelWithNewTable> | null; next: Obj; id: string; rebase: (server: Obj) => Obj };

/** The model as a save would leave it (a new model table, or new steps for one) and how to apply the same change to a newer model. Throws an HttpError for steps that cannot run. */
function planSave(draft: Draft, a: Obj): SavePlan {
    const model = (isObject(draft.dataModel) ? draft.dataModel : null) as Obj | null;
    const keep = Array.isArray(a.keep) ? a.keep.filter((k): k is string => typeof k === 'string') : undefined;
    const recipe = { steps: a.steps as unknown[], ...(keep ? { keep } : {}), confirm: a.confirm === true };
    const tableId = typeof a.tableId === 'string' ? a.tableId : '';
    if (tableId) return { made: null, next: modelWithRecipe(model, tableId, recipe, draft.def), id: tableId, rebase: (server) => modelWithRecipe(server, tableId, recipe, draft.def) };
    const made = modelWithNewTable(model, { from: String(a.from), ...(typeof a.name === 'string' ? { name: a.name } : {}), ...(Array.isArray(a.steps) ? { steps: a.steps } : {}) });
    const table = tableOf(made.model, made.tableId) as Obj;
    return { made, next: made.model, id: made.tableId, rebase: (server) => ({ ...server, tables: [...(Array.isArray(server.tables) ? server.tables : []), table] }) };
}

export async function setRecipeTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, rd: RecipeToolDeps = recipeToolDeps): Promise<Obj> {
    const refused = await gate(draft, deps, rd);
    if (refused) return refused;
    return attempt(async () => {
        // A patch on the saved steps becomes the whole list (dataPack/stepPatch.mts); the chat's loop expanded it already.
        const expanded = expandRecipePatch('app_set_recipe', args, draft);
        if ('refusal' in expanded) return { ...expanded.refusal };
        const a = isObject(expanded.args) ? expanded.args : {};
        if (!Array.isArray(a.steps) && typeof a.from !== 'string') return { error: 'Give tableId and steps (a recipe for a model table), patch (changes to its saved steps), or from (a raw table id) to make a new model table.' };
        const app = appOf(draft);
        const md = rd.modelDeps(draft, deps);
        const plan = planSave(draft, a);
        const masked = await recipeReadRefusal(draft, plan.next, tableOf(plan.next, plan.id) as Obj, deps.payload, savedOf(draft.dataModel, typeof a.tableId === 'string' ? a.tableId : undefined));
        if (masked) return { ...masked };
        const saved = await persistModel(draft, plan.next, plan.rebase, deps);
        if (saved.error) return { error: saved.error, _fixHint: 'The data model did not take this save: the sentence says why. Nothing was changed.' };
        const { made, id } = plan;
        const queued = made ? await afterTableCreated(app, made, draft.userId, md) : await afterRecipeSaved(app, id, { steps: (a.steps as unknown[]).length }, draft.userId, md);
        return {
            ok: true, tableId: id, created: !!made, jobId: queued.jobId,
            note: `${made ? 'The model table was made and starts with the owner alone: who else reads it is set in its panel. ' : ''}The table is refreshed from the raw data in the background; follow it with app_list_data_runs.`,
        };
    });
}
