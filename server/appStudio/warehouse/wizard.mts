/**
 * The owner's source wizard and panel (routes/studioWarehouse.mts): the same reads the builder's
 * tools make, on the saved model, answered as HTTP. The owner sees what the AI sees: person
 * columns of an inspection or a trial come as a profile, never their values, so a screenshot of
 * the wizard leaks no more than the chat does. The values reach the AI only after the owner
 * turned them on for one source or table (aiValues.mts), and that switch is audited.
 *
 * A source that is not saved yet is planned with app_upsert_source's arguments (wizardPlan): the
 * wizard and the builder's tool make the same source from the same input.
 */

import { createRequire } from 'node:module';

import { isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { aiValueStore, type AiValueStore } from './aiValues.mts';
import { liveSideOf, tableWasLive, type LiveSide } from './liveTable.mts';
import { refusalProblem, runProblem } from './runProblem.mts';
import { inspectSourceTool, listSavedConnections, runDataJobTool } from './sourceReadTools.mts';
import { connectionRefusal, modelErrors, planRemove, planUpsert, removeSourceTool, upsertSourceTool } from './sourceTools.mts';
import { gateOf, toolDeps, type Draft, type ToolApp, type ToolDeps } from './toolDeps.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;

export interface WizardDeps {
    tools: ToolDeps;
    /** The saved data model and its version (a save from the wizard expects that version). */
    getSaved(app: ToolApp): Promise<{ model: Obj | null; version: number | null }>;
    aiValues: Pick<AiValueStore, 'optedInIds' | 'setOptIn'>;
    /** What is live of the app (liveTable.mts): a raw table that was live asks a reason when it goes. */
    live(app: ToolApp): Promise<LiveSide>;
}

export function realWizardDeps(): WizardDeps {
    return {
        tools: toolDeps,
        getSaved: async (app) => {
            const store = nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj; modelVersion?: number } | null> };
            const row = await store.getDataModel(app.id, app.userId);
            return { model: row?.model ?? null, version: row?.modelVersion ?? null };
        },
        aiValues: aiValueStore(),
        live: (app) => liveSideOf(app.id),
    };
}

const modelOf = async (app: ToolApp, deps: WizardDeps): Promise<Obj | null> => (await deps.getSaved(app)).model;

async function draftOf(app: ToolApp, deps: WizardDeps, model?: Obj): Promise<Draft> {
    const saved = await deps.getSaved(app);
    return { appId: app.id, userId: app.userId, orgId: app.organizationId ?? null, dataModel: model ?? saved.model, dataModelVersion: saved.version };
}

/**
 * A tool's refusal as an HTTP error: the warehouse gate is a 409, an unknown source a 404, the rest a
 * 422. Its details carry what went wrong as a sentence the screen can translate (runProblem.mts): by
 * its code, and a refusal without one is a setting the wizard still has to fix. The tool's own text
 * stays the message, for the details.
 */
function answerOf(out: Obj): Obj {
    if (typeof out.error !== 'string') return out;
    const code = typeof out.code === 'string' ? out.code : null;
    if (code && !REQUIREMENT_CODES.has(code)) throw new HttpError(409, code, out.error, detailsOf(code, out));
    if (out.error.startsWith('Unknown sourceId')) throw new HttpError(404, 'source_not_found', 'This app has no source with that id.', { problem: refusalProblem('source_not_found') });
    const errors = Array.isArray(out.errors) ? ` ${out.errors.slice(0, 5).join(' ')}` : '';
    throw new HttpError(422, code ?? 'source_not_ready', `${out.error}${errors}`, detailsOf(code ?? 'source_not_ready', out));
}

/** The sentence of a refusal by its code; a source in use names how many parts of the app still read its table. */
function detailsOf(code: string, out: Obj): { problem: NonNullable<ReturnType<typeof refusalProblem>> } | undefined {
    const problem = refusalProblem(code, code === 'source_in_use' && Array.isArray(out.readers) ? { n: out.readers.length } : {});
    return problem ? { problem } : undefined;
}

/** What the source still needs from the owner (a saved connection, the file): a 422 with that code. */
const REQUIREMENT_CODES = new Set(['connection_required', 'file_required']);

/**
 * A source's read that failed upstream (no access, a wrong address) is the owner's to fix: a 422
 * with the reason, and in its details what went wrong as a sentence the screen can translate
 * (runProblem.mts); the code and the source's own text stay in the answer.
 */
async function readOf(work: () => Promise<Obj>): Promise<Obj> {
    try {
        return answerOf(await work());
    } catch (e) {
        if (e instanceof HttpError) throw e;
        const err = e as { code?: unknown; message?: unknown };
        const text = e instanceof Error ? e.message : String(e);
        const problem = runProblem(typeof err?.code === 'string' ? err.code : 'source_read_failed', text);
        throw new HttpError(422, 'source_read_failed', `The source could not be read: ${text}`.slice(0, 500), { problem });
    }
}

/** The table a source gets while the wizard only looks at it: replaced by the real proposal before a trial. */
const PROBE_TABLE = { key: 'wizard_probe', name: 'Probe', fields: [{ key: 'probe', type: 'text' }] };

export type WizardStep = 'inspect' | 'trial' | 'save';

/**
 * The wizard's steps on a source that is not saved yet, with the arguments app_upsert_source takes
 * (the builder's tool and the wizard plan a source the same way): inspect reads its first page,
 * trial maps it onto the proposed raw table, save stores it as a draft source (unconfirmed: it
 * loads nothing until the owner confirms it). The owner's click is the person's confirmation the
 * builder's tool waits for.
 */
export async function wizardPlan(app: ToolApp, args: Obj, step: WizardStep, deps: WizardDeps = realWizardDeps()): Promise<Obj> {
    const { dryRun: _dry, ...input } = args;
    if (step === 'save') return answerOf(await upsertSourceTool(await draftOf(app, deps), input, deps.tools));
    const refused = await gateOf(await draftOf(app, deps), deps.tools);
    if (refused) answerOf(refused);
    const probing = step === 'inspect';
    // A paged address is inspected on its first page: its paging goes along with the probe.
    const given = input.load && typeof input.load === 'object' ? input.load as Obj : {};
    const probe = { strategy: 'full', key: ['probe'], ...(given.paging ? { paging: given.paging } : {}) };
    const plan = planUpsert(await modelOf(app, deps), probing ? { ...input, table: PROBE_TABLE, load: probe } : input, { source: 'conn_wizard' });
    if ('error' in plan) answerOf(plan as Obj);
    const planned = plan as Exclude<typeof plan, { error: string }>;
    if (!probing) {
        const errors = modelErrors(planned.model);
        if (errors.length) answerOf({ error: 'The source does not validate.', errors });
    }
    const draft = await draftOf(app, deps, planned.model);
    const missing = await connectionRefusal(draft, planned.source, deps.tools);
    if (missing) answerOf(missing as Obj);
    const sourceId = String(planned.source.id);
    if (probing) return readOf(() => inspectSourceTool(draft, { sourceId }, deps.tools, 'owner')).then(({ note: _n, sourceId: _s, ...out }) => out);
    return readOf(() => runDataJobTool(draft, { sourceId, mode: 'trial' }, deps.tools, 'owner')).then(({ note: _n, sourceId: _s, ...out }) => out);
}

export async function wizardConnections(app: ToolApp, deps: WizardDeps = realWizardDeps()): Promise<Obj> {
    return answerOf(await listSavedConnections(await draftOf(app, deps), {}, deps.tools));
}

export async function wizardInspect(app: ToolApp, sourceId: string, deps: WizardDeps = realWizardDeps()): Promise<Obj> {
    const draft = await draftOf(app, deps);
    const { note: _note, ...out } = await readOf(() => inspectSourceTool(draft, { sourceId }, deps.tools, 'owner'));
    return out;
}

export async function wizardTrial(app: ToolApp, sourceId: string, deps: WizardDeps = realWizardDeps()): Promise<Obj> {
    const draft = await draftOf(app, deps);
    const { note: _note, ...out } = await readOf(() => runDataJobTool(draft, { sourceId, mode: 'trial' }, deps.tools, 'owner'));
    return out;
}

/**
 * The owner removes a source from its panel (after the panel's confirmation): the source and its
 * raw table go in one save, queued runs are cancelled, and it is audited, as app_remove_source does.
 * While a relation or a measure still reads the table: 409 source_in_use, naming them. A raw table
 * that was part of the live app needs the owner's reason, which the save's check records with the
 * removal; without one nothing is saved (422 reason_required, a sentence that asks for it in the
 * dialog). A table made after the last publication goes without one.
 */
export async function wizardRemove(app: ToolApp, sourceId: string, reason: string | undefined, deps: WizardDeps = realWizardDeps()): Promise<Obj> {
    const draft = await draftOf(app, deps);
    const given = typeof reason === 'string' ? reason.trim() : '';
    const plan = planRemove(draft.dataModel, sourceId);
    const table = 'error' in plan ? null : rawTableNamed(draft.dataModel, plan.tableId);
    if (table && !given && tableWasLive(await deps.live(app), draft.dataModel, table.key)) {
        throw new HttpError(422, 'reason_required', `The table "${table.name}" of this source was part of the published app: give a reason why it goes. Nothing was removed.`,
            { problem: refusalProblem('reason_required', { table: table.name }), table });
    }
    const out = await removeSourceTool(draft, { sourceId }, deps.tools, given || undefined);
    if (typeof out.error === 'string' && out.error.startsWith('Could not save the data model')) {
        throw new HttpError(409, 'remove_refused', out.error, { problem: refusalProblem('remove_refused') });
    }
    return answerOf(out);
}

/** What the owner changes by hand in the source panel; a key left out keeps what the source had. */
export type SettingsInput = {
    name?: string;
    /** Minutes between scheduled loads; null: only when the owner loads it. */
    everyMinutes?: number | null;
    /** How many minutes behind its source the table may be (freshness.mts); null: no goal. */
    freshnessMinutes?: number | null;
    /** The type of a column of the raw table, by its key. */
    fields?: Array<{ key: string; type: string }>;
    /** How the source writes the dates and numbers of a column (valueFormats.mts); an empty object drops them. */
    formats?: Record<string, { date?: string; decimal?: string }>;
    /** The columns the owner marks as personal: the raw table's subject fields. */
    subjectFields?: string[];
    /** The columns the owner decided hold no personal data (the register stops proposing them). */
    notPersonal?: string[];
};

/** The upsert arguments that change a saved source by the panel's settings, the rest as it was. */
function settingsArgs(source: Obj, table: Obj, s: SettingsInput): Obj {
    // The load block as it was, in its own order, with only what changed set or dropped: a save that
    // changes no load setting leaves the block equal, so it is no new warehouse work (saveGate.mts).
    const load: Obj = { ...(source.load as Obj) };
    if (s.everyMinutes === null) delete load.schedule;
    else if (s.everyMinutes !== undefined) load.schedule = { everyMinutes: s.everyMinutes };
    if (s.freshnessMinutes === null) delete load.freshness;
    else if (s.freshnessMinutes !== undefined) load.freshness = { targetMinutes: s.freshnessMinutes };
    if (s.formats !== undefined && Object.keys(s.formats).length) load.formats = s.formats;
    else if (s.formats !== undefined) delete load.formats;
    const types = new Map((s.fields ?? []).map((f) => [f.key, f.type]));
    const fields = (Array.isArray(table.fields) ? table.fields as Obj[] : []).map((f) => ({ key: f.key, name: f.name, type: types.get(String(f.key)) ?? f.type }));
    return {
        sourceId: source.id, ...(s.name ? { name: s.name } : {}),
        table: { key: table.key, name: table.name, fields, ...(s.subjectFields ? { subjectFields: s.subjectFields } : {}), ...(s.notPersonal ? { notPersonal: s.notPersonal } : {}) },
        load,
    };
}

/**
 * A column whose type the settings change is converted in the raw table for real, not only in the
 * model: a value that cannot be read as the new type is emptied (the answer's `retyped` counts
 * them), and the next load that reads its row writes it again. A raw table holds what the source
 * gave, so nothing is lost that a load does not bring back.
 */
const RETYPE_SAVE = Object.freeze({ convertTypes: true, onUnconvertible: 'clear' });

/** Does the panel change the type of a column of the table? */
function changesType(table: Obj, s: SettingsInput): boolean {
    const had = new Map((Array.isArray(table.fields) ? table.fields as Obj[] : []).map((f) => [String(f.key), String(f.type ?? 'text')]));
    return (s.fields ?? []).some((f) => had.has(f.key) && had.get(f.key) !== f.type);
}

/**
 * The owner changes a saved source by hand in its panel: its name, how often it loads, the type and
 * format of its columns, and which columns are personal. One save through app_upsert_source, so the
 * checks of the builder's tool apply; a column the table does not have is refused by them.
 */
export async function wizardSettings(app: ToolApp, sourceId: string, s: SettingsInput, deps: WizardDeps = realWizardDeps()): Promise<Obj> {
    const draft = await draftOf(app, deps);
    const source = loadSources(draft.dataModel).find((c) => c.id === sourceId);
    const model = (draft.dataModel ?? {}) as Obj;
    const tables = Array.isArray(model.tables) ? (model.tables as Obj[]) : [];
    const table = source ? tables.find((t) => t && t.id === (source.load as Obj).target) : null;
    if (!source || !table) throw new HttpError(404, 'source_not_found', 'This app has no source with that id.', { problem: refusalProblem('source_not_found') });
    const unknown = (s.fields ?? []).map((f) => f.key).filter((k) => !(table.fields as Obj[] ?? []).some((f) => f.key === k));
    if (unknown.length) throw new HttpError(422, 'source_not_ready', `The table of this source has no column ${unknown.join(', ')}.`);
    const out = await upsertSourceTool(draft, settingsArgs(source, table, s), deps.tools, changesType(table, s) ? { ...RETYPE_SAVE } : undefined);
    if (typeof out.error === 'string' && out.error.startsWith('Could not save the data model')) {
        throw new HttpError(409, 'save_refused', out.error, { problem: refusalProblem('save_refused') });
    }
    return answerOf(out);
}

/** The key and name of a table of the model by id, or null. */
function rawTableNamed(model: unknown, tableId: string | null): { key: string; name: string } | null {
    const tables = model && typeof model === 'object' && Array.isArray((model as Obj).tables) ? (model as { tables: unknown[] }).tables : [];
    const t = tables.find((x): x is Obj => !!x && typeof x === 'object' && (x as Obj).id === tableId);
    if (!t || typeof t.key !== 'string') return null;
    return { key: t.key, name: typeof t.name === 'string' && t.name ? t.name : t.key };
}

/** The ids a switch may name: the app's sources and raw tables. */
function switchableIds(model: Obj | null): Set<string> {
    const tables = model && Array.isArray(model.tables) ? (model.tables as Obj[]).filter((t) => isRawTable(t)) : [];
    return new Set([...loadSources(model), ...tables].map((o) => String(o.id)));
}

export async function aiValuesOf(app: ToolApp, deps: WizardDeps = realWizardDeps()): Promise<{ objectIds: string[] }> {
    const ids = switchableIds(await modelOf(app, deps));
    const on = await deps.aiValues.optedInIds(app.id, app.userId);
    return { objectIds: [...on].filter((id) => ids.has(id)).sort() };
}

/** The owner lets the person values of one source or raw table through to the AI, or stops that. Audited. */
export async function setAiValues(app: ToolApp, objectId: string, enabled: boolean, deps: WizardDeps = realWizardDeps()): Promise<{ objectId: string; enabled: boolean }> {
    if (!switchableIds(await modelOf(app, deps)).has(objectId)) throw new HttpError(404, 'object_not_found', 'This app has no source or raw table with that id.');
    await deps.aiValues.setOptIn(app.id, objectId, app.userId, enabled);
    await deps.tools.audit('studio_wh_ai_values', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, app.userId, { objectId, enabled });
    return { objectId, enabled };
}
