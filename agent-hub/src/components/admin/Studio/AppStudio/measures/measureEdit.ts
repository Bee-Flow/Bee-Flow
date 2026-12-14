/**
 * A measure changed by hand on the Models tab: the form's draft (name; what it adds up or counts,
 * of which table and field; over which date field; the rows it counts), the measure the draft
 * saves as (its numbers before saving: measurePreview.ts), and the screens
 * that read a measure, a saved variant or the calendar (named before one is removed). Pure: the
 * save itself is the data model save (measureApi.ts), which checks the measure as the builder's
 * app_upsert_measure does (server appStudio/dataModel/measureValidate.mts).
 */
import type { Measure, MeasureModel } from './measuresModel';
import { entryKey, measuresOf } from './measuresModel';
import type { TimeVariant } from './timeVariantModel';
import { legacyOf, ownSwitches } from './timeVariantModel';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** What a measure does with its rows. `count` needs no field; the others read one. */
export const MEASURE_FNS = ['sum', 'count', 'countDistinct', 'avg', 'min', 'max'] as const;
/** The comparisons a filter row offers (the server's MEASURE_FILTER_OPS, without the lists). */
export const FILTER_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'isNull', 'isNotNull'] as const;
export type FilterOp = typeof FILTER_OPS[number];

export interface FilterDraft { field: string; op: FilterOp; value: string }

export interface MeasureDraft {
    format?: Measure['format'];
    name: string;
    /** The table's key (or id, when the measure named it so). */
    table: string;
    fn: string;
    field: string;
    /** The date field its numbers are split and compared over; '' for none. */
    dateField: string;
    filters: FilterDraft[];
    /** Its time switches (timeVariantModel.ts); a version's follow its parent and are not here. */
    variants: TimeVariant[];
    /** For a new version of a measure: that measure's key. */
    versionOf?: string;
}

interface Field { key?: string; name?: string; type?: string; computed?: { type?: string } }
interface Table { id?: string; key?: string; name?: string; fields?: Field[]; layer?: string; source?: unknown }

const tablesOf = (model: MeasureModel | null | undefined): Table[] => (Array.isArray(model?.tables) ? model.tables as Table[] : []);

/**
 * Whether a measure may count `table` (the server's measurePaths.tableRefusal): never loaded raw
 * data, which a model table shapes first, nor a table linked from elsewhere.
 */
const isMeasurable = (table: Table | undefined): boolean => !!table && table.layer !== 'raw' && (table.source === undefined || table.source === null);

/** The tables the form offers for a measure: the ones it may count. */
export function measurableTables(model: MeasureModel | null | undefined): Table[] {
    return tablesOf(model).filter(isMeasurable);
}

/** The table a reference names, by its id or its key. */
export function tableByRef(model: MeasureModel | null | undefined, ref: string): Table | undefined {
    return tablesOf(model).find((t) => t.id === ref || t.key === ref);
}

/** The type a field holds its values as: a computed field's result type, else its own. */
export const storedType = (f: { type?: string; computed?: { type?: string } } | undefined): string | undefined => (f?.type === 'computed' ? f.computed?.type : f?.type);

/** The types that hold yes or no (conditionInput.ts offers yes/no for them, typedValue stores true/false). */
export const YES_NO_TYPES: ReadonlySet<string> = new Set(['bool', 'boolean']);

const valueKind = (f: Field): 'number' | 'date' | 'other' => {
    if (f.type === 'number' || f.type === 'autonumber') return 'number';
    if (f.type === 'computed') return f.computed?.type === 'number' || f.computed?.type === 'integer' ? 'number' : 'other';
    if (f.type === 'date' || f.type === 'datetime') return 'date';
    return 'other';
};

const fieldsOf = (table: Table | undefined): Array<Field & { key: string }> =>
    (table?.fields || []).filter((f): f is Field & { key: string } => typeof f.key === 'string' && f.key !== '');

/** The fields `fn` can read on `table` (the server's INPUT_KINDS): numbers to add up, any field to count apart. */
export function fieldsForFn(table: Table | undefined, fn: string): Array<Field & { key: string }> {
    const all = fieldsOf(table);
    if (fn === 'count' || fn === 'countDistinct') return all;
    if (fn === 'min' || fn === 'max') return all.filter((f) => valueKind(f) !== 'other');
    return all.filter((f) => valueKind(f) === 'number');
}

/** The date fields of a table: what a measure is split and compared over. */
export function dateFieldsOfTable(table: Table | undefined): Array<Field & { key: string }> {
    return fieldsOf(table).filter((f) => valueKind(f) === 'date');
}

/** The fields a filter row offers: every field of the table. */
export const filterFieldsOf = (table: Table | undefined): Array<Field & { key: string }> => fieldsOf(table);

const isFieldClause = (c: unknown): c is { field: string; op: string; value?: unknown } =>
    isObject(c) && typeof c.field === 'string' && typeof c.op === 'string' && (FILTER_OPS as readonly string[]).includes(c.op)
    && (c.value === undefined || ['string', 'number', 'boolean'].includes(typeof c.value));

/** The draft of a new measure on the first table of the model a measure may count. */
function newDraft(model: MeasureModel | null | undefined): MeasureDraft {
    const first = measurableTables(model)[0];
    const table = first?.key || first?.id || '';
    return { name: '', table, fn: 'sum', field: fieldsForFn(first, 'sum')[0]?.key ?? '', dateField: dateFieldsOfTable(first)[0]?.key ?? '', filters: [], variants: [] };
}

/** The draft of a measure, or of a new one on the first table of the model a measure may count. */
export function draftOf(m: Measure | null, model: MeasureModel | null | undefined): MeasureDraft {
    if (!m) return newDraft(model);
    const where = Array.isArray(m.where) ? m.where : [];
    return {
        name: m.name || '',
        ...(m.format ? { format: m.format } : {}),
        table: m.table || '',
        fn: m.agg?.fn || 'count',
        field: m.agg?.field || '',
        dateField: m.dateField || '',
        filters: where.filter(isFieldClause).map((c) => ({ field: c.field, op: c.op as FilterOp, value: c.value === undefined ? '' : String(c.value) })),
        variants: m.versionOf ? [] : ownSwitches(m, model),
    };
}

/**
 * The draft of a new version of `parent`: the same rule, which the person narrows with one more
 * condition; it follows the parent's switches.
 */
export function versionDraftOf(parent: Measure, model: MeasureModel | null | undefined): MeasureDraft {
    const own = draftOf(parent, model);
    return { ...own, name: '', variants: [], versionOf: parent.key };
}

/** The `variants` a measure saves with: written once it has switches, or had a list, or old datasets folded into it. */
function variantsToSave(draft: MeasureDraft, before: Measure | null, model: MeasureModel | null | undefined): { variants?: TimeVariant[] } {
    if (draft.versionOf || before?.versionOf) return {};
    const had = Array.isArray(before?.variants) || (before ? !!legacyOf(model, before.key)?.datasets.length : false);
    return draft.variants.length || had ? { variants: [...draft.variants] } : {};
}

/** The clauses of a measure's own `where` the form leaves as they are: a list of values, a field through a relation. */
export function keptClauses(m: Measure | null): unknown[] {
    const where = m && Array.isArray(m.where) ? m.where : [];
    return where.filter((c) => !isFieldClause(c));
}

const FORM_AGG_KEYS = ['fn', 'field'];

/**
 * Whether the form can show and save measure `m` as it is: a base measure that adds up, counts,
 * averages or takes the lowest or highest value of a field of its own table, over a date field of
 * that table. A calculation, a row expression, the last or first value, a percentile or a field
 * through a relation cannot: such a measure is shown as it is and changes through the builder.
 */
export function formCanExpress(m: Measure | null, model: MeasureModel | null | undefined): boolean {
    if (!m) return true;
    if (typeof m.calc === 'string') return false;
    const agg: Obj = isObject(m.agg) ? m.agg : {};
    if (Object.keys(agg).some((k) => !FORM_AGG_KEYS.includes(k))) return false;
    if (!(MEASURE_FNS as readonly string[]).includes(String(agg.fn))) return false;
    const own = new Set(fieldsOf(tableByRef(model, m.table || '')).map((f) => f.key));
    if (agg.field !== undefined && !own.has(String(agg.field))) return false;
    return !m.dateField || own.has(m.dateField);
}

const needsValue = (op: string): boolean => op !== 'isNull' && op !== 'isNotNull';

/** A filter value as the field holds it: a number for a number field, true/false for a yes/no field. */
function typedValue(table: Table | undefined, f: FilterDraft): string | number | boolean {
    const field = fieldsOf(table).find((x) => x.key === f.field);
    if (field && valueKind(field) === 'number' && f.value.trim() !== '' && Number.isFinite(Number(f.value))) return Number(f.value);
    if (YES_NO_TYPES.has(storedType(field) ?? '') && (f.value === 'true' || f.value === 'false')) return f.value === 'true';
    return f.value;
}

/** The conditions of the form as a measure's `where` clauses, each value as its field holds it. */
export function whereOf(draft: MeasureDraft, model: MeasureModel | null | undefined): Obj[] {
    const table = tableByRef(model, draft.table);
    return draft.filters.filter((f) => f.field).map((f) => (needsValue(f.op) ? { field: f.field, op: f.op, value: typedValue(table, f) } : { field: f.field, op: f.op }));
}

/** What the draft lacks before it saves, as keys of the plain sentences the form shows. */
export function draftProblems(draft: MeasureDraft, model: MeasureModel | null | undefined): Array<'name' | 'table' | 'table_kind' | 'field' | 'filter' | 'date'> {
    const out: Array<'name' | 'table' | 'table_kind' | 'field' | 'filter' | 'date'> = [];
    if (!draft.name.trim()) out.push('name');
    const table = tableByRef(model, draft.table);
    if (!table) out.push('table');
    else if (!isMeasurable(table)) out.push('table_kind');
    else if (draft.fn !== 'count' && !draft.field) out.push('field');
    if (draft.filters.some((f) => !f.field || (needsValue(f.op) && f.value.trim() === ''))) out.push('filter');
    // A time switch counts over a date: the panel asks which one.
    if (draft.variants.length && !draft.dateField) out.push('date');
    return out;
}

/**
 * The measure the draft saves as. A changed measure keeps its id, key, format and what the form
 * does not show (filters through a relation), and its whole rule while the person changed neither
 * what it does nor its field; a new one gets its id and key from the save.
 */
function aggOf(draft: MeasureDraft, before: Measure | null): NonNullable<Measure['agg']> {
    const old = before?.agg;
    if (old && draft.table === before.table && draft.fn === old.fn && draft.field === (old.field ?? '')) return { ...old };
    return { fn: draft.fn, ...(draft.fn === 'count' && !draft.field ? {} : { field: draft.field }) };
}

export function measureFromDraft(draft: MeasureDraft, before: Measure | null, model: MeasureModel | null | undefined): Measure {
    const { agg: _a, format: _format, where: oldWhere, dateField: _d, name: _n, table: _t, variants: _v, ...rest } = before ?? ({ key: '' } as Measure);
    const agg = aggOf(draft, before);
    const other = Array.isArray(oldWhere) ? oldWhere.filter((c) => !isFieldClause(c)) : [];
    const where = [...whereOf(draft, model), ...other];
    const out: Measure = {
        ...rest, key: before?.key ?? '', name: draft.name.trim(), table: draft.table, agg, ...(where.length ? { where } : {}), ...(draft.dateField ? { dateField: draft.dateField } : {}),
        ...(draft.format ? { format: draft.format } : {}),
        ...variantsToSave(draft, before, model), ...(!before && draft.versionOf ? { versionOf: draft.versionOf } : {}),
    };
    if (!before) delete (out as Partial<Measure>).key;
    return out;
}

/** The model with `measure` in place of the one with its id, or added at the end. */
export function withMeasure(model: MeasureModel, measure: Measure): MeasureModel {
    const list = Array.isArray(model.measures) ? [...model.measures] : [];
    const at = measure.id ? list.findIndex((m) => isObject(m) && m.id === measure.id) : -1;
    if (at >= 0) list[at] = measure;
    else list.push(measure);
    return { ...model, measures: list };
}

/** The model without the measure with this id (a model without measures keeps no list). */
export function withoutMeasure(model: MeasureModel, id: string): MeasureModel {
    const list = (Array.isArray(model.measures) ? model.measures : []).filter((m) => !(isObject(m) && m.id === id));
    const { measures: _gone, ...rest } = model;
    return list.length ? { ...rest, measures: list } : rest;
}

/** How many months the preview shows, the latest last. */
export const PREVIEW_MONTHS = 12;

// ---- what reads a measure, a saved variant or the calendar --------------------------------------

interface Screen { id?: string; name?: string; sections?: unknown[] }

/** Whether `uses` matches `v` or anything inside it. */
const deepUses = (v: unknown, uses: (o: Obj) => boolean): boolean => {
    if (Array.isArray(v)) return v.some((x) => deepUses(x, uses));
    return isObject(v) && (uses(v) || Object.values(v).some((x) => deepUses(x, uses)));
};

/** The names of the screens of `definition` with a component whose own settings `uses` matches. */
function screensUsing(definition: unknown, uses: (v: Obj) => boolean): string[] {
    const def = isObject(definition) ? definition : {};
    const deep = (v: unknown): boolean => deepUses(v, uses);
    const inNodes = (nodes: unknown): boolean => (Array.isArray(nodes) ? nodes : []).some((n) => {
        if (!isObject(n)) return false;
        const { children, ...own } = n;
        return deep(own) || inNodes(children);
    });
    const screens = Array.isArray(def.screens) ? def.screens.filter(isObject) as Screen[] : [];
    return screens
        .filter((s) => (Array.isArray(s.sections) ? s.sections : []).some((sec) => isObject(sec) && inNodes(sec.children)))
        .map((s) => s.name || s.id || '');
}

const readsMeasures = (v: Obj): v is Obj & { measures: unknown[] } => v.kind === 'measures' && Array.isArray(v.measures);

/** The screens that read measure `key`. */
export const screensUsingMeasure = (definition: unknown, key: string): string[] =>
    screensUsing(definition, (v) => readsMeasures(v) && v.measures.some((e) => entryKey(e) === key));

/** The screens that read the saved dataset `datasetId`. */
export const screensUsingDataset = (definition: unknown, datasetId: string): string[] =>
    screensUsing(definition, (v) => v.kind === 'dataset' && v.datasetId === datasetId);

/** Whether a measures read rests on the calendar: a comparison, a running total, a range. */
function readsCalendar(v: Obj): boolean {
    if (!readsMeasures(v)) return false;
    return v.range !== undefined || v.measures.some((e) => isObject(e) && (isObject(e.variant) || e.time !== undefined));
}

/** The screens that read numbers the calendar makes: a variant, or a saved variant among `variantDatasets`. */
export function screensUsingCalendar(definition: unknown, variantDatasets: readonly string[]): string[] {
    return screensUsing(definition, (v) => readsCalendar(v) || (v.kind === 'dataset' && typeof v.datasetId === 'string' && variantDatasets.includes(v.datasetId)));
}

/** The names of the actions of `definition` whose settings or steps `uses` matches. */
function actionsUsing(definition: unknown, uses: (v: Obj) => boolean): string[] {
    const actions = isObject(definition) && isObject(definition.actions) ? definition.actions : {};
    return Object.entries(actions)
        .filter(([, a]) => deepUses(a, uses))
        .map(([id, a]) => (isObject(a) && typeof a.name === 'string' && a.name ? a.name : id));
}

/** Everything that reads measure `key`, named before it is removed. */
export interface MeasureReaders {
    /** The screens that show it, or one of its saved variants. */
    screens: string[];
    /** The actions that read it, or one of its saved variants. */
    actions: string[];
    /** The calculations that read it: the save refuses the removal while they do. */
    calcs: string[];
    /** Its saved variants, removed with it. */
    variants: Array<{ id: string; name: string }>;
}

/** What reads measure `key` (its saved variants `variants` included). */
export function measureReaders(definition: unknown, model: MeasureModel | null | undefined, key: string, variants: ReadonlyArray<{ id: string; name?: string }>): MeasureReaders {
    const ids = variants.map((v) => v.id);
    const uses = (v: Obj): boolean => (readsMeasures(v) && v.measures.some((e) => entryKey(e) === key))
        || (v.kind === 'dataset' && typeof v.datasetId === 'string' && ids.includes(v.datasetId));
    return {
        screens: screensUsing(definition, uses),
        actions: actionsUsing(definition, uses),
        calcs: calcsUsing(model, key),
        variants: variants.map((v) => ({ id: v.id, name: v.name || '' })),
    };
}

/** The calculations that read measure `key` (a removal the save refuses while they do). */
function calcsUsing(model: MeasureModel | null | undefined, key: string): string[] {
    const word = new RegExp(`(^|[^A-Za-z0-9_])${key.replace(/[^A-Za-z0-9_]/g, '')}([^A-Za-z0-9_]|$)`);
    return measuresOf(model).filter((m) => typeof m.calc === 'string' && m.key !== key && word.test(m.calc)).map((m) => m.name || m.key);
}
