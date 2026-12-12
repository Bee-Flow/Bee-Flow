/**
 * The variants earlier versions saved as datasets, read as the switches of their measure.
 *
 * A hand-made variant was a saved dataset whose descriptor is one measure entry per month of a
 * date field: { kind: 'measures', measures: [{ measure, variant }], by: [{ date, level: 'month' }] }.
 * The ones whose entry is exactly a switch (core/dataEngine/measures/timeVariants.mts: the same
 * variant, so the same number) are folded into the measure at READ time:
 *
 *   legacyVariantFold(model, datasets) → { [measureKey]: { variants, datasets: [{ id, name, time }] } }
 *
 * Why at read time and not by rewriting the app once: a chart, a tile, an action or a report may
 * point at such a dataset by its id, in the app's definition and in reports elsewhere. A rewrite
 * would have to find and change every one of them in other stores, in step with removing the
 * dataset; one missed reference blanks a screen. Read-time folding changes nothing that is stored:
 * every old reference keeps reading the very same dataset, and the measure shows the switch on.
 *
 * A measure that has `variants` of its own has been saved with switches since: its own list is
 * what holds, and the fold only says which datasets match a switch (`variants` is then its own).
 * A dataset with filters, a range, another split or a date other than the measure's is no switch:
 * it stays a saved view of its own. Pure.
 */

import { ownVariants, timeVariantOfEntry, TIME_VARIANTS, type TimeVariant } from '../core/dataEngine/measures/timeVariants.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type FoldedDataset = { id: string; name: string; time: TimeVariant };
export type MeasureFold = { variants: TimeVariant[]; datasets: FoldedDataset[] };

const FOLDABLE_KEYS = new Set(['kind', 'measures', 'by', 'sort', 'limit']);

/** The one entry and the one month split of a descriptor that holds nothing else, or null. */
function onlyEntryByMonth(descriptor: unknown): { entry: Obj; date: string } | null {
    if (!isObject(descriptor) || descriptor.kind !== 'measures') return null;
    if (Object.keys(descriptor).some((k) => !FOLDABLE_KEYS.has(k))) return null;
    const list = Array.isArray(descriptor.measures) ? descriptor.measures : [];
    const by = Array.isArray(descriptor.by) ? descriptor.by : [];
    if (list.length !== 1 || by.length !== 1 || !isObject(list[0]) || !isObject(by[0])) return null;
    const split = by[0];
    if (typeof split.date !== 'string' || (split.level ?? 'month') !== 'month') return null;
    return { entry: list[0], date: split.date };
}

/** The measure key and switch a dataset's descriptor stands for, or null when it is no switch. */
export function foldedSwitch(descriptor: unknown, dateOf: (key: string) => string | null | undefined): { measure: string; time: TimeVariant } | null {
    const one = onlyEntryByMonth(descriptor);
    const time = one ? timeVariantOfEntry(one.entry) : null;
    const key = one && typeof one.entry.measure === 'string' ? one.entry.measure : '';
    if (!one || !time || !key) return null;
    const date = dateOf(key);
    // The measure is unknown (undefined), or reads another date: the dataset is a view of its own.
    if (date === undefined || (date !== null && date !== one.date)) return null;
    return { measure: key, time };
}

/** Per measure, the switches it holds (its own, else those its old datasets make) and those datasets. */
export function legacyVariantFold(model: unknown, datasets: readonly unknown[]): Record<string, MeasureFold> {
    const measures = isObject(model) && Array.isArray(model.measures) ? model.measures.filter(isObject) : [];
    const byKey = new Map(measures.filter((m) => typeof m.key === 'string').map((m) => [m.key as string, m]));
    const dateOf = (key: string): string | null | undefined => {
        const m = byKey.get(key);
        if (!m) return undefined;
        return typeof m.dateField === 'string' ? m.dateField : null;
    };
    const out: Record<string, MeasureFold> = {};
    for (const d of datasets) {
        if (!isObject(d) || typeof d.id !== 'string') continue;
        const hit = foldedSwitch(d.descriptor, dateOf);
        // A version follows its parent: it has no switches of its own to fold into.
        if (!hit || byKey.get(hit.measure)?.versionOf !== undefined) continue;
        const fold = out[hit.measure] ?? (out[hit.measure] = { variants: [], datasets: [] });
        fold.datasets.push({ id: d.id, name: typeof d.name === 'string' ? d.name : '', time: hit.time });
    }
    for (const [key, fold] of Object.entries(out)) {
        const m = byKey.get(key);
        fold.variants = m && m.variants !== undefined
            ? ownVariants(m)
            : TIME_VARIANTS.filter((t) => fold.datasets.some((d) => d.time === t));
    }
    return out;
}
