/**
 * The save-time judgement of a measure's time variants and of a version of a measure
 * (core/dataEngine/measures/timeVariants.mts has the words). Every finding names the measure.
 *
 *   variants   a list of switches, each once; they compare periods, so the app needs its
 *              calendar and a base measure its date field; a measure that answers a date or the
 *              last or first value has no year to date or comparison.
 *   versionOf  the key of another measure that is no version itself; a version follows that
 *              measure's switches and holds none of its own.
 */

import { SEMI_ADDITIVE_FNS, isCalc, type Measure } from '../../core/dataEngine/measures/measureCalc.mts';
import { answersDate, type Model } from '../../core/dataEngine/measures/measurePaths.mts';
import { TIME_VARIANTS, isTimeVariant } from '../../core/dataEngine/measures/timeVariants.mts';

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function switchErrors(model: Model, m: Measure, list: unknown[], where: string): string[] {
    const out: string[] = [];
    const unknown = list.filter((v) => !isTimeVariant(v));
    if (unknown.length) out.push(`${where}.variants holds ${unknown.map((v) => JSON.stringify(v)).join(', ')}: each is one of ${TIME_VARIANTS.join(', ')}`);
    if (new Set(list).size !== list.length) out.push(`${where}.variants names a switch twice`);
    if (!list.length) return out;
    if (!isObject((model as Record<string, unknown>).calendar)) out.push(`${where}.variants compare periods: set the app's calendar first (time zone, week start, year start)`);
    if (!isCalc(m) && typeof m.dateField !== 'string') out.push(`${where}.variants compare periods over a date: give the measure a dateField`);
    const agg = isObject(m.agg) ? m.agg : {};
    if (SEMI_ADDITIVE_FNS.includes(String(agg.fn)) || answersDate(model, m as Parameters<typeof answersDate>[1])) out.push(`${where} is a last, first or date value; it has no year to date or comparison, so no variants`);
    return out;
}

function versionErrors(m: Measure, all: Measure[], where: string): string[] {
    const parentKey = (m as Record<string, unknown>).versionOf;
    if (typeof parentKey !== 'string' || !parentKey) return [`${where}.versionOf is the key of the measure this is a version of`];
    const parent = all.find((x) => x.key === parentKey);
    const out: string[] = [];
    if (!parent) out.push(`${where}.versionOf "${parentKey}" is no measure of this app`);
    else if (parent === m) out.push(`${where} cannot be a version of itself`);
    else if ((parent as Record<string, unknown>).versionOf !== undefined) out.push(`${where}.versionOf "${parentKey}" is a version itself; make it a version of "${String((parent as Record<string, unknown>).versionOf)}"`);
    if ((m as Record<string, unknown>).variants !== undefined) out.push(`${where} is a version of "${parentKey}" and follows its variants; switch them on there`);
    return out;
}

/** The errors of measure `m`'s variants and versionOf; empty when it has neither or both fit. */
export function measureVariantErrors(model: Model, m: Measure, all: Measure[], where: string): string[] {
    const raw = m as Record<string, unknown>;
    const out: string[] = [];
    if (raw.versionOf !== undefined) out.push(...versionErrors(m, all, where));
    if (raw.variants === undefined) return out;
    if (!Array.isArray(raw.variants) || raw.variants.length > TIME_VARIANTS.length) return [...out, `${where}.variants is a list of switches: ${TIME_VARIANTS.join(', ')}`];
    return [...out, ...switchErrors(model, m, raw.variants, where)];
}
