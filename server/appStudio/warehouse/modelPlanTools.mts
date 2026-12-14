/**
 * The assistant's two tools for "Make this a model" (modelPlan.mts), on the Data pack of the Tables
 * tab and of a model table's screen (dataPack/dataPackView.mts):
 *
 *   app_model_shape    { tableId }   read-only: the plan in a few lines (what one row is, the things
 *                      with their keys and columns, disagreements and rows without a key, the main
 *                      date, what stays). Column keys and counts only, never a value of a row.
 *   app_propose_model  { tableId, keys?, names? }   a proposal: the things to split off (every thing
 *                      the shape found, or the ones whose keys are given), checked against the model
 *                      as the apply would make them. Nothing is saved: the chat shows it as a card
 *                      whose Apply goes through the same route as the panel (make-model).
 *
 * Both are the OWNER's, like every model table route: refused in a builder's turn and for any other
 * actor, and with the warehouse off (toolDeps.mts gateOf).
 */

import { isBuilderTurn, ownerOnlyRefusal } from '../builderTools/builderTurnRights.mts';
import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { modelPlan, modelWithPlan, type ModelPlan, type PlanThing } from './modelPlan.mts';
import { realModelDeps, type ModelDeps } from './modelTables.mts';
import { tableOf } from './personalKeys.mts';
import { appOf, gateOf, toolDeps, type Draft, type ToolDeps } from './toolDeps.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The reads of the tools, over the draft's own data model. */
export type PlanToolDeps = { modelDeps(draft: Draft, tools: ToolDeps): ModelDeps };
export const planToolDeps: PlanToolDeps = {
    modelDeps: (draft, tools) => ({ ...realModelDeps(), getModel: async () => (isObject(draft.dataModel) ? draft.dataModel : null), audit: tools.audit }),
};

async function gate(draft: Draft, deps: ToolDeps): Promise<Obj | null> {
    if (isBuilderTurn(draft) || (typeof draft.actorId === 'string' && draft.actorId && draft.actorId !== draft.userId)) return { ...ownerOnlyRefusal() };
    return gateOf(draft, deps);
}

/** The model table a call names, or the refusal the model reads. */
function tableIdOf(draft: Draft, args: unknown): string | Obj {
    const a = isObject(args) ? args : {};
    const id = typeof a.tableId === 'string' ? a.tableId : '';
    const t = id ? tableOf(isObject(draft.dataModel) ? draft.dataModel : {}, id) : null;
    return t && isModelTable(t) ? id : { error: `Unknown tableId ${JSON.stringify(id)}: it is not a model table of this app.`, _fixHint: 'app_get_data_model { view: "overview" } lists the model tables.' };
}

async function planOf(draft: Draft, args: unknown, deps: ToolDeps, pd: PlanToolDeps): Promise<{ tableId: string; plan: ModelPlan } | Obj> {
    const refused = await gate(draft, deps);
    if (refused) return refused;
    const tableId = tableIdOf(draft, args);
    if (typeof tableId !== 'string') return tableId;
    try {
        return { tableId, plan: await modelPlan(appOf(draft), draft.userId, tableId, pd.modelDeps(draft, deps)) };
    } catch (e) {
        const err = e as { status?: number; message?: string };
        if (typeof err.status !== 'number') throw e;
        return { error: String(err.message ?? 'The table could not be read.') };
    }
}

const n = (v: number): string => v.toLocaleString('en-US');

/** The plan in a few lines: column keys and counts only (the header). */
export function shapeText(tableId: string, p: ModelPlan): string {
    const lines = [`shape ${tableId} ${p.capped ? 'over ' : ''}${n(p.rows)} rows`];
    if (p.grain) lines.push(`row  ${p.grain.fields.join(' + ')} unique`);
    p.things.forEach((t, i) => {
        lines.push(`g${i + 1} ${t.name} by ${t.key}  ${n(t.values)} values`, `   ${t.columns.join(' · ')}`);
        const notes = [...t.disagreeColumns.map((d) => `${d.key} on ${n(d.disagree)} keys`), ...(t.unknownRows ? [`empty key ${n(t.unknownRows)} rows`] : [])];
        if (notes.length) lines.push(`   disagree: ${notes.join(' · ')}`);
    });
    if (p.date) lines.push(`date ${p.date.field} ${n(p.date.days)} days${p.date.calendar ? ' → calendar' : ''}`);
    lines.push(`stay ${p.facts.filter((f) => !p.things.some((t) => t.key === f) && !p.grain?.fields.includes(f)).join(' · ') || '-'}`);
    const not = p.notThings.filter((x) => x.within === null);
    if (not.length) lines.push(`not a thing: ${not.map((x) => `${x.column} (${n(x.values)} values)`).join(', ')}`);
    return lines.join('\n');
}

export async function modelShapeTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, pd: PlanToolDeps = planToolDeps): Promise<Obj> {
    const got = await planOf(draft, args, deps, pd);
    if (!('plan' in got)) return got;
    const { tableId, plan } = got as { tableId: string; plan: ModelPlan };
    if (plan.errors.length) return { errors: plan.errors.slice(0, 3), _fixHint: 'The steps of this table cannot run: fix them first.' };
    return { shape: shapeText(tableId, plan) };
}

const PROPOSAL_NOTE = 'Nothing is made yet: the user sees the proposal as a card in the chat and applies or dismisses it. Say in one or two sentences which tables it makes, with the counts.';

/** The things of a proposal: the plan's, or those whose keys are given, with a name the call gives. */
function chosenThings(plan: ModelPlan, a: Obj): PlanThing[] | Obj {
    const keys = Array.isArray(a.keys) ? a.keys.filter((k): k is string => typeof k === 'string') : null;
    const names = isObject(a.names) ? a.names : {};
    const unknown = keys?.filter((k) => !plan.things.some((t) => t.key === k)) ?? [];
    if (unknown.length) return { error: `${unknown.join(', ')} is no key app_model_shape found for a thing.`, _fixHint: 'Propose the keys app_model_shape lists, or leave keys out for all of them.' };
    const things = plan.things.filter((t) => !keys || keys.includes(t.key)).map((t) => (typeof names[t.key] === 'string' && (names[t.key] as string).trim() ? { ...t, name: (names[t.key] as string).trim().slice(0, 120) } : t));
    return things.length ? things : { error: 'This table has no group of columns that repeats: there is nothing to split off.', _fixHint: 'Tell the user the table already is one table of one kind of row.' };
}

export async function proposeModelTool(draft: Draft, args: unknown, deps: ToolDeps = toolDeps, pd: PlanToolDeps = planToolDeps): Promise<Obj> {
    const got = await planOf(draft, args, deps, pd);
    if (!('plan' in got)) return got;
    const { tableId, plan } = got as { tableId: string; plan: ModelPlan };
    if (plan.errors.length) return { errors: plan.errors.slice(0, 3) };
    const things = chosenThings(plan, isObject(args) ? args : {});
    if (!Array.isArray(things)) return things;
    const input = { things: things.map(({ key, name, columns, rule, order, unknown }) => ({ key, name, columns, rule, ...(order ? { order } : {}), unknown })), ...(plan.grain ? { grain: plan.grain.fields } : {}) };
    try {
        // Checked as the apply makes it; the impact on screens waits for the person's confirmation there.
        modelWithPlan(isObject(draft.dataModel) ? draft.dataModel : null, tableId, { ...input, confirm: true });
    } catch (e) {
        const err = e as { status?: number; message?: string };
        if (typeof err.status !== 'number') throw e;
        return { error: String(err.message), _fixHint: 'This plan cannot be made as it is; tell the user what the sentence says.' };
    }
    return {
        proposal: {
            tableId, ...input,
            counts: things.map((t) => ({ key: t.key, rows: t.newRows, disagree: t.disagree, unknownRows: t.unknownRows })),
        },
        note: PROPOSAL_NOTE,
    };
}
