/**
 * The measures of an app's data model as the editor shows them: the list per table, a measure's
 * rule and format as one line, the roles that cannot see it, the request the "Edit" button
 * drafts, and the binding the picker writes. Pure: the server's own reading is
 * server/core/dataEngine/measures/ (measureCompiler, measureAccess). Which roles cannot see a
 * measure is the server's answer (GET schema `hiddenMeasures`), never worked out here.
 */
import type { TranslateFn } from '@/hooks/useTranslation';

interface MeasureAgg {
    fn?: string;
    field?: string;
    expr?: string;
    orderBy?: string;
    per?: string[];
}

interface MeasureParam {
    name: string;
    type?: string;
    default?: unknown;
}

/** How a measure's number is written (server: measureValidate.mts formatErrors). */
interface MeasureFormat {
    style?: 'number' | 'currency' | 'percent';
    currency?: string;
    decimals?: number;
}

/** One measure of the data model: a base measure (table + agg) or a calculation (calc). */
export interface Measure {
    id?: string;
    key: string;
    name?: string;
    table?: string;
    agg?: MeasureAgg;
    where?: unknown;
    dateField?: string;
    grain?: string;
    format?: MeasureFormat;
    calc?: string;
    params?: MeasureParam[];
    /** Its time switches (timeVariantModel.ts); absent: none of its own yet. */
    variants?: string[];
    /** The key of the measure this one is a version of: it follows that measure's switches. */
    versionOf?: string;
}

interface ModelField { key?: string; type?: string }
interface ModelTable { id?: string; key?: string; name?: string; fields?: ModelField[] }

/** The part of the data model this file reads. */
export interface MeasureModel {
    tables?: ModelTable[];
    roles?: Array<{ key?: string; label?: string }>;
    measures?: unknown[];
    /** The app's calendar (calendarModel.ts reads it). */
    calendar?: unknown;
    /** Not stored in the model: the server's answer (GET schema), per role the measure keys it cannot see. */
    hiddenMeasures?: Record<string, string[]>;
    /** Not stored in the model: the server's fold of old variant datasets per measure key (GET schema `legacyVariants`). */
    legacyVariants?: Record<string, { variants: Array<'lastYear' | 'monthToDate' | 'yearToDate' | 'changeLastYearPct' | 'last12Months'>; datasets: Array<{ id: string; name: string; time: 'lastYear' | 'monthToDate' | 'yearToDate' | 'changeLastYearPct' | 'last12Months' }> }>;
}

/** The table a measure names, by its id or its key (the server accepts both). */
function tableOf(model: MeasureModel | null | undefined, ref: string | undefined): ModelTable | undefined {
    if (!model || !ref) return undefined;
    return (model.tables || []).find((table) => table.id === ref || table.key === ref);
}

export const DATE_LEVELS = ['day', 'week', 'month', 'quarter', 'year'] as const;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The measures of a model, each with a key; anything else in the list is left out. */
export function measuresOf(model: MeasureModel | null | undefined): Measure[] {
    const list = model && Array.isArray(model.measures) ? model.measures : [];
    return list.filter((m): m is Measure => isObject(m) && typeof m.key === 'string' && m.key !== '');
}

/** The measures per table, in the model's table order; calculations last, under no table. */
export function measuresByTable(model: MeasureModel | null | undefined): Array<{ table: string | null; label: string; measures: Measure[] }> {
    const measures = measuresOf(model);
    const tables = model && Array.isArray(model.tables) ? model.tables : [];
    const groups: Array<{ table: string | null; label: string; measures: Measure[] }> = [];
    for (const table of tables) {
        const own = measures.filter((m) => !m.calc && tableOf(model, m.table) === table);
        if (own.length) groups.push({ table: table.key ?? table.id ?? null, label: table.name || table.key || '', measures: own });
    }
    const rest = measures.filter((m) => m.calc || !tableOf(model, m.table));
    if (rest.length) groups.push({ table: null, label: '', measures: rest });
    return groups;
}

/** The rule of a measure as one line: `sum(amount)`, `last(balance) per account`, or its calculation. */
function ruleText(m: Measure): string {
    if (typeof m.calc === 'string') return m.calc;
    const agg = m.agg || {};
    const fn = agg.fn || 'count';
    const arg = agg.expr || agg.field || (fn === 'count' ? '*' : '');
    const per = Array.isArray(agg.per) && agg.per.length ? ` per ${agg.per.join(', ')}` : '';
    const order = agg.orderBy ? ` by ${agg.orderBy}` : '';
    return `${fn}(${arg})${order}${per}`;
}

/** A measure's format as one line: `Amount in EUR, 2 decimals`; empty without a format. */
export function formatText(format: unknown, t: TranslateFn): string {
    if (!format || typeof format !== 'object' || Array.isArray(format)) return '';
    const f = format as MeasureFormat;
    const style = f.style === 'currency'
        ? t('studio_measures.format_currency', 'Amount in {currency}', { currency: f.currency || '' }).trim()
        : f.style === 'percent' ? t('studio_measures.format_percent', 'Percentage')
            : f.style === 'number' ? t('studio_measures.format_number', 'Number') : '';
    const decimals = typeof f.decimals === 'number' ? t('studio_measures.format_decimals', '{count} decimals', { count: f.decimals }) : '';
    return [style, decimals].filter(Boolean).join(', ');
}

/** The roles that cannot see a measure: the server's `hiddenMeasures` (GET schema), never a guess here. */
export function hiddenFromRoles(m: Measure, model: MeasureModel | null | undefined): string[] {
    const byRole = model?.hiddenMeasures;
    if (!byRole || typeof byRole !== 'object') return [];
    return Object.keys(byRole).filter((role) => Array.isArray(byRole[role]) && byRole[role].includes(m.key)).sort();
}

/** The date fields of a measure's table: what the picker offers to split by. */
export function dateFieldsOf(m: Measure | undefined, model: MeasureModel | null | undefined): string[] {
    if (!m || !model) return [];
    const table = tableOf(model, m.table);
    const dates = (table?.fields || []).filter((f) => f.type === 'date' || f.type === 'datetime').map((f) => f.key);
    const out = dates.filter((k): k is string => typeof k === 'string');
    if (m.dateField && !out.includes(m.dateField)) out.unshift(m.dateField);
    return out;
}

/** The request the "Edit" button drafts in the builder chat; the person finishes and sends it. */
export function askAiText(m: Measure, t: TranslateFn): string {
    return t('studio_measures.ask_ai_prompt', 'Change the measure "{name}" ({key}): ', { name: m.name || m.key, key: m.key });
}

/**
 * One entry of a binding's `measures`: a key, or { measure, variant?, share?, ignore?, as? }
 * (server core/dataEngine/measures/measureVariants.mts).
 */
export type MeasureEntry = string | { measure: string; as?: string; variant?: Record<string, unknown>; share?: string; ignore?: string[]; time?: string };

/** A measures binding as the picker reads it. */
export interface MeasuresBindingDraft {
    kind: 'measures';
    measures: MeasureEntry[];
    by?: Array<{ date: string; level: string; as?: string } | { field: string } | { path: string }>;
    [key: string]: unknown;
}

/** The binding with these measures; the rest of the binding stays. */
export function withMeasures(binding: MeasuresBindingDraft, measures: MeasureEntry[]): MeasuresBindingDraft {
    return { ...binding, measures };
}

/** The measure key an entry reads, or null for an entry that names none. */
export function entryKey(entry: unknown): string | null {
    if (typeof entry === 'string') return entry || null;
    return isObject(entry) && typeof entry.measure === 'string' && entry.measure ? entry.measure : null;
}

/**
 * "Show as": the measure's value, the previous period's value, the change from the previous
 * period (as a number or in %), or its share of the total. A time choice needs the calendar and a
 * date split or a range.
 */
export const SHOW_AS = ['value', 'previous', 'change', 'changePct', 'share'] as const;
export type ShowAs = typeof SHOW_AS[number];
export const TIME_SHOW_AS: readonly ShowAs[] = ['previous', 'change', 'changePct'];

const VARIANT_SHOW: Record<string, ShowAs> = { value: 'previous', change: 'change', changePct: 'changePct' };

/** What an entry shows as one of SHOW_AS, or null for an entry the builder wrote that the picker has no word for (a year-to-date, a share ignoring filters). */
export function showAsOf(entry: unknown): ShowAs | null {
    if (typeof entry === 'string') return 'value';
    if (!isObject(entry)) return null;
    const extra = Object.keys(entry).filter((k) => k !== 'measure' && k !== 'variant' && k !== 'share');
    if (extra.length) return null;
    if (entry.share !== undefined) return entry.share === 'total' && entry.variant === undefined ? 'share' : null;
    if (entry.variant === undefined) return 'value';
    const v = entry.variant;
    if (!isObject(v) || v.compare !== 'previousPeriod' || Object.keys(v).some((k) => k !== 'compare' && k !== 'as')) return null;
    return VARIANT_SHOW[typeof v.as === 'string' ? v.as : 'value'] ?? null;
}

/** The entry of a measure shown as `show`. */
export function entryShownAs(key: string, show: ShowAs): MeasureEntry {
    if (show === 'value') return key;
    if (show === 'share') return { measure: key, share: 'total' };
    if (show === 'previous') return { measure: key, variant: { compare: 'previousPeriod' } };
    return { measure: key, variant: { compare: 'previousPeriod', as: show } };
}

/** The binding with its entry at `index` shown as `show`; the other entries stay. */
export function withShowAs(binding: MeasuresBindingDraft, index: number, show: ShowAs): MeasuresBindingDraft {
    const key = entryKey(binding.measures[index]);
    if (key === null) return binding;
    return withMeasures(binding, binding.measures.map((e, i) => (i === index ? entryShownAs(key, show) : e)));
}

/**
 * The levels of the calendar's fiscal year (server core/dataEngine/measures/calendarTable.mts): a
 * fiscal month, quarter and year, offered when the fiscal year does not start in January.
 */
export const FISCAL_LEVELS = ['fiscalPeriod', 'fiscalQuarter', 'fiscalYear'] as const;

const FISCAL_COLUMN: Readonly<Record<string, string>> = { fiscalPeriod: 'fiscal_period', fiscalQuarter: 'fiscal_quarter', fiscalYear: 'fiscal_year' };

/**
 * The binding split by a date field per level, or not split (null). A fiscal level names its
 * column itself ("closed_on_fiscal_quarter"): the server's own name for it has capitals, which no
 * column may have.
 */
export function withDateSplit(binding: MeasuresBindingDraft, split: { date: string; level: string } | null): MeasuresBindingDraft {
    const { by: _old, ...rest } = binding;
    if (!split) return { ...rest, kind: 'measures' };
    // A date over a relation names its column too: the server's name for it has dots.
    const fiscal = FISCAL_COLUMN[split.level];
    const named = fiscal || split.date.includes('.');
    const entry = named ? { ...split, as: `${split.date.split('.').join('_')}_${fiscal ?? split.level}` } : split;
    return { ...rest, kind: 'measures', by: [entry] };
}

/** The date split of a binding, when its one `by` entry is one. */
export function dateSplitOf(binding: MeasuresBindingDraft): { date: string; level: string } | null {
    const first = Array.isArray(binding.by) && binding.by.length === 1 ? binding.by[0] : null;
    return first && 'date' in first && typeof first.date === 'string' ? { date: first.date, level: String(first.level || 'month') } : null;
}
