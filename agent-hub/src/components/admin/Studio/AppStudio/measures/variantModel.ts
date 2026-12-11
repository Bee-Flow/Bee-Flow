/**
 * The variants of a measure on the Models tab: the same measure added up from the start of the
 * year, quarter or month, over the last months, compared with the previous period or the same
 * period a year back, or as its share of the total (server core/dataEngine/measures/
 * measureVariants.mts). A variant made by hand is kept as a saved dataset that is a measure query
 * (POST /datasets with descriptor { kind: 'measures', measures: [entry], by }), the same thing the
 * builder's app_upsert_measure_dataset saves, so a chart, a number tile or a grid picks it as a
 * dataset by its name. Pure.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { MeasureEntry } from './measuresModel';
import { entryKey } from './measuresModel';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** How the measure adds up its periods: each period on its own, or a running total. */
export const ACCUMULATE = ['none', 'ytd', 'qtd', 'mtd', 'rolling3', 'rolling12'] as const;
export type AccumulateChoice = typeof ACCUMULATE[number];
/** What it is compared with, or a share of the total instead. */
export const COMPARE = ['none', 'previousPeriod', 'previousYear', 'share'] as const;
export type CompareChoice = typeof COMPARE[number];
/** What a comparison shows: the earlier value, the change, the change in %. */
export const SHOW = ['value', 'change', 'changePct'] as const;
export type ShowChoice = typeof SHOW[number];

export interface VariantDraft {
    name: string;
    accumulate: AccumulateChoice;
    compare: CompareChoice;
    show: ShowChoice;
    /** The date field the variant is split by month over. */
    dateField: string;
}

export const emptyVariant = (dateField: string): VariantDraft => ({ name: '', accumulate: 'none', compare: 'previousYear', show: 'changePct', dateField });

const ACCUMULATE_ENTRY: Record<Exclude<AccumulateChoice, 'none'>, unknown> = {
    ytd: 'ytd', qtd: 'qtd', mtd: 'mtd',
    rolling3: { rolling: { n: 3, level: 'month' } },
    rolling12: { rolling: { n: 12, level: 'month' } },
};

/** The query entry of a variant of measure `key`; null when the draft asks for nothing but the measure. */
export function variantEntry(key: string, d: VariantDraft): MeasureEntry | null {
    if (d.compare === 'share') return { measure: key, share: 'total' };
    const variant: Obj = {};
    if (d.accumulate !== 'none') variant.accumulate = ACCUMULATE_ENTRY[d.accumulate];
    if (d.compare !== 'none') {
        variant.compare = d.compare;
        if (d.show !== 'value') variant.as = d.show;
    }
    return Object.keys(variant).length ? { measure: key, variant } : null;
}

/** The saved dataset's descriptor: the variant per month of its date field. */
export function variantDescriptor(entry: MeasureEntry, dateField: string): Obj {
    return { kind: 'measures', measures: [entry], ...(dateField ? { by: [{ date: dateField, level: 'month' }] } : {}) };
}

/** A saved dataset as the Models tab reads it. */
export interface SavedDataset { id: string; name?: string; descriptor?: unknown }

/** The saved variants of measure `key`: the measure datasets whose one entry is a variant of it. */
export function variantsOf(datasets: readonly SavedDataset[], key: string): Array<SavedDataset & { entry: Obj }> {
    const out: Array<SavedDataset & { entry: Obj }> = [];
    for (const d of datasets) {
        const desc = isObject(d.descriptor) ? d.descriptor : null;
        if (!desc || desc.kind !== 'measures' || !Array.isArray(desc.measures) || desc.measures.length !== 1) continue;
        const entry = desc.measures[0];
        if (isObject(entry) && entryKey(entry) === key && (entry.variant !== undefined || entry.share !== undefined)) out.push({ ...d, entry });
    }
    return out;
}

const accumulateChoice = (acc: unknown): AccumulateChoice | null => {
    if (acc === undefined) return 'none';
    if (acc === 'ytd' || acc === 'qtd' || acc === 'mtd') return acc;
    const n = isObject(acc) && isObject(acc.rolling) && (acc.rolling.level ?? 'month') === 'month' ? acc.rolling.n : null;
    return n === 3 ? 'rolling3' : n === 12 ? 'rolling12' : null;
};

/** The form of a saved variant, or null when it holds something the form cannot show (the builder made it). */
/** The one date field a variant is split by month over, or '' when it is split otherwise. */
function monthDateOf(descriptor: unknown): string {
    const by = isObject(descriptor) && Array.isArray(descriptor.by) ? descriptor.by : [];
    const first = by.length === 1 && isObject(by[0]) ? by[0] : null;
    return first && typeof first.date === 'string' && (first.level ?? 'month') === 'month' ? first.date : '';
}

/** What a variant entry compares with and shows, or null when the form has no word for it. */
function comparisonOf(variant: Obj): { compare: CompareChoice; show: ShowChoice } | null {
    const compare = variant.compare === undefined ? 'none' : variant.compare;
    if (compare !== 'none' && compare !== 'previousPeriod' && compare !== 'previousYear') return null;
    return { compare, show: variant.as === 'change' || variant.as === 'changePct' ? variant.as : 'value' };
}

/** The form of a saved variant, or null when it holds something the form cannot show (the builder made it). */
export function variantDraftOf(v: SavedDataset & { entry: Obj }): VariantDraft | null {
    const dateField = monthDateOf(v.descriptor);
    if (!dateField) return null;
    const base = { name: v.name || '', dateField };
    if (v.entry.share !== undefined) return v.entry.share === 'total' ? { ...base, accumulate: 'none', compare: 'share', show: 'changePct' } : null;
    const variant = isObject(v.entry.variant) ? v.entry.variant : {};
    const accumulate = accumulateChoice(variant.accumulate);
    const comparison = comparisonOf(variant);
    return accumulate && comparison ? { ...base, accumulate, ...comparison } : null;
}

/** Every saved dataset that is a variant of some measure (they rest on the calendar). */
export function variantDatasetIds(datasets: readonly SavedDataset[]): string[] {
    return datasets.filter((d) => {
        const desc = isObject(d.descriptor) ? d.descriptor : null;
        return !!desc && desc.kind === 'measures' && Array.isArray(desc.measures) && desc.measures.some((e) => isObject(e) && (isObject(e.variant) || e.share !== undefined));
    }).map((d) => d.id);
}

function accumulateText(acc: unknown, t: TranslateFn): string {
    if (acc === 'ytd') return t('studio_measures.acc_ytd', 'From the start of the year');
    if (acc === 'qtd') return t('studio_measures.acc_qtd', 'From the start of the quarter');
    if (acc === 'mtd') return t('studio_measures.acc_mtd', 'From the start of the month');
    if (acc === 'running') return t('studio_measures.acc_running', 'Everything up to then');
    if (isObject(acc) && isObject(acc.rolling)) return t('studio_measures.acc_rolling', 'The last {n} months', { n: String(acc.rolling.n) });
    return '';
}

function compareText(variant: Obj, t: TranslateFn): string {
    if (variant.compare !== 'previousPeriod' && variant.compare !== 'previousYear') return '';
    const year = variant.compare === 'previousYear';
    if (variant.as === 'change') return year ? t('studio_measures.cmp_change_year', 'change from a year earlier') : t('studio_measures.cmp_change_period', 'change from the previous period');
    if (variant.as === 'changePct') return year ? t('studio_measures.cmp_pct_year', 'change in % from a year earlier') : t('studio_measures.cmp_pct_period', 'change in % from the previous period');
    return year ? t('studio_measures.cmp_value_year', 'the value a year earlier') : t('studio_measures.cmp_value_period', 'the value of the previous period');
}

/** A variant entry as one plain line: "From the start of the year, change in % from a year earlier". */
export function variantText(entry: unknown, t: TranslateFn): string {
    if (!isObject(entry)) return '';
    if (entry.share !== undefined) return t('studio_measures.cmp_share', 'Share of the total');
    const variant = isObject(entry.variant) ? entry.variant : {};
    const parts = [accumulateText(variant.accumulate, t), compareText(variant, t)].filter(Boolean);
    return parts.join(', ').replace(/^./, (c) => c.toUpperCase());
}
