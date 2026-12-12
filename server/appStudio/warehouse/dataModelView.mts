/**
 * app_get_data_model { view: "overview" | "object", object? }: a model with raw tables, sources and
 * measures grows past what one answer should hold, so the builder reads an overview by layer (one
 * line per object) and then the one object it works on. The default view (the whole block) stays
 * in builderTools/dataTools.js.
 *
 * A source is shown as app_list_connectors shows a connector: never its address, its pinned
 * arguments or a credential name; its load block is the mapping the builder works on.
 */

import { isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObject) : []);
type Draft = { dataModel?: unknown; rowCounts?: unknown; datasetIds?: unknown; dataModelVersion?: unknown };

/**
 * What reads a raw table besides its source (the panel's "Used by", a removal's refusal and its
 * card), in the model's own words: a relation field names its table in `relation.table`, a measure
 * in `table` (by id or key). Saved datasets live outside the model; a caller that has them hands
 * them in (`{ id, descriptor: { tableId | tableKey } }`).
 */
export function readersOf(model: unknown, tableId: string, datasets: readonly unknown[] = []): string[] {
    const m = isObject(model) ? model : {};
    const tables = arr(m.tables);
    const self = tables.find((t) => t.id === tableId);
    const isIt = (ref: unknown): boolean => typeof ref === 'string' && (ref === tableId || (!!self && ref === self.key));
    const relations = tables.filter((t) => t.id !== tableId).flatMap((t) => arr(t.fields)
        .filter((f) => f.type === 'relation' && isObject(f.relation) && isIt(f.relation.table))
        .map((f) => `field ${String(t.key)}.${String(f.key)}`));
    const measures = arr(m.measures).filter((ms) => isIt(ms.table)).map((ms) => `measure ${String(ms.key ?? ms.id)}`);
    const sets = arr(datasets).filter((ds) => {
        const d = isObject(ds.descriptor) ? ds.descriptor : ds;
        return isIt(d.tableId) || isIt(d.tableKey);
    }).map((ds) => `dataset ${String(ds.name ?? ds.id)}`);
    return [...relations, ...measures, ...sets];
}

/** One part of the app that reads a table, as the panel's "Used by" names it in the person's language. */
export type UsedByItem = { kind: 'field' | 'measure' | 'screen'; name: string; table?: string };

/** The names of the screens whose parts name a table by id (a grid's records binding, a form, a chart). */
function screensReading(definition: unknown, tableId: string): string[] {
    const d = isObject(definition) ? definition : {};
    const reads = (v: unknown, depth: number): boolean => {
        if (depth > 40) return false;
        if (Array.isArray(v)) return v.some((x) => reads(x, depth + 1));
        if (!isObject(v)) return false;
        if (v.tableId === tableId) return true;
        return Object.values(v).some((x) => reads(x, depth + 1));
    };
    return arr(d.screens).filter((s) => reads(s.sections, 0)).map((s) => String(s.name ?? s.id ?? ''));
}

/** What reads a table, the screens of the app's draft included, for the panel's "Used by". */
export function usedByOf(model: unknown, tableId: string, definition: unknown = null): UsedByItem[] {
    const m = isObject(model) ? model : {};
    const tables = arr(m.tables);
    const self = tables.find((t) => t.id === tableId);
    const isIt = (ref: unknown): boolean => typeof ref === 'string' && (ref === tableId || (!!self && ref === self.key));
    const fields: UsedByItem[] = tables.filter((t) => t.id !== tableId).flatMap((t) => arr(t.fields)
        .filter((f) => f.type === 'relation' && isObject(f.relation) && isIt(f.relation.table))
        .map((f) => ({ kind: 'field' as const, name: String(f.name ?? f.key), table: String(t.name ?? t.key) })));
    const measures: UsedByItem[] = arr(m.measures).filter((ms) => isIt(ms.table)).map((ms) => ({ kind: 'measure' as const, name: String(ms.name ?? ms.key ?? ms.id) }));
    const screens: UsedByItem[] = screensReading(definition, tableId).map((name) => ({ kind: 'screen' as const, name }));
    return [...fields, ...measures, ...screens];
}

/** The source or raw table of the model that `ref` names (by name, key or id, case-blind), with the other half of the pair. */
function sourcePairNamed(model: unknown, ref: string): { source: Obj | null; table: Obj | null } {
    const m = isObject(model) ? model : {};
    const tables = arr(m.tables);
    const sources = loadSources(model);
    const wanted = ref.trim().toLowerCase();
    const same = (o: Obj): boolean => [o.name, o.key, o.id].some((v) => typeof v === 'string' && v.trim().toLowerCase() === wanted);
    const targetOf = (c: Obj): unknown => (isObject(c.load) ? c.load.target : undefined);
    const raw = tables.find((t) => isRawTable(t) && same(t)) ?? null;
    const source = sources.find(same) ?? (raw ? sources.find((c) => targetOf(c) === raw.id) ?? null : null);
    const table = raw ?? (source ? tables.find((t) => t.id === targetOf(source)) ?? null : null);
    return { source, table };
}

/**
 * The builder's answer for a name that is a source of this app, or the raw table one loads into,
 * when it was asked for as a Studio table to link (builderTools/linkTools.js): the person named the
 * source, and its rows live in a raw table that only its load writes and that no screen, form or
 * step may read (dataModel/warehouseValidate.mts). Null when the model has no such source or table.
 */
export function sourceNamed(model: unknown, ref: unknown): { error: string; _fixHint: string } | null {
    if (typeof ref !== 'string' || !ref.trim()) return null;
    const { source, table } = sourcePairNamed(model, ref);
    if (!source && !table) return null;
    const what = source ? `"${String(source.name ?? source.id)}" is a source of this app` : `"${String(table?.name ?? table?.key)}" is a raw table of this app`;
    return {
        error: `${what}: its rows load into the raw table "${table ? String(table.name ?? table.key) : '?'}", which only its load writes and only the owner reads in the Sources tab. No screen, form, chart or step of the app can show it, and it is not a Studio table to link.`,
        _fixHint: 'Build nothing on the raw table. Tell the user, in their own language and without ids, that the rows of a source cannot be shown on a screen of the app yet.',
    };
}

const rowsOf = (draft: Draft, id: unknown): number | null => {
    const n = isObject(draft.rowCounts) ? Number(draft.rowCounts[String(id)]) : NaN;
    return Number.isFinite(n) ? n : null;
};

const tableLine = (draft: Draft, t: Obj): Obj => ({ id: t.id, key: t.key, name: t.name, fields: arr(t.fields).length, rows: rowsOf(draft, t.id) });

const sourceLine = (s: Obj): Obj => {
    const load = isObject(s.load) ? s.load : {};
    return { id: s.id, name: s.name, kind: s.kind, target: load.target, strategy: load.strategy, ...(isObject(load.schedule) ? { everyMinutes: load.schedule.everyMinutes } : {}) };
};

function overview(draft: Draft): Obj {
    const model = isObject(draft.dataModel) ? draft.dataModel : {};
    const tables = arr(model.tables);
    const datasets = Array.isArray(draft.datasetIds) ? draft.datasetIds.filter(isObject).map((d) => d.id) : [];
    return {
        view: 'overview',
        appTables: tables.filter((t) => !isRawTable(t)).map((t) => tableLine(draft, t)),
        rawTables: tables.filter(isRawTable).map((t) => tableLine(draft, t)),
        sources: loadSources(model).map(sourceLine),
        measures: arr(model.measures).map((m) => ({ id: m.id, key: m.key, name: m.name, table: m.tableId ?? m.table })),
        datasets,
        modelVersion: draft.dataModelVersion ?? 0,
        note: 'One object in full: app_get_data_model { view: "object", object: <id or key> }.',
    };
}

/**
 * The recipe of a model table as the builder reads it: the number and kind of each step and how the
 * table refreshes. Never a step's own settings (a filter's value, a formula over a personal column):
 * the recipe tools read the saved steps themselves from the tableId.
 */
function recipeLine(table: Obj): Obj | null {
    const recipe = isObject(table.recipe) ? table.recipe : null;
    if (!recipe || !Array.isArray(recipe.steps)) return null;
    const id = String(table.id);
    return {
        steps: recipe.steps.map((s, i) => ({ step: i + 1, kind: isObject(s) ? Object.keys(s)[0] ?? '' : '' })),
        ...(typeof recipe.refresh === 'string' ? { refresh: recipe.refresh } : {}),
        note: `The recipe tools read these saved steps themselves; never rebuild them. Rows after a step: app_preview_recipe { tableId: "${id}", upTo: <step - 1> }. `
            + `A new column after a step: app_propose_column { tableId: "${id}", upTo: <step - 1>, name, expr }; the person adds it from its card in the query editor.`,
    };
}

function oneObject(draft: Draft, ref: unknown): Obj {
    const model = isObject(draft.dataModel) ? draft.dataModel : {};
    if (typeof ref !== 'string' || !ref) return { error: 'object is the id or key of a table, source or measure.', _fixHint: 'app_get_data_model { view: "overview" } lists them.' };
    const matches = (o: Obj) => o.id === ref || o.key === ref;
    const table = arr(model.tables).find(matches);
    if (table) {
        const recipe = isRawTable(table) ? null : recipeLine(table);
        return {
            view: 'object', type: isRawTable(table) ? 'raw table' : 'table', rows: rowsOf(draft, table.id),
            table: {
                id: table.id, key: table.key, name: table.name, ...(table.layer ? { layer: table.layer } : {}),
                fields: arr(table.fields).map((f) => ({ id: f.id, key: f.key, name: f.name, type: f.type, ...(f.relation ? { relation: f.relation } : {}), ...(f.computed ? { computed: f.computed } : {}) })),
                ...(table.subjectFields ? { subjectFields: table.subjectFields } : {}),
                ...(table.access ? { access: table.access } : {}),
            },
            loadedBy: loadSources(model).filter((s) => isObject(s.load) && s.load.target === table.id).map((s) => s.id),
            ...(recipe ? { recipe } : {}),
        };
    }
    const source = loadSources(model).find((s) => s.id === ref);
    if (source) return { view: 'object', type: 'source', source: { ...sourceLine(source), load: source.load } };
    const measure = arr(model.measures).find(matches);
    if (measure) return { view: 'object', type: 'measure', measure };
    return { error: `No table, source or measure ${JSON.stringify(ref)}.`, _fixHint: 'app_get_data_model { view: "overview" } lists them.' };
}

export function dataModelView(draft: Draft, args: Obj): Obj {
    return args.view === 'object' ? oneObject(draft, args.object) : overview(draft);
}
