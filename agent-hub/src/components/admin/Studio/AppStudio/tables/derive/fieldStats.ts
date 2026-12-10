/**
 * How well the split wizard's rules find each field, in numbers: what the proposal measured on up
 * to 2,000 different values of the column (fill, and the values it found nothing in), kept up to
 * date while the person improves the field by trying the current rules again on the values that
 * were not found (one try-out, at most MAX_MEASURE values).
 *
 * That only holds while the field's rules can only find MORE than the measured ones: the rules
 * the proposal measured, unchanged and in their order, followed by rules that run only where they
 * found nothing (what "Improve" and "Another way to find it" add). Once one of the measured rules
 * is edited, swapped or removed, or the field gets another type, the numbers no longer describe
 * the field: they are dropped, and the wizard shows the preview's fill on the samples instead.
 */
import type { DeriveProposal, DeriveTryResult } from '@/api/studioDerive';
import type { TranslateFn } from '@/hooks/useTranslation';

import { fillPercent, ruleTargets } from './deriveModel';
import type { DeriveRule } from './deriveModel';

/** Values one try-out of the not-found values takes, at most (the server's try-out limit). */
const MAX_MEASURE = 200;

export interface FieldStats {
    /** Share of the measured values the rules found something in, 0..1. */
    fill: number;
    /** How many different values that was measured on. */
    sampled: number;
    /** How many values gave nothing, and the first of them. */
    notFound: { count: number; values: string[] };
    /** The field's rules that were measured, each as ruleCore gives it, in their order. */
    measured?: string[];
    /** The field's type when it was measured, when the proposal named it. */
    type?: string;
}

/** The current draft the numbers are checked against: its rules, and the type of each field. */
export interface CurrentRules {
    rules: DeriveRule[];
    types: Record<string, string>;
}

const isFallbackFor = (rule: DeriveRule, key: string): boolean => rule.when?.field === key && rule.when?.op === 'isNull';

/** A value as text with its keys in order, so two equal rules give the same text. */
function stable(v: unknown): string {
    if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
    if (v && typeof v === 'object') {
        const obj = v as Record<string, unknown>;
        return `{${Object.keys(obj).sort().filter((k) => obj[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(obj[k])}`).join(',')}}`;
    }
    return JSON.stringify(v ?? null);
}

/** What a rule finds for `key`: the rule without its id, and without the "only where nothing was found" condition taking it may add. */
function ruleCore(rule: DeriveRule, key: string): string {
    const { id: _id, when, ...rest } = rule;
    return stable(when && !isFallbackFor(rule, key) ? { ...rest, when } : rest);
}

/** The field's rules are the measured ones, unchanged and in order, then only fallbacks: they find at least what was measured. */
function stillMeasured(s: FieldStats, key: string, current: CurrentRules): boolean {
    if (s.type && current.types[key] && s.type !== current.types[key]) return false;
    const mine = current.rules.filter((r) => ruleTargets(r).includes(key));
    const measured = s.measured || [];
    let at = 0;
    for (const rule of mine) {
        if (at < measured.length) {
            if (ruleCore(rule, key) !== measured[at]) return false;
            at += 1;
        } else if (!isFallbackFor(rule, key)) {
            return false;
        }
    }
    return at === measured.length;
}

/** Per field, what one proposal measured, with the rules and the type it measured. */
export function statsOf(p: DeriveProposal): Record<string, FieldStats> {
    const out: Record<string, FieldStats> = {};
    const sampled = typeof p.sampled === 'number' ? p.sampled : 0;
    for (const [key, fill] of Object.entries(p.fill || {})) {
        const nf = p.notFound?.[key];
        const measured = (p.rules || []).filter((r) => ruleTargets(r).includes(key)).map((r) => ruleCore(r, key));
        const type = (p.fields || []).find((field) => field.key === key)?.type;
        out[key] = { fill, sampled, notFound: { count: nf?.count ?? 0, values: Array.isArray(nf?.values) ? nf.values : [] }, measured, ...(type ? { type } : {}) };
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

/**
 * The numbers with the current rules: a value not found before that the rules find now counts as
 * found. With `current`, a field whose rules are no longer the measured ones (see the top of this
 * file) has no numbers here.
 */
export function measuredStats(base: Record<string, FieldStats>, from: string, tried: DeriveTryResult | null, current?: CurrentRules): Record<string, FieldStats> {
    const valid = current ? Object.fromEntries(Object.entries(base).filter(([key, s]) => stillMeasured(s, key, current))) : base;
    if (!tried) return valid;
    const out: Record<string, FieldStats> = {};
    for (const [key, s] of Object.entries(valid)) {
        const outcome = new Map<string, boolean>();
        for (const row of tried.rows) outcome.set(String(row.input?.[from] ?? ''), !isEmpty(row.output?.[key]));
        const found = s.notFound.values.filter((v) => outcome.get(v) === true).length;
        const fill = s.sampled > 0 ? Math.min(1, s.fill + found / s.sampled) : s.fill;
        out[key] = { ...s, fill, notFound: { count: Math.max(0, s.notFound.count - found), values: s.notFound.values.filter((v) => outcome.get(v) !== true) } };
    }
    return out;
}

/** "found in 87% of 2,000 values" (the proposal's measure), else "found in 50% of the 20 samples" (the preview's). */
export function fillText(stats: FieldStats | undefined, previewFill: number | undefined, samples: number, t: TranslateFn): string {
    if (stats && stats.sampled > 0) return t('studio_derive.found_in_values', 'found in {share} of {n} values', { share: fillPercent(stats.fill), n: stats.sampled.toLocaleString() });
    if (typeof previewFill === 'number') return t('studio_derive.found_in_samples', 'found in {share} of the {n} samples', { share: fillPercent(previewFill), n: samples });
    return '';
}
