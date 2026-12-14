/**
 * The warehouse calls that wait for a person's confirmation (usecases/ai/appStudioBuilder/
 * heldChanges.mts holds them in the product with its confirmation card):
 *
 *   app_upsert_source  the mapping of a source and its raw table (a dry run never waits); the card
 *                      names where the source reads and the owner's saved connection it signs in
 *                      with, for a new source and a changed one
 *   app_remove_source  a source and its raw table go, with the rows it loaded
 *   app_run_data_job   a real load (mode "run"); a trial and a status read never wait
 *   app_set_recipe     new steps for a model table, or a new model table (recipeTools.mts): the card names
 *                      the table and how many steps; the table is refreshed from the raw data afterwards
 *
 * Over MCP there is no confirmation card yet, so these calls are refused there with the sentence
 * that a person confirms them in the editor (mcpConfirmRefusal).
 */

import { loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { readersOf } from './dataModelView.mts';
import { quoted, whereItReads } from './sourceOrigin.mts';
import { changedConnections } from './sourceState.mts';
import { planUpsert } from './sourceTools.mts';
import { recipeImpact } from './modelTables.mts';

type Obj = Record<string, unknown>;
type Draft = { dataModel?: unknown; rowCounts?: Record<string, unknown> | null; [k: string]: unknown };
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export const WAREHOUSE_CONFIRMABLE: ReadonlySet<string> = new Set(['app_upsert_source', 'app_remove_source', 'app_run_data_job', 'app_set_recipe']);

function sourceOf(draft: Draft, id: unknown): Obj | null {
    return loadSources(draft.dataModel).find((c) => c.id === id) ?? null;
}

function tableName(draft: Draft, tableId: unknown): string {
    const tables = isObject(draft.dataModel) && Array.isArray(draft.dataModel.tables) ? draft.dataModel.tables.filter(isObject) : [];
    const t = tables.find((x) => x.id === tableId);
    return quoted(t?.name || t?.key || tableId);
}

function rowsOf(draft: Draft, tableId: unknown): number {
    return Number((isObject(draft.rowCounts) ? draft.rowCounts : {})[String(tableId)]) || 0;
}

function upsertPrompt(a: Obj, draft: Draft): string | null {
    if (a.dryRun === true) return null;
    const before = typeof a.sourceId === 'string' ? sourceOf(draft, a.sourceId) : null;
    // The source as the call would save it (the tool refuses a call that does not plan).
    const plan = planUpsert(draft.dataModel, a, { source: 'conn_pending' });
    const after = 'error' in plan ? { ...(before ?? {}), kind: before?.kind ?? a.kind } : plan.source;
    const where = whereItReads(after.kind, after);
    if (before) {
        const moves = !('error' in plan) && changedConnections(draft.dataModel, plan.model).length ? ' It waits for your confirmation in the Sources tab again before it loads.' : '';
        return `Change source ${quoted(before.name || before.id)}? ${where} Its next load writes the raw table as mapped now.${moves}`;
    }
    const t = isObject(a.table) ? a.table : {};
    const table = t.name || t.key || 'new table';
    return `Add the source ${quoted(a.name || table)} with its raw table ${quoted(table)} as a draft? ${where} It loads nothing until you confirm it in the Sources tab.`;
}

/**
 * The card of a removal names the rows that go and what reads the table. While something still
 * reads it (a relation, a measure) the tool refuses at once and names those, so there is no card.
 */
function removePrompt(a: Obj, draft: Draft): string | null {
    const s = sourceOf(draft, a.sourceId);
    if (!s) return null;
    const target = isObject(s.load) ? s.load.target : null;
    if (typeof target === 'string' && readersOf(draft.dataModel, target).length) return null;
    const rows = rowsOf(draft, target);
    return `Remove source ${quoted(s.name || s.id)} and its raw table ${tableName(draft, target)}${rows ? ` with its ${rows} row(s)` : ''}? Nothing else in the app reads that table. Queued loads are cancelled.`;
}

function runPrompt(a: Obj, draft: Draft): string | null {
    if (a.mode !== 'run' || a.status === true) return null;
    const s = sourceOf(draft, a.sourceId);
    return s ? `Load source ${quoted(s.name || s.id)} now into ${tableName(draft, isObject(s.load) ? s.load.target : null)}?` : null;
}

const keepOf = (a: Obj): { keep?: string[] } => (Array.isArray(a.keep) ? { keep: a.keep.filter((k): k is string => typeof k === 'string') } : {});
const impactName = (i: { kind: string; name?: string; text?: string }): string => String(i.name ?? i.text ?? i.kind);

/** Whether new steps for a table break something in the app: the card then says so, and only the person's "apply" saves them. */
export function recipeNeedsConfirm(a: Obj, draft: Draft): boolean {
    return typeof a.tableId === 'string' && Array.isArray(a.steps) && isObject(draft.dataModel) && recipeImpact(draft.dataModel, a.tableId, { steps: a.steps, ...keepOf(a) }, draft.def).length > 0;
}

function recipePrompt(a: Obj, draft: Draft): string | null {
    const n = Array.isArray(a.steps) ? a.steps.length : 0;
    const steps = n ? ` with ${n} step${n === 1 ? '' : 's'}` : '';
    if (typeof a.tableId === 'string' && a.tableId) {
        const hit = Array.isArray(a.steps) && isObject(draft.dataModel) ? recipeImpact(draft.dataModel, a.tableId, { steps: a.steps, ...keepOf(a) }, draft.def) : [];
        const used = hit.length ? ` These steps drop or rename fields that ${hit.slice(0, 5).map(impactName).join(', ')}${hit.length > 5 ? ' and more' : ''} use.` : '';
        return `Save the new steps${steps} of table ${tableName(draft, a.tableId)}? The table is refreshed from the raw data afterwards, so its rows change.${used}`;
    }
    if (typeof a.from === 'string') return `Make the model table ${quoted(a.name || 'new table')} from raw table ${tableName(draft, a.from)}${steps}? Only you can read it until you give roles access in its panel. It is filled from the raw data in the background.`;
    return null;
}

const PROMPTS: Readonly<Record<string, (a: Obj, draft: Draft) => string | null>> = Object.freeze({
    app_upsert_source: upsertPrompt, app_remove_source: removePrompt, app_run_data_job: runPrompt, app_set_recipe: recipePrompt,
});

/** The question on the confirmation card, or null when the call may run as it is. */
export function warehouseConfirmPrompt(name: string, args: unknown, draft: Draft): string | null {
    return Object.hasOwn(PROMPTS, name) ? PROMPTS[name](isObject(args) ? args : {}, draft) : null;
}

/** Over MCP: the refusal for a call that waits for a person, or null when it may run. */
export function mcpConfirmRefusal(name: string, args: unknown, draft: Draft): { error: string; code: string; _fixHint: string } | null {
    if (!WAREHOUSE_CONFIRMABLE.has(name)) return null;
    const prompt = warehouseConfirmPrompt(name, args, draft);
    if (!prompt) return null;
    return {
        error: `${name} waits for a person's confirmation, which MCP cannot give: a person confirms it in the App Studio editor.`,
        code: 'needs_confirmation',
        _fixHint: name === 'app_upsert_source' ? 'Call it with dryRun: true to check the source; the owner saves it in the editor.' : 'Ask the owner to do this in the editor.',
    };
}
