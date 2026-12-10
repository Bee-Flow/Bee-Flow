import { describe, expect, it } from 'vitest';

import { fillText, measureValues, measuredStats, mergeStats, statsOf } from './fieldStats';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { DeriveRule } from './deriveModel';

const t = ((_key: string, en: string, params?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m))) as TranslateFn;

const PROPOSAL = {
    rules: [], fields: [], sampled: 400,
    fill: { speeds: 0.5, maker: 0.75 },
    notFound: { speeds: { count: 200, values: ['MERLOK BELL', 'TORVEL 3 SPEED'] }, maker: { count: 100, values: ['MERLOK BELL'] } },
};

describe('what the proposal found per field', () => {
    it('takes fill, the values measured on and what was not found', () => {
        expect(statsOf(PROPOSAL)).toEqual({
            speeds: { fill: 0.5, sampled: 400, notFound: { count: 200, values: ['MERLOK BELL', 'TORVEL 3 SPEED'] }, measured: [] },
            maker: { fill: 0.75, sampled: 400, notFound: { count: 100, values: ['MERLOK BELL'] }, measured: [] },
        });
    });

    it('a later answer adds fields and keeps what the first said about the fields it had', () => {
        const merged = mergeStats(statsOf(PROPOSAL), statsOf({ ...PROPOSAL, fill: { speeds: 0.1, size: 0.3 }, notFound: { size: { count: 280, values: [] } } }));
        expect(merged.speeds.fill).toBe(0.5);
        expect(merged.size).toEqual({ fill: 0.3, sampled: 400, notFound: { count: 280, values: [] }, measured: [] });
    });

    it('measures the values not found again with the current rules, each value once', () => {
        expect(measureValues(statsOf(PROPOSAL))).toEqual(['MERLOK BELL', 'TORVEL 3 SPEED']);
        const tried = {
            rows: [
                { input: { description: 'MERLOK BELL' }, output: { speeds: null, maker: 'MERLOK' }, errors: [] },
                { input: { description: 'TORVEL 3 SPEED' }, output: { speeds: 3, maker: 'TORVEL' }, errors: [] },
            ],
            fill: {},
        };
        const now = measuredStats(statsOf(PROPOSAL), 'description', tried);
        expect(now.speeds).toEqual({ fill: 0.5025, sampled: 400, notFound: { count: 199, values: ['MERLOK BELL'] }, measured: [] });
        expect(now.maker.notFound).toEqual({ count: 99, values: [] });
        expect(measuredStats(statsOf(PROPOSAL), 'description', null)).toEqual(statsOf(PROPOSAL));
    });

    it('drops a field\'s numbers once its rules no longer are the ones measured: an edited, swapped or removed rule, or another type', () => {
        const SPEEDS: DeriveRule = { id: 'dr_speeds01', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] };
        const MAKER: DeriveRule = { id: 'dr_maker01', kind: 'keywords', from: 'description', target: 'maker', cases: [{ value: 'TORVEL', patterns: ['TORVEL'] }] };
        const base = statsOf({ ...PROPOSAL, rules: [SPEEDS, MAKER], fields: [{ key: 'speeds', name: 'Speeds', type: 'number' }] });
        const types = { speeds: 'number', maker: 'select' };
        // As proposed (a fresh id and a fallback condition from taking it change nothing), and with fallbacks after it: still measured.
        const taken: DeriveRule = { ...SPEEDS, id: 'dr_other01', when: { field: 'speeds', op: 'isNull' } };
        const fallback: DeriveRule = { id: 'dr_more001', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+) SPEED'], when: { field: 'speeds', op: 'isNull' as const } };
        expect(Object.keys(measuredStats(base, 'description', null, { rules: [taken, fallback, MAKER], types }))).toEqual(['speeds', 'maker']);
        // The pattern edited: the proposal's 50% no longer says anything about speeds.
        const edited = { ...SPEEDS, patterns: ['NOTHING'] };
        expect(Object.keys(measuredStats(base, 'description', null, { rules: [edited, MAKER], types }))).toEqual(['maker']);
        // Swapped for another kind, removed, or a fallback moved in front of it.
        expect(measuredStats(base, 'description', null, { rules: [{ ...SPEEDS, kind: 'split', patterns: undefined }, MAKER], types }).speeds).toBeUndefined();
        expect(measuredStats(base, 'description', null, { rules: [MAKER], types }).speeds).toBeUndefined();
        expect(measuredStats(base, 'description', null, { rules: [fallback, SPEEDS, MAKER], types }).speeds).toBeUndefined();
        // Another type than the proposal's.
        expect(measuredStats(base, 'description', null, { rules: [SPEEDS, MAKER], types: { ...types, speeds: 'text' } }).speeds).toBeUndefined();
    });

    it('says the fill in words, measured on the proposal or on the samples', () => {
        expect(fillText({ fill: 0.873, sampled: 2000, notFound: { count: 0, values: [] } }, undefined, 20, t)).toBe('found in 87% of 2,000 values');
        expect(fillText(undefined, 0.5, 20, t)).toBe('found in 50% of the 20 samples');
        expect(fillText(undefined, undefined, 20, t)).toBe('');
    });
});
