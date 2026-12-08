import { describe, expect, it } from 'vitest';

import { fillText, measureValues, measuredStats, mergeStats, statsOf } from './fieldStats';
import type { TranslateFn } from '@/hooks/useTranslation';

const t = ((_key: string, en: string, params?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m))) as TranslateFn;

const PROPOSAL = {
    rules: [], fields: [], sampled: 400,
    fill: { speeds: 0.5, maker: 0.75 },
    notFound: { speeds: { count: 200, values: ['MERLOK BELL', 'TORVEL 3 SPEED'] }, maker: { count: 100, values: ['MERLOK BELL'] } },
};

describe('what the proposal found per field', () => {
    it('takes fill, the values measured on and what was not found', () => {
        expect(statsOf(PROPOSAL)).toEqual({
            speeds: { fill: 0.5, sampled: 400, notFound: { count: 200, values: ['MERLOK BELL', 'TORVEL 3 SPEED'] } },
            maker: { fill: 0.75, sampled: 400, notFound: { count: 100, values: ['MERLOK BELL'] } },
        });
    });

    it('a later answer adds fields and keeps what the first said about the fields it had', () => {
        const merged = mergeStats(statsOf(PROPOSAL), statsOf({ ...PROPOSAL, fill: { speeds: 0.1, size: 0.3 }, notFound: { size: { count: 280, values: [] } } }));
        expect(merged.speeds.fill).toBe(0.5);
        expect(merged.size).toEqual({ fill: 0.3, sampled: 400, notFound: { count: 280, values: [] } });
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
        expect(now.speeds).toEqual({ fill: 0.5025, sampled: 400, notFound: { count: 199, values: ['MERLOK BELL'] } });
        expect(now.maker.notFound).toEqual({ count: 99, values: [] });
        expect(measuredStats(statsOf(PROPOSAL), 'description', null)).toEqual(statsOf(PROPOSAL));
    });

    it('says the fill in words, measured on the proposal or on the samples', () => {
        expect(fillText({ fill: 0.873, sampled: 2000, notFound: { count: 0, values: [] } }, undefined, 20, t)).toBe('found in 87% of 2,000 values');
        expect(fillText(undefined, 0.5, 20, t)).toBe('found in 50% of the 20 samples');
        expect(fillText(undefined, undefined, 20, t)).toBe('');
    });
});
