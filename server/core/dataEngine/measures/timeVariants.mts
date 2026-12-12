/**
 * The time variants of a measure: switches on the measure itself, each a figure with a fixed name
 * that a chart, a tile or a grid picks ("Revenue, last year").
 *
 *   measure.variants   ['lastYear', 'monthToDate', 'yearToDate', 'changeLastYearPct', 'last12Months']
 *   measure.versionOf  the key of the measure this one is a version of (the same, with an extra
 *                      condition): it follows that measure's variants and holds none of its own.
 *
 * A figure is read as the entry { measure: <key>, time: <word> } of a measures query. The entry is
 * the variant the switch stands for (measureVariants.mts reads the rest), so it runs through the
 * same compiler and the app's one calendar (its zone, week start and year start):
 *
 *   lastYear            { compare: 'previousYear', toDate: true }   the same period one year earlier; the period
 *                                                                   that holds today, up to the same day then
 *   monthToDate         { accumulate: 'mtd' }                       from the start of the month
 *   yearToDate          { accumulate: 'ytd' }                       from the start of the (fiscal) year
 *   changeLastYearPct   { compare: 'previousYear', as: 'changePct', toDate: true } the change against last year
 *   last12Months        { accumulate: { rolling: { n: 12, level: 'month' } } }
 *
 * These are the very entries the hand-made variants of earlier versions saved as datasets, so a
 * figure and such a dataset give the same number (measureVariantFold.mts reads those as switches).
 * Pure.
 */

import { fail } from './measureFilters.mts';

export const TIME_VARIANTS = Object.freeze(['lastYear', 'monthToDate', 'yearToDate', 'changeLastYearPct', 'last12Months'] as const);
export type TimeVariant = typeof TIME_VARIANTS[number];

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

type Spec = { variant: () => Obj; suffix: string; words: string };
const SPECS: Readonly<Record<TimeVariant, Spec>> = Object.freeze({
    lastYear: { variant: () => ({ compare: 'previousYear', toDate: true }), suffix: 'last_year', words: 'last year' },
    monthToDate: { variant: () => ({ accumulate: 'mtd' }), suffix: 'mtd', words: 'month to date' },
    yearToDate: { variant: () => ({ accumulate: 'ytd' }), suffix: 'ytd', words: 'year to date' },
    changeLastYearPct: { variant: () => ({ compare: 'previousYear', as: 'changePct', toDate: true }), suffix: 'vs_last_year_pct', words: 'change against last year in %' },
    last12Months: { variant: () => ({ accumulate: { rolling: { n: 12, level: 'month' } } }), suffix: 'last_12_months', words: 'last 12 months' },
});

export const isTimeVariant = (v: unknown): v is TimeVariant => typeof v === 'string' && (TIME_VARIANTS as readonly string[]).includes(v);

/** The variant entry a switch stands for (a fresh object). */
export function timeVariantSpec(time: TimeVariant): Obj {
    return SPECS[time].variant();
}

/** The answer's column of a figure: the measure key and the switch's suffix. */
export function figureKey(key: string, time: TimeVariant): string {
    return `${key}_${SPECS[time].suffix}`.slice(0, 63);
}

/** The fixed English name of a figure: "Revenue, last year". */
export function figureName(name: string, time: TimeVariant): string {
    return `${name}, ${SPECS[time].words}`;
}

/**
 * An entry of `measures` with `time` written out as the variant it stands for, and the switch; any
 * other entry as it came. `time` goes alone: not with a variant or a share of its own.
 */
export function expandTimeEntry(entry: unknown): { entry: unknown; time: TimeVariant | null } {
    if (!isObject(entry) || entry.time === undefined) return { entry, time: null };
    const key = typeof entry.measure === 'string' ? entry.measure : '';
    if (!isTimeVariant(entry.time)) return fail(`"${key}": time is one of ${TIME_VARIANTS.join(', ')}`);
    if (entry.variant !== undefined || entry.share !== undefined || entry.ignore !== undefined) fail(`"${key}": time goes alone; it is not given with a variant or a share`);
    const { time: _t, ...rest } = entry;
    return { entry: { ...rest, variant: timeVariantSpec(entry.time), as: entry.as ?? figureKey(key, entry.time) }, time: entry.time };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The switch a variant entry is, or null when it is no switch (a quarter to date, a share). */
export function timeVariantOfEntry(entry: unknown): TimeVariant | null {
    if (!isObject(entry) || entry.share !== undefined || !isObject(entry.variant)) return null;
    const { as, ...rest } = entry.variant;
    const variant = as === undefined || as === 'value' ? rest : { ...rest, as };
    // A hand-made variant of earlier versions has no toDate: for a period that is over it is the same figure.
    const lenient = variant.toDate === undefined ? { ...variant, toDate: true } : variant;
    return TIME_VARIANTS.find((t) => same(sortKeys(timeVariantSpec(t)), sortKeys(variant)) || (variant.compare !== undefined && same(sortKeys(timeVariantSpec(t)), sortKeys(lenient)))) ?? null;
}

function sortKeys(v: Obj): Obj {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]));
}

type MeasureLike = Obj & { key?: unknown; name?: unknown; variants?: unknown; versionOf?: unknown };

const measureList = (model: unknown): MeasureLike[] => (isObject(model) && Array.isArray(model.measures) ? model.measures.filter(isObject) as MeasureLike[] : []);

/** The switches a measure holds itself, in the order of TIME_VARIANTS; [] for none or a list it cannot read. */
export function ownVariants(m: MeasureLike | undefined): TimeVariant[] {
    const list = m && Array.isArray(m.variants) ? m.variants : [];
    return TIME_VARIANTS.filter((t) => list.includes(t));
}

/** The switches that hold for measure `key`: a version follows the measure it is a version of. */
export function variantsOfMeasure(model: unknown, key: string): TimeVariant[] {
    const all = measureList(model);
    const m = all.find((x) => x.key === key);
    if (!m) return [];
    if (typeof m.versionOf === 'string' && m.versionOf) return ownVariants(all.find((x) => x.key === m.versionOf));
    return ownVariants(m);
}

export type Figure = { key: string; measure: string; time: TimeVariant; name: string };

/** Every figure the switches of the model's measures make, each measure's in switch order. */
export function figuresOf(model: unknown): Figure[] {
    const out: Figure[] = [];
    for (const m of measureList(model)) {
        if (typeof m.key !== 'string' || !m.key) continue;
        const name = typeof m.name === 'string' && m.name ? m.name : m.key;
        for (const time of variantsOfMeasure(model, m.key)) out.push({ key: figureKey(m.key, time), measure: m.key, time, name: figureName(name, time) });
    }
    return out;
}
