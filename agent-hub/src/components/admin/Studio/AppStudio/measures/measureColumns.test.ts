import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { entryColumn, entryToAdd, followColumns, measureColumns, showsTakenByOthers } from './measureColumns';
import { withDateSplit } from './measuresModel';

// The columns a measures binding answers, by the server's own names (core/dataEngine/measures:
// measureCompiler byColumn, measureVariants defaultAlias), and how a chart follows them when its
// measures change, so a person picks an axis and series from a list and the chart draws.

const t = ((key: string | undefined, fallback?: unknown, params?: Record<string, unknown>) => String(fallback ?? key ?? '').replace(/\{(\w+)\}/g, (_m, k: string) => String(params?.[k] ?? ''))) as TranslateFn;

const MODEL = {
    tables: [{ id: 'tbl_deals1', key: 'deals', name: 'Deals', fields: [{ key: 'amount', name: 'Amount', type: 'number' }, { key: 'closed_on', name: 'Closed', type: 'date' }] }],
    measures: [{ id: 'msr_000001', key: 'won', name: 'Won revenue', table: 'tbl_deals1', agg: { fn: 'sum', field: 'amount' }, dateField: 'closed_on' }],
};
const PCT = { measure: 'won', variant: { compare: 'previousPeriod', as: 'changePct' } };

describe('the columns of a measures binding', () => {
    it('are named as the server names them', () => {
        expect(entryColumn('won')).toBe('won');
        expect(entryColumn(PCT)).toBe('won_pp_change_pct');
        expect(entryColumn({ measure: 'won', variant: { compare: 'previousPeriod' } })).toBe('won_pp');
        expect(entryColumn({ measure: 'won', variant: { accumulate: 'ytd', compare: 'previousYear', as: 'change' } })).toBe('won_ytd_py_change');
        expect(entryColumn({ measure: 'won', variant: { accumulate: { rolling: { n: 3, level: 'month' } } } })).toBe('won_rolling3month');
        expect(entryColumn({ measure: 'won', share: 'total' })).toBe('won_share');
        expect(entryColumn({ measure: 'won', as: 'mine' })).toBe('mine');
    });

    it('read in words: the split as its field per level, each measure by its name and how it is shown', () => {
        const cols = measureColumns({ kind: 'measures', measures: ['won', PCT], by: [{ date: 'closed_on', level: 'month' }] }, MODEL, t);
        expect(cols.map((c) => [c.key, c.label])).toEqual([
            ['closed_on_month', 'Closed per month'],
            ['won', 'Won revenue'],
            ['won_pp_change_pct', expect.stringMatching(/^Won revenue · /)],
        ]);
        expect(measureColumns({ kind: 'dataset', datasetId: 'x' }, MODEL, t)).toEqual([]);
    });

    it('a split by a date over a relation names its column, as the server needs a name without dots', () => {
        const split = withDateSplit({ kind: 'measures', measures: ['won'] }, { date: 'account.since', level: 'month' });
        expect(split.by).toEqual([{ date: 'account.since', level: 'month', as: 'account_since_month' }]);
        expect(measureColumns(split, MODEL, t)[0].key).toBe('account_since_month');
        expect(withDateSplit({ kind: 'measures', measures: ['won'] }, { date: 'closed_on', level: 'month' }).by).toEqual([{ date: 'closed_on', level: 'month' }]);
    });
});

describe('a chart follows its measures', () => {
    const empty = { kind: 'measures', measures: [] as unknown[] };
    const one = { kind: 'measures', measures: ['won'] };
    const split = { ...one, by: [{ date: 'closed_on', level: 'month' }] };

    it('from a template\'s fields to a measure: its series replace the old ones; the split takes the axis', () => {
        const props = { xKey: 'month', series: [{ key: 'revenue', label: 'Revenue' }, { key: 'deals' }] };
        const first = followColumns(props, measureColumns(empty, MODEL, t), measureColumns(one, MODEL, t));
        expect(first).toEqual({ xKey: 'month', series: [{ key: 'won', label: 'Won revenue' }] });
        const second = followColumns({ ...props, ...first }, measureColumns(one, MODEL, t), measureColumns(split, MODEL, t));
        expect(second).toEqual({ xKey: 'closed_on_month', series: [{ key: 'won', label: 'Won revenue' }] });
    });

    it('shown another way, a series follows its entry\'s new column and keeps a label of its own', () => {
        const pct = { ...split, measures: [PCT] };
        const coloured = { key: 'won', label: 'Won revenue', color: '#111111' };
        const renamed = followColumns({ xKey: 'closed_on_month', series: [coloured] }, measureColumns(split, MODEL, t), measureColumns(pct, MODEL, t));
        expect(renamed?.series).toEqual([{ key: 'won_pp_change_pct', label: expect.stringMatching(/^Won revenue · /), color: '#111111' }]);
        const own = followColumns({ xKey: 'closed_on_month', series: [{ key: 'won', label: 'Sales' }] }, measureColumns(split, MODEL, t), measureColumns(pct, MODEL, t));
        expect(own?.series).toEqual([{ key: 'won_pp_change_pct', label: 'Sales' }]);
    });

    it('nothing picked yet, or another source, leaves the chart\'s own fields alone', () => {
        expect(followColumns({ xKey: 'month' }, [], measureColumns(empty, MODEL, t))).toBeNull();
        expect(followColumns({ xKey: 'month' }, [], [])).toBeNull();
    });
});

describe('the same measure twice', () => {
    it('comes again shown another way, never as a column the binding has', () => {
        expect(entryToAdd([], 'won', false)).toBe('won');
        expect(entryToAdd(['won'], 'won', true)).toEqual(PCT);
        expect(entryToAdd(['won'], 'won', false)).toEqual({ measure: 'won', share: 'total' });
        expect(entryToAdd(['won', { measure: 'won', share: 'total' }], 'won', false)).toBeNull();
        expect(showsTakenByOthers(['won', PCT, 'other'], 1)).toEqual(['value']);
    });
});
