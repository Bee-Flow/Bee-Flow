/**
 * How well the split wizard's rules find each field, in numbers: what the proposal measured on up
 * to 2,000 different values of the column (fill, and the values it found nothing in), kept up to
 * date while the person improves or edits the rules by trying the current rules again on the
 * values that were not found (one try-out, at most MAX_MEASURE values).
 */
import type { DeriveProposal, DeriveTryResult } from '@/api/studioDerive';
import type { TranslateFn } from '@/hooks/useTranslation';

import { fillPercent } from './deriveModel';

/** Values one try-out of the not-found values takes, at most (the server's try-out limit). */
const MAX_MEASURE = 200;

export interface FieldStats {
    /** Share of the measured values the rules found something in, 0..1. */
    fill: number;
    /** How many different values that was measured on. */
    sampled: number;
    /** How many values gave nothing, and the first of them. */
    notFound: { count: number; values: string[] };
}

/** Per field, what one proposal measured. */
export function statsOf(p: DeriveProposal): Record<string, FieldStats> {
    const out: Record<string, FieldStats> = {};
    const sampled = typeof p.sampled === 'number' ? p.sampled : 0;
    for (const [key, fill] of Object.entries(p.fill || {})) {
        const nf = p.notFound?.[key];
        out[key] = { fill, sampled, notFound: { count: nf?.count ?? 0, values: Array.isArray(nf?.values) ? nf.values : [] } };
    }
    return out;
}

/** A later answer's numbers for fields the first did not measure; the first answer's stay. */
export function mergeStats(base: Record<string, FieldStats>, more: Record<string, FieldStats>): Record<string, FieldStats> {
    const out = { ...base };
    for (const [key, s] of Object.entries(more)) if (!(key in out)) out[key] = s;
    return out;
}

/** The values not found for any field, each once, at most MAX_MEASURE. */
export function measureValues(base: Record<string, FieldStats>): string[] {
    const out = new Set<string>();
    for (const s of Object.values(base)) {
        for (const v of s.notFound.values) {
            if (out.size >= MAX_MEASURE) break;
            out.add(v);
        }
    }
    return [...out];
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** The numbers with the current rules: a value not found before that the rules find now counts as found. */
export function measuredStats(base: Record<string, FieldStats>, from: string, tried: DeriveTryResult | null): Record<string, FieldStats> {
    if (!tried) return base;
    const out: Record<string, FieldStats> = {};
    for (const [key, s] of Object.entries(base)) {
        const outcome = new Map<string, boolean>();
        for (const row of tried.rows) outcome.set(String(row.input?.[from] ?? ''), !isEmpty(row.output?.[key]));
        const found = s.notFound.values.filter((v) => outcome.get(v) === true).length;
        const fill = s.sampled > 0 ? Math.min(1, s.fill + found / s.sampled) : s.fill;
        out[key] = { fill, sampled: s.sampled, notFound: { count: Math.max(0, s.notFound.count - found), values: s.notFound.values.filter((v) => outcome.get(v) !== true) } };
    }
    return out;
}

/** "found in 87% of 2,000 values" (the proposal's measure), else "found in 50% of the 20 samples" (the preview's). */
export function fillText(stats: FieldStats | undefined, previewFill: number | undefined, samples: number, t: TranslateFn): string {
    if (stats && stats.sampled > 0) return t('studio_derive.found_in_values', 'found in {share} of {n} values', { share: fillPercent(stats.fill), n: stats.sampled.toLocaleString() });
    if (typeof previewFill === 'number') return t('studio_derive.found_in_samples', 'found in {share} of the {n} samples', { share: fillPercent(previewFill), n: samples });
    return '';
}
