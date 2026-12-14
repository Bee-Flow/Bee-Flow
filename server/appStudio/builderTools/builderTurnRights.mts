/**
 * What the AI builder may do when the person who asks is a builder of the app, not its owner
 * (appStudio/buildRights.mts). The turn works on the owner's app with the builder's rights, the
 * same as their hand changes:
 *
 *   - it reads what a builder reads (the draft, the data model, the rows in the designer, the code
 *     files, the tests, the catalog), and builds what a builder builds: screens, actions, the look,
 *     tables, fields and measures. Those writes go through the per-part saves as that builder
 *     (usecases/studioApps/saveParts.mts, saveModelParts.mts), so what the owner must confirm waits
 *     for the owner (appStudio/ownerOnlyChanges.mts);
 *   - every other tool is the owner's: publishing, the app roles, sources and connections, code
 *     files and builds, triggers, the app's settings, writing rows, running actions and tests, the
 *     run log, templates, the owner's automations, documents and saved connections. Those answer
 *     the plain owner-only sentence (OWNER_ONLY), the one every owner's route answers a builder.
 *
 * An allow list on purpose: a tool added later is the owner's until it is listed here.
 *
 * The rows a source loads (a raw table) are read by the owner alone, in the designer as in a turn
 * (routes/studio/appDataBuildRole.js modelFor): a builder's turn reads rows and figures from the
 * model without them (readModelOf), and a read that names one answers loadedTableRefusal. Pure.
 */

import { OWNER_ONLY } from '../buildRights.mts';
import { isLayerTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { ownerOnlyTable } from '../layerReadRole.mts';

/** The tools a builder's turn runs. Writes among them save per part, as the builder. */
export const BUILDER_TURN_TOOLS: ReadonlySet<string> = new Set([
    // reads
    'app_get_draft', 'app_get_node', 'app_get_action', 'app_find_nodes', 'app_inspect_catalog', 'app_list_templates',
    'app_get_data_model', 'app_query_data', 'app_list_connectors', 'app_query_measures', 'app_preview_analysis', 'app_inspect_impact',
    'app_list_assets', 'app_dry_run', 'app_screenshot', 'app_view_image',
    'app_code_list', 'app_code_read', 'app_code_types', 'app_list_tests',
    // the turn's own bookkeeping
    'app_set_plan', 'app_propose_plan', 'app_mark_phase', 'app_ask_questions', 'app_finalize',
    // the definition: screens, sections, components, actions, the look (saved per part)
    'app_set_theme', 'app_set_nav_groups', 'app_set_shell', 'app_set_variables', 'app_set_public_access',
    'app_add_screen', 'app_update_screen', 'app_remove_screen', 'app_reorder_screens',
    'app_add_section', 'app_update_section', 'app_move_section', 'app_remove_section',
    'app_add_components', 'app_update_component', 'app_move_node', 'app_remove_node', 'app_wrap_nodes', 'app_unwrap_node',
    'app_set_action', 'app_add_analysis', 'app_remove_action', 'app_bind_action', 'app_update_step',
    // the data model: tables, fields and measures (saved per object)
    'app_upsert_table', 'app_remove_table', 'app_upsert_measure', 'app_remove_measure', 'app_set_calendar',
]);

/**
 * The assistant's tools for a model table's recipe (warehouse/recipeTools.mts). They read the raw
 * rows of the app and write the steps that make its model tables, so they are the owner's: off the
 * list above, and refused with the owner-only answer in a team run a builder started as well.
 */
export const RECIPE_TOOLS: ReadonlySet<string> = new Set(['app_preview_recipe', 'app_propose_column', 'app_set_recipe']);

export type OwnerOnlyRefusal = { error: string; code: string; msg: { key: string }; _fixHint: string };

/** The answer to a builder's turn calling an owner's tool, or null when the builder may run it. */
export function builderTurnRefusal(name: string): OwnerOnlyRefusal | null {
    return BUILDER_TURN_TOOLS.has(name) ? null : ownerOnlyRefusal();
}

/** The owner-only sentence as a tool result: the plain sentence, its key, and what the model does next. */
export function ownerOnlyRefusal(): OwnerOnlyRefusal {
    return {
        error: OWNER_ONLY.message,
        code: OWNER_ONLY.code,
        msg: { ...OWNER_ONLY.msg },
        _fixHint: 'The person you build with is a builder of this app, not its owner, and this part is the owner\'s. Do not call it again; say in one sentence that the owner of the app does this, and go on with what a builder may change.',
    };
}

type MenuTool = { function?: { name?: string }; name?: string };

/** The tool menu of a builder's turn: only the tools it runs, so the model is not offered what it would be refused. */
export function builderTurnMenu<T extends MenuTool>(tools: readonly T[]): T[] {
    return tools.filter((t) => BUILDER_TURN_TOOLS.has(String(t?.function?.name ?? t?.name ?? '')));
}

/** The machine note that opens a builder's turn: whose app this is, and what waits for the owner. */
export const BUILDER_TURN_PREFIX = '[BUILDER TURN — machine-generated, not from the human user]';

/**
 * The note in place of the owner's automations and documents, which a builder does not see. Pure.
 */
export function renderBuilderTurnNote(): string {
    return `${BUILDER_TURN_PREFIX}
The person you build with is a builder of this app, not its owner. You may change screens, sections, components, actions, the look, tables, fields and measures; the tools you have are the ones a builder may use.
Some changes wait for the owner to confirm them (a tool result then carries waitsForOwner): tell the person in one sentence that it waits for the owner, and do not make it again.
What only the owner does (the app's roles and who gets them, publishing, sources and connections, code, triggers, the app's settings, writing rows, running tests) has no tool here and does not wait for the owner by itself: leave it out of your plan, and say in one plain sentence that the owner of the app does that part, so the person asks the owner. Never mention tools, menus or calls.
Answer in the language the person writes in, from your first word.
The owner's automations and documents are not listed for a builder: keep an existing run_automation or fill_document step as it is, and do not add a new one; the owner connects those.`;
}

/**
 * Who reads data in a turn: the person it runs for. A builder's turn works on the owner's app (the
 * stores are scoped by the owner), but a read of a linked organisation table, a dataset or a
 * measure is graded for the builder: never more than they may read themselves.
 */
export function readerOf(draftWrap: { userId?: unknown; actorId?: unknown } | null | undefined): string {
    const actor = draftWrap?.actorId;
    return typeof actor === 'string' && actor ? actor : String(draftWrap?.userId ?? '');
}

/** The draft of a turn that a builder of the app runs (set by the turn's set-up). */
export function isBuilderTurn(draftWrap: unknown): boolean {
    return !!draftWrap && typeof draftWrap === 'object' && (draftWrap as { buildRole?: unknown }).buildRole === 'builder';
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** The ids and keys of the tables only the owner reads (the tables a source loads: appStudio/layerReadRole.mts). */
function loadedRefs(model: unknown): Set<unknown> {
    return new Set(listOf(isObj(model) ? model.tables : null).filter((t) => ownerOnlyTable(t)).flatMap((t) => [t.id, t.key]));
}

/**
 * The data model a turn reads rows and figures from. A builder's: without the tables a source loads,
 * so a lookup or a rollup into one reads null (a measure never reads one: measureValidate.mts). The
 * turn's own model keeps them: a builder's save compares with the whole model, and their structure
 * is the designer's.
 */
export function readModelOf(draftWrap: { dataModel?: unknown } | null | undefined): unknown {
    const model = draftWrap?.dataModel ?? null;
    // Every layer table: a model table is read by app_query_data alone, under the builder's own role.
    if (!isBuilderTurn(draftWrap) || !isObj(model) || !listOf(model.tables).some((t) => isLayerTable(t))) return model;
    return { ...model, tables: listOf(model.tables).filter((t) => !isLayerTable(t)) };
}

export type LoadedRefusal = { error: string; code: 'owner_only'; _fixHint: string };

/** The answer to a builder's turn that reads a table a source loads (by id or key), or null. */
export function loadedTableRefusal(draftWrap: { dataModel?: unknown } | null | undefined, ref: unknown): LoadedRefusal | null {
    if (!isBuilderTurn(draftWrap) || (typeof ref !== 'string' || !ref) || !loadedRefs(draftWrap?.dataModel).has(ref)) return null;
    return {
        error: 'Only the owner of the app reads the rows a source loaded.',
        code: 'owner_only',
        _fixHint: 'The person you build with is a builder of this app, not its owner. Do not read this table again; build on the app tables, and say in one sentence that the owner reads what a source loaded.',
    };
}
