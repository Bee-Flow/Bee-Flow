import { describe, expect, it } from 'vitest';
import type { MeasureModel } from './measuresModel';
import { draftOf, measureFromDraft, versionDraftOf } from './measureEdit';
import { entryColumn, measureColumns } from './measureColumns';
import { figureDays, figureKey, ownSwitches, switchOnForAll, switchesOf, withVersionsUnder } from './timeVariantModel';

const t = (_key: string, fallback: string, vars?: Record<string, unknown>) =>
    fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ''));

const model = (extra: Partial<MeasureModel> = {}): MeasureModel => ({
    tables: [{ id: 'tbl_o', key: 'orders', fields: [{ key: 'amount', type: 'number' }, { key: 'ordered_on', type: 'date' }, { key: 'status', type: 'text' }] }],
    measures: [
        { id: 'msr_aaaa01', key: 'revenue', name: 'Revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on' },
        { id: 'msr_aaaa02', key: 'paid', name: 'Revenue, paid', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on', versionOf: 'revenue', where: [{ field: 'status', op: 'eq', value: 'paid' }] },
        { id: 'msr_aaaa03', key: 'orders_n', name: 'Orders', table: 'orders', agg: { fn: 'count' } },
        { id: 'msr_aaaa04', key: 'margin', name: 'Margin', calc: 'revenue / 2' },
    ],
    ...extra,
});

describe('time switches', () => {
    it('switch one variant on for several measures in one change, the calendar set up with it', () => {
        const out = switchOnForAll(model(), ['revenue', 'paid', 'orders_n', 'margin'], 'yearToDate', { format: { timeZone: 'Europe/Brussels' } });
        expect(out.changed).toEqual(['revenue', 'margin']);
        expect(out.skipped).toEqual(['paid', 'orders_n']);
        const byKey = Object.fromEntries((out.model.measures as Array<{ key: string; variants?: string[] }>).map((m) => [m.key, m.variants]));
        expect(byKey).toEqual({ revenue: ['yearToDate'], paid: undefined, orders_n: undefined, margin: ['yearToDate'] });
        expect(out.model.calendar).toEqual({ timeZone: 'Europe/Brussels' });
    });

    it('a bulk switch keeps the switches old datasets folded in, and keeps a calendar there is', () => {
        const folded = model({ legacyVariants: { revenue: { variants: ['lastYear'], datasets: [{ id: 'ds1', name: 'Revenue last year', time: 'lastYear' }] } } });
        const fresh = model({ calendar: { timeZone: 'UTC', fiscalYearStartMonth: 4 } });
        const out = switchOnForAll(fresh, ['revenue'], 'monthToDate', {}, folded);
        expect((out.model.measures as Array<{ key: string; variants?: string[] }>)[0].variants).toEqual(['lastYear', 'monthToDate']);
        expect(out.model.calendar).toEqual({ timeZone: 'UTC', fiscalYearStartMonth: 4 });
    });

    it('a version follows its parent; the old datasets fold in until the measure has switches of its own', () => {
        const m = model({ legacyVariants: { revenue: { variants: ['lastYear', 'yearToDate'], datasets: [] } } });
        const [revenue, paid] = m.measures as Array<{ key: string }>;
        expect(switchesOf(paid as never, m)).toEqual(['lastYear', 'yearToDate']);
        expect(ownSwitches({ ...(revenue as object), key: 'revenue', variants: [] }, m)).toEqual([]);
        expect(withVersionsUnder([paid, revenue] as never).map((r) => [r.measure.key, r.depth])).toEqual([['revenue', 0], ['paid', 1]]);
    });

    it('the draft saves its switches on the measure; a new version names its parent and holds none', () => {
        const m = model({ legacyVariants: { revenue: { variants: ['lastYear'], datasets: [{ id: 'ds1', name: 'x', time: 'lastYear' }] } } });
        const revenue = (m.measures as never[])[0];
        const draft = draftOf(revenue, m);
        expect(draft.variants).toEqual(['lastYear']);
        expect(measureFromDraft({ ...draft, variants: [] }, revenue, m).variants).toEqual([]);
        const version = measureFromDraft({ ...versionDraftOf(revenue, m), name: 'Revenue, north' }, null, m);
        expect([version.versionOf, version.variants]).toEqual(['revenue', undefined]);
    });

    it('a figure is a column of its own with a fixed name', () => {
        expect(entryColumn({ measure: 'revenue', time: 'lastYear' })).toBe(figureKey('revenue', 'lastYear'));
        const columns = measureColumns({ kind: 'measures', measures: ['revenue', { measure: 'revenue', time: 'yearToDate' }] }, model(), t as never);
        expect(columns.map((c) => [c.key, c.label])).toEqual([['revenue', 'Revenue'], ['revenue_ytd', 'Revenue, year to date']]);
    });

    it('the days behind a figure of a month follow the calendar\'s year start', () => {
        expect(figureDays('2026-11', 'yearToDate', 4)).toEqual({ from: '2026-04-01', to: '2026-11-30' });
        expect(figureDays('2026-02', 'yearToDate', 4)).toEqual({ from: '2025-04-01', to: '2026-02-28' });
        expect(figureDays('2024-02', 'lastYear', 1)).toEqual({ from: '2023-02-01', to: '2023-02-28' });
        expect(figureDays('2026-03', 'last12Months', 1)).toEqual({ from: '2025-04-01', to: '2026-03-31' });
        expect(figureDays('2026-03', 'changeLastYearPct', 1)).toBeNull();
    });
});
