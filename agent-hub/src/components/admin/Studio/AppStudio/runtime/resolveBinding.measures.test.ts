// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { resolveBinding, dataCacheKey } from './resolveBinding';
import type { DataBinding } from './resolveBinding.types';
import { measureFormatOptions } from './measureBinding';

// The server's answer to a measure query (server/appStudio/measureRead.mts).
const AS_OF = '2026-12-10T09:30:00.000Z';
const answer = (rows: Record<string, unknown>[]) => ({ status: 'success', result: { rows, columns: [], asOf: AS_OF, cached: true } });

const state = (b: DataBinding, entry: unknown, scope: Record<string, unknown> = {}) => ({ dataState: { [dataCacheKey(b) as string]: entry }, scope });

describe('resolveBinding: a measures binding', () => {
    it('one measure without groups resolves to its number, with the moment it was computed', () => {
        const b: DataBinding = { kind: 'measures', measures: ['revenue'] };
        const r = resolveBinding(b, state(b, answer([{ revenue: 130 }])));
        expect(r).toMatchObject({ value: 130, isLoading: false, error: null, asOf: AS_OF });
    });

    it('groups resolve to the rows, one per group with a column per measure', () => {
        const b: DataBinding = { kind: 'measures', measures: ['revenue', 'order_count'], by: [{ path: 'customer.region' }] };
        const rows = [{ region: 'North', revenue: 30, order_count: 2 }, { region: 'South', revenue: 100, order_count: 1 }];
        expect(resolveBinding(b, state(b, answer(rows))).value).toEqual(rows);
    });

    it('the rows keep the answer\'s column order, also when a cached answer comes back with its keys the other way round', () => {
        const b: DataBinding = { kind: 'measures', measures: ['revenue'], by: [{ date: 'closed_on', level: 'quarter' }] };
        const columns = [{ key: 'closed_on_quarter', kind: 'by' }, { key: 'revenue', kind: 'measure' }];
        const entry = { status: 'success', result: { rows: [{ revenue: 204000, closed_on_quarter: '2026-Q3' }], columns, asOf: AS_OF, cached: true } };
        const first = resolveBinding(b, state(b, entry)).value as Record<string, unknown>[];
        expect(Object.keys(first[0])).toEqual(['closed_on_quarter', 'revenue']);
        // The same answer, resolved again on the next render, hands back the same rows: nothing is built twice.
        expect(resolveBinding(b, state(b, entry)).value).toBe(first);
        // What the answer says about its columns goes along: a table reads the split as periods, names its headers, writes a change in % as one.
        const described = { status: 'success', result: { ...entry.result, columns: [
            { key: 'closed_on_quarter', kind: 'by', level: 'quarter', name: 'Closed' },
            { key: 'revenue', kind: 'measure', name: 'Revenue' },
            { key: 'revenue_pp_change_pct', kind: 'measure', name: 'Revenue', show: 'changePct' },
        ] } };
        expect(resolveBinding(b, state(b, described)).measureColumns).toEqual({
            closed_on_quarter: { kind: 'by', level: 'quarter', name: 'Closed' },
            revenue: { kind: 'measure', name: 'Revenue' },
            revenue_pp_change_pct: { kind: 'measure', name: 'Revenue', show: 'changePct' },
        });
    });

    it('pick takes one value out of the rows', () => {
        const b: DataBinding = { kind: 'measures', measures: ['revenue'], by: [{ path: 'customer.region' }], pick: { row: 'last', column: 'revenue' } };
        expect(resolveBinding(b, state(b, answer([{ revenue: 30 }, { revenue: 100 }]))).value).toBe(100);
    });

    it('a formula filter resolves before the key, so the read lands on the entry the fetch layer stored', () => {
        const authored: DataBinding = { kind: 'measures', measures: ['revenue'], filters: [{ field: 'status', op: 'eq', value: { kind: 'formula', expr: 'vars.status' } }] };
        const fetched: DataBinding = { kind: 'measures', measures: ['revenue'], filters: [{ field: 'status', op: 'eq', value: 'paid' }] };
        const r = resolveBinding(authored, state(fetched, answer([{ revenue: 80 }]), { vars: { status: 'paid' } }));
        expect(r.value).toBe(80);
        expect(dataCacheKey(authored)).not.toBe(dataCacheKey(fetched));
    });

    it('before the first answer it is loading, without a number or a moment', () => {
        const b: DataBinding = { kind: 'measures', measures: ['revenue'] };
        expect(resolveBinding(b, { dataState: {} })).toMatchObject({ value: undefined, isLoading: true, asOf: null });
    });

    it('one measure\'s number carries that measure\'s format; rows carry none', () => {
        const format = { style: 'currency', currency: 'USD', decimals: 2 };
        const columns = [{ key: 'region', kind: 'by' }, { key: 'revenue', kind: 'measure', format }];
        const entry = (rows: Record<string, unknown>[]) => ({ status: 'success', result: { rows, columns, asOf: AS_OF } });
        const one: DataBinding = { kind: 'measures', measures: ['revenue'] };
        expect(resolveBinding(one, state(one, entry([{ revenue: 130 }]))).measureFormat).toEqual(format);
        const picked: DataBinding = { kind: 'measures', measures: ['revenue'], by: [{ path: 'region' }], pick: { row: 'last', column: 'revenue' } };
        expect(resolveBinding(picked, state(picked, entry([{ revenue: 1 }]))).measureFormat).toEqual(format);
        const rows: DataBinding = { kind: 'measures', measures: ['revenue'], by: [{ path: 'region' }] };
        expect(resolveBinding(rows, state(rows, entry([{ revenue: 1 }]))).measureFormat).toBeUndefined();
    });
});

describe('measureFormatOptions: a measure\'s format as the formatter reads it', () => {
    it('currency, a fraction as a percentage, decimals; a currency without a code is the app\'s', () => {
        expect(measureFormatOptions({ style: 'currency', currency: 'USD', decimals: 2 })).toEqual({ currency: 'USD', decimals: 2 });
        expect(measureFormatOptions({ style: 'currency' }, 'GBP')).toEqual({ currency: 'GBP' });
        expect(measureFormatOptions({ style: 'currency' })).toEqual({ currency: 'EUR' });
        expect(measureFormatOptions({ style: 'percent', decimals: 1 })).toEqual({ percentScale: 'fraction', decimals: 1 });
        expect(measureFormatOptions({ style: 'number', decimals: 0 })).toEqual({ decimals: 0 });
        expect(measureFormatOptions({ style: 'number' })).toBeUndefined();
        expect(measureFormatOptions(undefined)).toBeUndefined();
    });
});

describe('resolveBinding: a saved view that reads measures', () => {
    const dataset: DataBinding = { kind: 'dataset', datasetId: 'ds_revenue' };
    const asAnswer = (columns: unknown[], rows: Record<string, unknown>[]) => ({ status: 'success', result: { rows, columns, asOf: AS_OF, cached: false } });

    it('is written like a measures binding: its columns, formats and the moment come with the rows', () => {
        const columns = [{ key: 'month', kind: 'by', level: 'month' }, { key: 'revenue_change', kind: 'measure', name: 'Revenue', show: 'changePct' }];
        const rows = [{ month: '2026-01', revenue_change: -0.4 }];
        const r = resolveBinding(dataset, state(dataset, asAnswer(columns, rows)));
        expect(r.value).toEqual(rows);
        expect(r.asOf).toBe(AS_OF);
        expect(r.measureColumns).toEqual({ month: { kind: 'by', level: 'month' }, revenue_change: { kind: 'measure', name: 'Revenue', show: 'changePct' } });
    });

    it('a pick reads one value out of its rows, with the measure\'s own format', () => {
        const columns = [{ key: 'revenue', kind: 'measure', format: { style: 'currency', currency: 'EUR' } }];
        const picked: DataBinding = { ...dataset, pick: { row: 'last', column: 'revenue' } };
        const r = resolveBinding(picked, state(picked, asAnswer(columns, [{ revenue: 10 }, { revenue: 30 }])));
        expect(r.value).toBe(30);
        expect(r.measureFormat).toEqual({ style: 'currency', currency: 'EUR' });
    });

    it('any other dataset answer stays as it was', () => {
        expect(resolveBinding(dataset, state(dataset, { status: 'success', result: [{ a: 1 }] })).value).toEqual([{ a: 1 }]);
        expect(resolveBinding(dataset, state(dataset, { status: 'success', result: [{ a: 1 }] })).measureColumns).toBeUndefined();
    });
});
