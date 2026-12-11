/**
 * The columns a `measures` binding answers with, named as a person reads them: the period of a
 * date split ("Closed per month"), a split by a field, and each measure entry ("Won revenue",
 * "Won revenue · Change in % from the previous period"). The keys are the server's own
 * (core/dataEngine/measures/measureCompiler.mts byColumn and measureVariants.mts defaultAlias):
 * measureColumns.test.ts pins them, so the inspector picks a chart's axis and series from what the
 * read really returns, never from a typed guess.
 *
 * `followColumns` keeps a chart filled when its measures change: a series on a measure whose entry
 * is now shown another way follows the entry's new column, a series on a measure taken out goes,
 * a new measure gets a series, and the axis stays on the period.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { MeasureEntry, MeasureModel, ShowAs } from './measuresModel';
import { TIME_SHOW_AS, entryKey, entryShownAs, measuresOf, showAsOf } from './measuresModel';
import { tableByRef } from './measureEdit';
import { variantText } from './variantModel';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export interface MeasureColumn {
    key: string;
    kind: 'by' | 'measure';
    /** The plain name a person reads. */
    label: string;
    /** A date split: its level (month, quarter…). */
    level?: string;
    /** A measure column: the key of its measure and which of that measure's entries it is (0 for the first). */
    measure?: string;
    ordinal?: number;
}

const ACC_WORDS = new Set(['ytd', 'qtd', 'mtd', 'running']);

function accumulateWord(acc: unknown): string {
    if (typeof acc === 'string' && ACC_WORDS.has(acc)) return acc;
    if (isObject(acc) && isObject(acc.rolling)) return `rolling${String(acc.rolling.n)}${String(acc.rolling.level)}`;
    return '';
}

const COMPARE_WORD: Readonly<Record<string, string>> = { previousYear: 'py', previousPeriod: 'pp' };
const AS_WORD: Readonly<Record<string, string>> = { change: 'change', changePct: 'change_pct' };

/** The words a variant adds to its measure's key: how it adds up, what it compares with and how it shows the change. */
function variantWords(variant: Obj): string[] {
    const compare = typeof variant.compare === 'string' ? COMPARE_WORD[variant.compare] ?? '' : '';
    const as = compare && typeof variant.as === 'string' ? AS_WORD[variant.as] ?? '' : '';
    return [accumulateWord(variant.accumulate), compare, as].filter(Boolean);
}

/** The column an entry of `measures` answers in (the server's defaultAlias), or null for an entry that names no measure. */
export function entryColumn(entry: unknown): string | null {
    const key = entryKey(entry);
    if (key === null || typeof entry === 'string') return key;
    const e = entry as Obj;
    if (typeof e.as === 'string' && e.as) return e.as;
    const share = typeof e.share === 'string' ? [e.share === 'total' ? 'share' : `share_${e.share}`] : [];
    return [key, ...variantWords(isObject(e.variant) ? e.variant : {}), ...share].join('_').toLowerCase().slice(0, 63);
}

/** A level in the reader's words. */
export function levelWord(level: string, t: TranslateFn): string {
    switch (level) {
        case 'day': return t('studio_measures.level_day', 'day');
        case 'week': return t('studio_measures.level_week', 'week');
        case 'quarter': return t('studio_measures.level_quarter', 'quarter');
        case 'year': return t('studio_measures.level_year', 'year');
        case 'fiscalPeriod': return t('studio_measures.level_fiscal_period', 'fiscal month');
        case 'fiscalQuarter': return t('studio_measures.level_fiscal_quarter', 'fiscal quarter');
        case 'fiscalYear': return t('studio_measures.level_fiscal_year', 'fiscal year');
        default: return t('studio_measures.level_month', 'month');
    }
}

/** The name of a field of a measure's table, through relations ("Customer › Region"); the key when the model does not know it. */
export function fieldPathName(model: MeasureModel | null | undefined, tableRef: string | undefined, path: string): string {
    const names: string[] = [];
    let table = tableByRef(model, tableRef || '');
    for (const part of path.split('.')) {
        const field = (Array.isArray(table?.fields) ? table.fields : []).find((f) => f.key === part) as { name?: string; relation?: { table?: string } } | undefined;
        names.push(field?.name || part);
        table = field?.relation?.table ? tableByRef(model, field.relation.table) : undefined;
    }
    return names.join(' › ');
}

/** The columns of a measures binding, the splits first, as the server answers them. */
export function measureColumns(binding: unknown, model: MeasureModel | null | undefined, t: TranslateFn): MeasureColumn[] {
    if (!isObject(binding) || binding.kind !== 'measures') return [];
    const entries = Array.isArray(binding.measures) ? binding.measures : [];
    const measures = measuresOf(model);
    const firstKey = entries.map(entryKey).find((k): k is string => !!k);
    const table = measures.find((m) => m.key === firstKey)?.table;
    const by: MeasureColumn[] = (Array.isArray(binding.by) ? binding.by : []).filter(isObject).flatMap((b): MeasureColumn[] => {
        if (typeof b.date === 'string') {
            const level = typeof b.level === 'string' ? b.level : 'month';
            const key = typeof b.as === 'string' ? b.as : `${b.date}_${level}`;
            return [{ key, kind: 'by', level, label: t('studio_measures.column_by_date', '{field} per {level}', { field: fieldPathName(model, table, b.date), level: levelWord(level, t) }) }];
        }
        const path = typeof b.path === 'string' ? b.path : typeof b.field === 'string' ? b.field : null;
        if (!path) return [];
        return [{ key: typeof b.as === 'string' ? b.as : path.split('.').join('_'), kind: 'by', label: fieldPathName(model, table, path) }];
    });
    const seen = new Map<string, number>();
    const cols: MeasureColumn[] = [];
    for (const entry of entries) {
        const key = entryKey(entry);
        const column = entryColumn(entry);
        if (!key || !column) continue;
        const ordinal = seen.get(key) ?? 0;
        seen.set(key, ordinal + 1);
        const name = measures.find((m) => m.key === key)?.name || key;
        const how = typeof entry === 'string' ? '' : variantText(entry, t);
        cols.push({ key: column, kind: 'measure', measure: key, ordinal, label: how ? `${name} · ${how}` : name });
    }
    return [...by, ...cols];
}

/** The order in which a measure added again is shown: its value, then its change in %, the change, the previous period, its share. */
const ADD_ORDER: readonly ShowAs[] = ['value', 'changePct', 'change', 'previous', 'share'];

/**
 * The entry a measure gets when it is added to `entries`: its value, or, when the binding shows it
 * already, the first other way of showing it that the binding does not have yet (so a table holds
 * the value and its change in % side by side). A comparison only where it can be made (`timed`).
 * Null when every way is there.
 */
export function entryToAdd(entries: readonly unknown[], key: string, timed: boolean): MeasureEntry | null {
    const used = new Set(entries.map(entryColumn));
    for (const show of ADD_ORDER) {
        if (TIME_SHOW_AS.includes(show) && !timed) continue;
        const entry = entryShownAs(key, show);
        if (!used.has(entryColumn(entry))) return entry;
    }
    return null;
}

/** The ways the other entries of the same measure are shown: one entry cannot be shown as one of those (the answer would name a column twice). */
export function showsTakenByOthers(entries: readonly unknown[], index: number): ShowAs[] {
    const key = entryKey(entries[index]);
    return entries.flatMap((e, i) => {
        if (i === index || entryKey(e) !== key) return [];
        const show = showAsOf(e);
        return show ? [show] : [];
    });
}

/** One series of a chart (props.series[]). */
export interface SeriesItem { key?: string; label?: string }

const sameEntry = (a: MeasureColumn, b: MeasureColumn): boolean => a.measure === b.measure && a.ordinal === b.ordinal;

/** The split the axis was on, in the new columns: the same one, the one at its place, or the first. */
function followAxis(xKey: string | undefined, prevBy: MeasureColumn[], nextBy: MeasureColumn[]): string | undefined {
    if (nextBy.some((c) => c.key === xKey)) return xKey;
    const at = prevBy.findIndex((c) => c.key === xKey);
    return (at >= 0 ? nextBy[at] : undefined)?.key ?? nextBy[0]?.key ?? xKey;
}

/** The column a series shows now: its own, or the new column of the entry it showed. */
function seriesColumn(s: SeriesItem, prevMeasures: MeasureColumn[], nextMeasures: MeasureColumn[]): { now: MeasureColumn; was: MeasureColumn | null } | null {
    const own = nextMeasures.find((c) => c.key === s.key);
    if (own) return { now: own, was: null };
    const was = prevMeasures.find((c) => c.key === s.key);
    const now = was ? nextMeasures.find((c) => sameEntry(c, was)) : undefined;
    return was && now ? { now, was } : null;
}

/** The series after the measures changed; a series whose label was the old column's name gets the new one. */
function followSeries(series: readonly SeriesItem[], prevMeasures: MeasureColumn[], nextMeasures: MeasureColumn[]): SeriesItem[] {
    const out: SeriesItem[] = [];
    for (const s of series) {
        const hit = seriesColumn(s, prevMeasures, nextMeasures);
        if (!hit || out.some((o) => o.key === hit.now.key)) continue;
        const renamed = hit.was !== null && (!s.label || s.label === hit.was.label);
        out.push({ ...s, key: hit.now.key, label: renamed ? hit.now.label : (s.label || hit.now.label) });
    }
    // A measure that was not in the binding before gets a series; so does every one when none is left.
    const fresh = nextMeasures.filter((c) => !out.some((o) => o.key === c.key) && (!out.length || !prevMeasures.some((p) => sameEntry(p, c))));
    return [...out, ...fresh.map((c) => ({ key: c.key, label: c.label }))];
}

/**
 * The axis and series of a chart after its source changed from `prev` to `next` (both columns of
 * measureColumns): what a series showed it shows again in the new column, the axis stays on a
 * split, a measure taken out loses its series and a new one gets its own. Null when `next` has no
 * measure columns (not a measures binding, or nothing picked yet): the chart's own fields stay.
 */
export function followColumns(props: { xKey?: string; series?: readonly SeriesItem[] }, prev: MeasureColumn[], next: MeasureColumn[]): { xKey?: string; series: SeriesItem[] } | null {
    const nextMeasures = next.filter((c) => c.kind === 'measure');
    if (!nextMeasures.length) return null;
    const xKey = followAxis(props.xKey, prev.filter((c) => c.kind === 'by'), next.filter((c) => c.kind === 'by'));
    const series = followSeries(Array.isArray(props.series) ? props.series : [], prev.filter((c) => c.kind === 'measure'), nextMeasures);
    return { ...(xKey !== undefined ? { xKey } : {}), series };
}
