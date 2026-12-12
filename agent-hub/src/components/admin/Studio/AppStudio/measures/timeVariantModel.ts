/**
 * The time variants of a measure as switches on the measure itself (server
 * core/dataEngine/measures/timeVariants.mts): last year, month to date, year to date, the change
 * against last year in % and the last 12 months. Each switch is a figure with a fixed name
 * ("Revenue, last year") that a chart picks; a query reads it as { measure, time }. A version of a
 * measure (`versionOf`) follows its parent's switches. The variants earlier versions saved as
 * datasets come folded in by the server (`legacyVariants` on GET schema). Pure.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { Measure, MeasureModel } from './measuresModel';
import { measuresOf } from './measuresModel';
import { appZone, calendarDraftOf, calendarFromDraft, calendarView, withCalendar } from './calendarModel';

export const TIME_VARIANTS = ['lastYear', 'monthToDate', 'yearToDate', 'changeLastYearPct', 'last12Months'] as const;
export type TimeVariant = typeof TIME_VARIANTS[number];
/** The switches the design shows on, the rest off by default. */
const MAIN_VARIANTS: readonly TimeVariant[] = ['lastYear', 'monthToDate', 'yearToDate'];

const SUFFIX: Record<TimeVariant, string> = {
    lastYear: 'last_year', monthToDate: 'mtd', yearToDate: 'ytd', changeLastYearPct: 'vs_last_year_pct', last12Months: 'last_12_months',
};

const isTimeVariant = (v: unknown): v is TimeVariant => typeof v === 'string' && (TIME_VARIANTS as readonly string[]).includes(v);

/** The switch's label in the measure's panel. */
export function variantLabel(v: TimeVariant, t: TranslateFn): string {
    switch (v) {
        case 'lastYear': return t('studio_measures.tv_last_year', 'Last year');
        case 'monthToDate': return t('studio_measures.tv_mtd', 'Month to date');
        case 'yearToDate': return t('studio_measures.tv_ytd', 'Year to date');
        case 'changeLastYearPct': return t('studio_measures.tv_change_pct', 'Change against last year, in %');
        default: return t('studio_measures.tv_last_12', 'Last 12 months, rolling');
    }
}

/** The line under a switch: what it counts. */
export function variantHint(v: TimeVariant, t: TranslateFn): string {
    if (v === 'lastYear') return t('studio_measures.tv_last_year_hint', 'The same period, one year earlier');
    if (v === 'monthToDate') return t('studio_measures.tv_mtd_hint', 'From the first of the month');
    if (v === 'yearToDate') return t('studio_measures.tv_ytd_hint', 'From the start of the year in the calendar');
    if (v === 'changeLastYearPct') return t('studio_measures.tv_change_pct_hint', 'The change against the same period a year earlier');
    return t('studio_measures.tv_last_12_hint', 'The month with the eleven before it');
}

/** The fixed name of a figure: "Revenue, last year". */
export function figureName(name: string, v: TimeVariant, t: TranslateFn): string {
    return t('studio_measures.tv_figure', '{name}, {variant}', { name, variant: variantLabel(v, t).toLowerCase() });
}

/** The answer's column of a figure (the server's figureKey). */
export const figureKey = (key: string, v: TimeVariant): string => `${key}_${SUFFIX[v]}`.slice(0, 63);

/** The query entry of a figure. */
export const figureEntry = (key: string, v: TimeVariant): { measure: string; time: TimeVariant } => ({ measure: key, time: v });

/** The switch an entry of a binding reads, or null. */
export function entryTime(entry: unknown): TimeVariant | null {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const time = (entry as Record<string, unknown>).time;
    return isTimeVariant(time) ? time : null;
}

const ordered = (list: readonly unknown[]): TimeVariant[] => TIME_VARIANTS.filter((v) => list.includes(v));

/** The fold of a measure's old variant datasets (server measureVariantFold.mts). */
export interface LegacyFold { variants: TimeVariant[]; datasets: Array<{ id: string; name: string; time: TimeVariant }> }

export function legacyOf(model: MeasureModel | null | undefined, key: string): LegacyFold | null {
    const fold = model?.legacyVariants?.[key];
    return fold && Array.isArray(fold.variants) ? fold : null;
}

/** The parent of a version, or undefined. */
export function parentOf(m: Measure | null | undefined, model: MeasureModel | null | undefined): Measure | undefined {
    return m?.versionOf ? measuresOf(model).find((x) => x.key === m.versionOf) : undefined;
}

/** The switches a measure holds itself: its own list, else what its old datasets fold into. */
export function ownSwitches(m: Measure | null | undefined, model: MeasureModel | null | undefined): TimeVariant[] {
    if (!m) return [];
    if (Array.isArray(m.variants)) return ordered(m.variants);
    return legacyOf(model, m.key)?.variants ?? [];
}

/** The switches that hold for a measure: a version follows its parent. */
export function switchesOf(m: Measure | null | undefined, model: MeasureModel | null | undefined): TimeVariant[] {
    const parent = parentOf(m, model);
    return parent ? ownSwitches(parent, model) : ownSwitches(m, model);
}

/** The figures of a measure, for a picker: key, entry and name. */
export function figuresOf(m: Measure, model: MeasureModel | null | undefined, t: TranslateFn): Array<{ time: TimeVariant; name: string }> {
    return switchesOf(m, model).map((time) => ({ time, name: figureName(m.name || m.key, time, t) }));
}

/** Why a measure cannot carry a switch: a calculation of a date, a last value, a version. Null: it can. */
function switchRefusal(m: Measure): 'version' | 'last' | null {
    if (m.versionOf) return 'version';
    const fn = m.agg?.fn;
    return fn === 'last' || fn === 'first' ? 'last' : null;
}

/** The model with a calendar: as it is, or a new one in the app's own zone (no day moves). */
export function withCalendarReady(model: MeasureModel, definition: unknown): MeasureModel {
    return calendarView(model) ? model : withCalendar(model, calendarFromDraft(calendarDraftOf(model, appZone(definition))));
}

export interface BulkOutcome {
    model: MeasureModel;
    /** The measures switched on. */
    changed: string[];
    /** The measures left alone: a version, a last value, no date. */
    skipped: string[];
}

/**
 * Switch `v` on for every measure in `keys` (the list's selection), in one change of the model.
 * A version follows its parent and is left out; so is a measure that has no date to count over.
 * The calendar is set up in the same change when the app has none. `folded` is the model as the
 * list read it, with the old variant datasets folded in (GET schema): a model read again for the
 * save carries no fold, and its switches must not be lost.
 */
export function switchOnForAll(model: MeasureModel, keys: readonly string[], v: TimeVariant, definition: unknown, folded: MeasureModel | null | undefined = model): BulkOutcome {
    const changed: string[] = [];
    const skipped: string[] = [];
    const list = Array.isArray(model.measures) ? model.measures : [];
    const measures = list.map((raw) => {
        const m = raw as Measure;
        if (!m || typeof m !== 'object' || !keys.includes(m.key)) return raw;
        if (switchRefusal(m) || (!m.calc && !m.dateField)) { skipped.push(m.key); return raw; }
        const now = ownSwitches(m, folded);
        changed.push(m.key);
        return { ...m, variants: ordered([...now, v]) };
    });
    const next = { ...model, measures };
    return { model: changed.length ? withCalendarReady(next, definition) : model, changed, skipped };
}

// ---- the days behind a figure of one month ------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, '0');
const monthStart = (y: number, m: number): string => `${y}-${pad(m)}-01`;
const monthEnd = (y: number, m: number): string => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
/** Year and month `delta` months from (y, m). */
function shift(y: number, m: number, delta: number): [number, number] {
    const at = y * 12 + (m - 1) + delta;
    return [Math.floor(at / 12), (at % 12) + 1];
}

/**
 * The days a figure of month `period` ("2026-11") counts, as a range { from, to } for the rows
 * behind it; null for the change in %, which is a ratio and has no rows of its own. The year to
 * date starts in the calendar's fiscal month.
 */
export function figureDays(period: string, v: TimeVariant | null, fiscalStartMonth: number): { from: string; to: string } | null {
    const match = /^(\d{4})-(\d{2})$/.exec(period);
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    if (v === 'changeLastYearPct') return null;
    if (v === 'lastYear') return { from: monthStart(y - 1, m), to: monthEnd(y - 1, m) };
    if (v === 'yearToDate') {
        const startYear = m >= fiscalStartMonth ? y : y - 1;
        return { from: monthStart(startYear, fiscalStartMonth), to: monthEnd(y, m) };
    }
    if (v === 'last12Months') {
        const [fy, fm] = shift(y, m, -11);
        return { from: monthStart(fy, fm), to: monthEnd(y, m) };
    }
    return { from: monthStart(y, m), to: monthEnd(y, m) };
}

/**
 * The measures of a group in list order: each version right under the measure it is a version of
 * (`depth` 1), the rest as they come. A version whose parent is in another group stays where it is.
 */
export function withVersionsUnder(measures: readonly Measure[]): Array<{ measure: Measure; depth: 0 | 1 }> {
    const keys = new Set(measures.map((x) => x.key));
    const out: Array<{ measure: Measure; depth: 0 | 1 }> = [];
    for (const x of measures) {
        if (x.versionOf && keys.has(x.versionOf)) continue;
        out.push({ measure: x, depth: 0 });
        for (const v of measures) if (v.versionOf === x.key) out.push({ measure: v, depth: 1 });
    }
    return out;
}

/** The read of a measure's current value: this year to date when it has a date and the app a calendar, else its total. */
export function currentValueRead(x: Measure, hasCalendar: boolean): Record<string, unknown> {
    return { id: x.key, kind: 'measures', measures: [x.key], ...(hasCalendar && x.dateField ? { range: 'thisYear' } : {}) };
}
