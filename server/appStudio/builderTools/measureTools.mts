/**
 * The builder's measure tools.
 *
 *   app_upsert_measure  { measure }              add a measure, or replace the one with its id or key
 *   app_remove_measure  { measure: <id or key> } remove one nothing uses any more
 *   app_query_measures  { measures, by?, … }     the numbers, as the app owner reads them
 *
 * Both writes save the data model, canonical as the save stores it, through persistDataModel with
 * a rebase that applies the same change again on a newer model; the save itself leaves the audit
 * line (stores/studioAppMeasureAudit.mts: which measure and what was done, never a value). A write
 * is checked first with the save's own validator, so a refusal names the measure and the problem.
 * A change that lets a role see a measure it could not see before is said in `widened`.
 * The query answers at most 200 rows, as app_query_data does.
 *
 * The query answers inside the app-data frame (builderPrompt/appDataFrame.mts): its rows are
 * numbers over what members and visitors wrote.
 */

import { createRequire } from 'node:module';
import { readModelOf, readerOf } from './builderTurnRights.mts';
import { measureDefinitionRefusal, measureQueryRefusal } from '../warehouse/maskedReadGuard.mts';
import { measureErrors } from '../dataModel/measureValidate.mts';
import { widenedMeasures } from '../../core/dataEngine/measures/measureAccess.mts';
import { measuresOf, isCalc, calcDeps, type Measure } from '../../core/dataEngine/measures/measureCalc.mts';
import { runMeasureRead, type MeasureAnswer, type MeasureReadCtx } from '../measureRead.mts';
import { knownMeasuresHint } from '../measureBuilderLines.mts';
import { pgEngineRefusalOf, type PgEngineRefusal } from '../engineGate.mts';
import type { MeasureQuery } from '../../core/dataEngine/measures/measureCompiler.mts';
import { measureEntryKey } from '../../core/dataEngine/measures/measureEntry.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Model = Obj & { measures?: unknown[] };
type Draft = Obj & { def?: unknown; appId?: string | null; userId: string; orgId?: string | null; dataModel?: unknown; dataModelVersion?: unknown };
type Result = Obj & { error?: string; _fixHint?: string };
type Persisted = Obj & { error?: string };

export type MeasureToolDeps = {
    persist(draft: Draft, next: Model, rebase: (server: Model) => Model | { error: string }): Promise<Persisted>;
    read(ctx: MeasureReadCtx, query: MeasureQuery): Promise<MeasureAnswer>;
    /** The engine gate (engineGate.mts): the refusal for an app whose data is not on Postgres. Without it the save path still refuses. */
    engine?(appId: string): Promise<PgEngineRefusal | null>;
};

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_LISTED = 8;
/** The rows app_query_measures answers: 50 unless asked, never more than app_query_data's 200. */
const DEFAULT_ROWS = 50;
const MAX_ROWS = 200;

const { canonicalizeDataModel } = nodeRequire('../dataModel/canonicalize') as { canonicalizeDataModel(m: unknown): { model: Model } };
const canonical = (m: Model): Model => canonicalizeDataModel(m).model;

function defaultDeps(): MeasureToolDeps {
    const shared = nodeRequire('./dataToolsShared') as {
        persistDataModel(draft: Draft, next: Model, opts: { rebase: (m: Model) => unknown }): Promise<Persisted>;
        dataModelPersistError(p: Persisted): Result | null;
    };
    return {
        persist: async (draft, next, rebase) => {
            const persisted = await shared.persistDataModel(draft, next, { rebase });
            return shared.dataModelPersistError(persisted) ?? persisted;
        },
        read: (ctx, query) => runMeasureRead(ctx, query),
        engine: (appId) => pgEngineRefusalOf(appId),
    };
}

const modelOf = (draft: Draft): Model => (isObject(draft.dataModel) ? structuredClone(draft.dataModel) as Model : { tables: [] });
const listOf = (m: Model): Obj[] => (Array.isArray(m.measures) ? m.measures.filter(isObject) : []);
const sameMeasure = (a: Obj, ref: { id?: unknown; key?: unknown }): boolean =>
    (typeof ref.id === 'string' && a.id === ref.id) || (typeof ref.key === 'string' && a.key === ref.key);

/** `m` with the measure put in place of the one with its id or key, or added at the end. */
function withMeasure(m: Model, measure: Obj): Model {
    const list = listOf(m);
    const at = list.findIndex((x) => sameMeasure(x, measure));
    const next = at >= 0 ? list.map((x, i) => (i === at ? { ...measure, id: x.id } : x)) : [...list, measure];
    return { ...m, measures: next };
}

/** Every place that reads measure `key`: a calculation, or a measures binding or step in the definition. */
export function findMeasureRefs(model: Model, def: unknown, key: string): string[] {
    const out: string[] = [];
    const all = measuresOf(model);
    const keys = new Set(all.map((m) => m.key).filter((k): k is string => typeof k === 'string'));
    for (const m of all) if (isCalc(m) && calcDeps(m, keys).includes(key)) out.push(`measure ${String(m.key)}`);
    const uses = (v: unknown): boolean => {
        if (Array.isArray(v)) return v.some(uses);
        if (!isObject(v)) return false;
        // An entry is a key or { measure: <key>, variant?, share? }.
        if (v.kind === 'measures' && Array.isArray(v.measures) && v.measures.some((e) => measureEntryKey(e) === key)) return true;
        return Object.values(v).some(uses);
    };
    const d = isObject(def) ? def : {};
    const walk = (nodes: unknown, where: string): void => {
        for (const n of Array.isArray(nodes) ? nodes.filter(isObject) : []) {
            const { children, ...own } = n;
            if (uses(own)) out.push(`component ${String(n.id ?? where)}`);
            walk(children, where);
        }
    };
    for (const screen of Array.isArray(d.screens) ? d.screens.filter(isObject) : []) {
        for (const sec of Array.isArray(screen.sections) ? screen.sections.filter(isObject) : []) walk(sec.children, String(screen.id));
    }
    for (const [id, action] of Object.entries(isObject(d.actions) ? d.actions : {})) if (uses(action)) out.push(`action ${id}`);
    return out;
}

const describe = (m: Obj): Obj => ({ id: m.id, key: m.key, ...(typeof m.name === 'string' ? { name: m.name } : {}), kind: typeof m.calc === 'string' ? 'calculation' : 'base' });

/** The engine gate's refusal as a tool result the builder words for the user. */
export function engineRefusalResult(refusal: PgEngineRefusal): Result {
    return { error: refusal.message, code: refusal.code, _fixHint: 'Nothing was saved. Tell the user this in their own words; do not retry until the data is moved.' };
}

/** The engine gate's refusal for the draft's app as a tool result, or null (no saved app yet, or no gate handed in). */
export async function engineRefusalFor(draftWrap: { appId?: string | null }, engine: ((appId: string) => Promise<PgEngineRefusal | null>) | undefined): Promise<Result | null> {
    const refusal = draftWrap.appId && engine ? await engine(draftWrap.appId) : null;
    return refusal ? engineRefusalResult(refusal) : null;
}

export async function applyUpsertMeasure(draftWrap: Draft, args: unknown, deps: MeasureToolDeps = defaultDeps()): Promise<Result> {
    const measure = isObject(args) && isObject(args.measure) ? { ...args.measure } : null;
    if (!measure) return { error: 'Pass measure: { key, name?, table, agg: { fn, field? | expr? }, where?, dateField?, grain?, format?, variants?, versionOf? } or { key, name?, calc, params?, variants? }.', _fixHint: 'app_inspect_catalog { family: "modelOptions" } shows the shape of a measure.' };
    const before = modelOf(draftWrap);
    const replaced = listOf(before).find((x) => sameMeasure(x, measure));
    // Saved as the save stores it: canonical, so a new measure has its id and key, the model its
    // version, and the fields it reads their indexes.
    const next = canonical(withMeasure(before, measure));
    const placed = listOf(next).find((x) => sameMeasure(x, measure)) ?? listOf(next).at(replaced ? listOf(before).indexOf(replaced) : -1) ?? measure;
    // The save checks this too; asking first names the problem before anything is written.
    const errors = measureErrors(next);
    if (errors.length) return { error: 'The measure does not fit the data model — fix each point, then call again.', errors: errors.slice(0, 20) };
    const masked = measureDefinitionRefusal(next, placed);
    if (masked) return masked;
    // Measures read on Postgres only: an app still on SQLite is told how to move, before anything is saved.
    const engine = await engineRefusalFor(draftWrap, deps.engine);
    if (engine) return engine;
    const persisted = await deps.persist(draftWrap, next, (server) => canonical(withMeasure(server, { ...measure, key: placed.key })));
    if (persisted.error) return persisted as Result;
    const saved = listOf(modelOf(draftWrap)).find((x) => x.key === placed.key) ?? placed;
    const widened = widenedMeasures(before, modelOf(draftWrap));
    return {
        measure: describe(saved),
        ...(replaced ? { replaced: true } : {}),
        modelVersion: draftWrap.dataModelVersion,
        ...(Object.keys(widened).length ? { widened, note: 'These roles can now see measures they could not see before.' } : {}),
    };
}

export async function applyRemoveMeasure(draftWrap: Draft, args: unknown, deps: MeasureToolDeps = defaultDeps()): Promise<Result> {
    const ref = isObject(args) && typeof args.measure === 'string' ? args.measure : '';
    const model = modelOf(draftWrap);
    const target = listOf(model).find((m) => m.id === ref || m.key === ref);
    if (!target) {
        const keys = listOf(model).map((m) => String(m.key));
        return { error: `Unknown measure ${JSON.stringify(ref)}.`, _fixHint: keys.length ? `Measures: ${keys.slice(0, 40).join(', ')}.` : 'This app has no measures.' };
    }
    const refs = findMeasureRefs(model, draftWrap.def, String(target.key));
    if (refs.length) {
        return {
            error: `Cannot remove measure "${String(target.key)}": ${refs.slice(0, MAX_LISTED).join(', ')}${refs.length > MAX_LISTED ? ` and ${refs.length - MAX_LISTED} more` : ''} still read it.`,
            _fixHint: 'Change or remove those first, then remove the measure.',
        };
    }
    const drop = (m: Model): Model => {
        const rest = listOf(m).filter((x) => x.id !== target.id);
        const { measures: _gone, ...other } = m;
        return rest.length ? { ...other, measures: rest } : other;
    };
    const persisted = await deps.persist(draftWrap, canonical(drop(model)), (m) => canonical(drop(m)));
    if (persisted.error) return persisted as Result;
    return { removed: describe(target as Measure as Obj), modelVersion: draftWrap.dataModelVersion };
}

export async function applyQueryMeasures(draftWrap: Draft, args: unknown, deps: MeasureToolDeps = defaultDeps()): Promise<Result> {
    if (!draftWrap.appId) return { error: 'The app is not saved yet: add a table and a measure first.' };
    if (!isObject(args)) return { error: 'Pass { measures: ["<measure key>" | { measure, variant?, share? }], by?, filters?, params?, sort?, limit?, range?, topN? }.' };
    // As many rows as app_query_data gives the model, at most.
    const asked = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : DEFAULT_ROWS;
    const query: MeasureQuery = {
        kind: 'measures', measures: args.measures, by: args.by, filters: args.filters, params: args.params, sort: args.sort, limit: Math.max(1, Math.min(MAX_ROWS, asked)),
        ...(args.range !== undefined ? { range: args.range } : {}), ...(args.topN !== undefined ? { topN: args.topN } : {}),
    };
    const refused = measureQueryRefusal(draftWrap.dataModel, query);
    if (refused) return refused;
    const ctx: MeasureReadCtx = {
        model: modelOf({ ...draftWrap, dataModel: readModelOf(draftWrap) }), role: 'owner', viewer: { id: readerOf(draftWrap) }, app: { id: draftWrap.appId, userId: draftWrap.userId }, ownerScope: draftWrap.userId, orgId: draftWrap.orgId ?? null,
    };
    try {
        const out = await deps.read(ctx, query);
        return { columns: out.columns, rows: out.rows, truncated: out.truncated, asOf: out.asOf, cached: out.cached, rowCount: out.rows.length };
    } catch (err) {
        const e = err as { status?: unknown; message?: unknown; code?: unknown };
        if (e.status === 422 || e.status === 409) {
            // A key guessed from a measure's name: name the keys there are, each with its name.
            const hint = e.code === 'unknown_measure' ? { _fixHint: knownMeasuresHint(ctx.model) } : {};
            return { error: String(e.message), ...(typeof e.code === 'string' ? { code: e.code } : {}), ...hint };
        }
        throw err;
    }
}
