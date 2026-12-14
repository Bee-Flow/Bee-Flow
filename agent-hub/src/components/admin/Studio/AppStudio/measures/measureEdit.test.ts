import { describe, expect, it } from 'vitest';
import { draftOf, draftProblems, fieldsForFn, formCanExpress, measureFromDraft, measureReaders, screensUsingCalendar, screensUsingDataset, screensUsingMeasure, whereOf, withMeasure, withoutMeasure } from './measureEdit';
import { valueInputOf } from './conditionInput';
import { variantDescriptor, variantDraftOf, variantEntry, variantText, variantsOf, emptyVariant } from './variantModel';
import { appZone, calendarDraftOf, calendarFromDraft, calendarProblems, fiscalQuarters, withCalendar } from './calendarModel';
import type { TranslateFn } from '@/hooks/useTranslation';

const ORDERS = { id: 'tbl_ord001', key: 'orders', fields: [{ key: 'amount', type: 'number' }, { key: 'status', type: 'text' }, { key: 'ordered_on', type: 'date' }, { key: 'paid', type: 'bool' }] };
const MODEL = { tables: [ORDERS] };
const t: TranslateFn = ((_k: string, fallback: string, vars?: Record<string, unknown>) => fallback.replace(/\{(\w+)\}/g, (_m, n: string) => String(vars?.[n] ?? ''))) as TranslateFn;

describe('measureEdit', () => {
    it('keeps a saved measure’s display unless the maker explicitly selects automatic formatting', () => {
        const format = { style: 'percent' as const, decimals: 1 };
        const measure = { key: 'margin', table: 'orders', agg: { fn: 'avg', field: 'amount' }, format };
        const draft = draftOf(measure, MODEL);
        expect(measureFromDraft({ ...draft, name: 'Margin' }, measure, MODEL).format).toEqual(format);
        expect(measureFromDraft({ ...draft, format: undefined }, measure, MODEL)).not.toHaveProperty('format');
    });

    it('a computed yes/no field is stored as true or false, as the form offers it as yes or no', () => {
        const paid = { key: 'paid', name: 'Paid', type: 'computed', computed: { type: 'boolean' } };
        const model = { tables: [{ ...ORDERS, fields: [...ORDERS.fields, paid] }] };
        const draft = { ...draftOf(null, model), filters: [{ field: 'paid', op: 'eq' as const, value: 'true' }] };
        expect(whereOf(draft, model)).toEqual([{ field: 'paid', op: 'eq', value: true }]);
        expect(valueInputOf(paid)).toBe('yesno');
    });

    it('a sum reads number fields; a count of different values any field', () => {
        expect(fieldsForFn(ORDERS, 'sum').map((f) => f.key)).toEqual(['amount']);
        expect(fieldsForFn(ORDERS, 'max').map((f) => f.key)).toEqual(['amount', 'ordered_on']);
        expect(fieldsForFn(ORDERS, 'countDistinct')).toHaveLength(4);
    });

    it('a filter value is saved as the field holds it, and a relation filter the form cannot show stays', () => {
        const before = { id: 'msr_1', key: 'paid_total', table: 'orders', agg: { fn: 'sum', field: 'amount' }, where: [{ path: 'customer.region', op: 'eq', value: 'north' }] };
        const draft = { ...draftOf(before, MODEL), filters: [{ field: 'amount', op: 'gt' as const, value: '10' }, { field: 'paid', op: 'eq' as const, value: 'true' }] };
        expect(measureFromDraft(draft, before, MODEL).where).toEqual([
            { field: 'amount', op: 'gt', value: 10 }, { field: 'paid', op: 'eq', value: true }, { path: 'customer.region', op: 'eq', value: 'north' },
        ]);
    });

    it('a draft without a name or field does not save', () => {
        const draft = draftOf(null, MODEL);
        expect(draftProblems(draft, MODEL)).toEqual(['name']);
        expect(draftProblems({ ...draft, name: 'x', field: '' }, MODEL)).toEqual(['field']);
    });

    it('puts a measure in place by id, and a model without measures keeps no list', () => {
        const m = { id: 'msr_1', key: 'a' };
        expect(withMeasure({ measures: [m] }, { ...m, name: 'A' }).measures).toEqual([{ id: 'msr_1', key: 'a', name: 'A' }]);
        expect(withoutMeasure({ tables: [], measures: [m] }, 'msr_1')).toEqual({ tables: [] });
    });

    it('names the screens that read a measure, a saved dataset or the calendar', () => {
        const def = { screens: [
            { id: 's1', name: 'Sales', sections: [{ children: [{ id: 'a', props: { data: { kind: 'measures', measures: [{ measure: 'revenue', share: 'total' }] } } }] }] },
            { id: 's2', name: 'Trend', sections: [{ children: [{ id: 'b', children: [{ id: 'c', props: { data: { kind: 'dataset', datasetId: 'ds_1' } } }] }] }] },
        ] };
        expect(screensUsingMeasure(def, 'revenue')).toEqual(['Sales']);
        expect(screensUsingMeasure(def, 'margin')).toEqual([]);
        expect(screensUsingDataset(def, 'ds_1')).toEqual(['Trend']);
        expect(screensUsingCalendar(def, ['ds_1'])).toEqual(['Trend']);
    });

    it('a rule the form cannot show is read-only, and a rename keeps the whole rule', () => {
        const latest = { id: 'msr_2', key: 'latest', table: 'orders', agg: { fn: 'last', field: 'amount', orderBy: 'ordered_on', per: ['status'] } };
        const byExpr = { id: 'msr_3', key: 'net', table: 'orders', agg: { fn: 'sum', expr: 'amount * 0.79' } };
        expect(formCanExpress(latest, MODEL)).toBe(false);
        expect(formCanExpress(byExpr, MODEL)).toBe(false);
        expect(formCanExpress({ key: 'r', table: 'orders', agg: { fn: 'sum', field: 'customer.credit' } }, MODEL)).toBe(false);
        expect(formCanExpress({ key: 'r', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on' }, MODEL)).toBe(true);
        expect(measureFromDraft({ ...draftOf(latest, MODEL), name: 'Latest' }, latest, MODEL).agg).toEqual(latest.agg);
        expect(measureFromDraft({ ...draftOf(byExpr, MODEL), name: 'Net' }, byExpr, MODEL).agg).toEqual(byExpr.agg);
    });

    it('names what reads a measure before it is removed: screens through a variant, actions, calculations', () => {
        const def = {
            screens: [{ id: 's2', name: 'Trend', sections: [{ children: [{ id: 'c', props: { data: { kind: 'dataset', datasetId: 'ds_1' } } }] }] }],
            actions: { refresh: { kind: 'sequence', name: 'Refresh totals', steps: [{ kind: 'query', source: { kind: 'measures', measures: ['revenue'] } }] }, other: { kind: 'navigate' } },
        };
        const model = { tables: [ORDERS], measures: [{ key: 'revenue' }, { key: 'margin', name: 'Margin', calc: 'revenue - cost' }] };
        expect(measureReaders(def, model, 'revenue', [{ id: 'ds_1', name: 'Revenue YTD' }])).toEqual({
            screens: ['Trend'], actions: ['Refresh totals'], calcs: ['Margin'], variants: [{ id: 'ds_1', name: 'Revenue YTD' }],
        });
    });
});

describe('variantModel', () => {
    it('makes the entries the server reads, and says them in plain words', () => {
        const d = emptyVariant('ordered_on');
        expect(variantEntry('revenue', d)).toEqual({ measure: 'revenue', variant: { compare: 'previousYear', as: 'changePct' } });
        const ytd = variantEntry('revenue', { ...d, accumulate: 'rolling12', compare: 'none' });
        expect(ytd).toEqual({ measure: 'revenue', variant: { accumulate: { rolling: { n: 12, level: 'month' } } } });
        expect(variantText(ytd, t)).toBe('The last 12 months');
        expect(variantEntry('revenue', { ...d, compare: 'share' })).toEqual({ measure: 'revenue', share: 'total' });
        expect(variantEntry('revenue', { ...d, compare: 'none' })).toBeNull();
        expect(variantText({ measure: 'r', variant: { accumulate: 'ytd', compare: 'previousYear', as: 'change' } }, t)).toBe('From the start of the year, change from a year earlier');
    });

    it('finds the saved variants of one measure', () => {
        const datasets = [
            { id: 'a', descriptor: { kind: 'measures', measures: [{ measure: 'revenue', share: 'total' }] } },
            { id: 'b', descriptor: { kind: 'measures', measures: ['revenue'] } },
            { id: 'c', descriptor: { kind: 'aggregate' } },
        ];
        expect(variantsOf(datasets, 'revenue').map((v) => v.id)).toEqual(['a']);
    });

    it('reads a saved variant back into its form, and leaves one it cannot show alone', () => {
        const d = { ...emptyVariant('ordered_on'), name: 'YTD', accumulate: 'ytd' as const, compare: 'previousYear' as const, show: 'change' as const };
        const entry = { measure: 'revenue', variant: { accumulate: 'ytd', compare: 'previousYear', as: 'change' } };
        expect(variantEntry('revenue', d)).toEqual(entry);
        expect(variantDraftOf({ id: 'x', name: 'YTD', descriptor: variantDescriptor(entry, 'ordered_on'), entry })).toEqual(d);
        const running = { measure: 'revenue', variant: { accumulate: 'running' } };
        expect(variantDraftOf({ id: 'y', descriptor: variantDescriptor(running, 'ordered_on'), entry: running })).toBeNull();
    });
});

describe('the calendar form', () => {
    it('saves only what is set, and checks the zone and the years', () => {
        const d = calendarDraftOf({ calendar: { timeZone: 'UTC', fiscalYearStartMonth: 4, firstYear: 2020 } }, 'Europe/Amsterdam');
        expect(d).toEqual({ timeZone: 'UTC', fiscalYearStartMonth: 4, weekStart: 'monday', firstYear: '2020', lastYear: '' });
        expect(calendarFromDraft(d)).toEqual({ timeZone: 'UTC', fiscalYearStartMonth: 4, firstYear: 2020 });
        expect(calendarProblems({ ...d, timeZone: 'Mars/Base' })).toEqual(['zone']);
        expect(calendarProblems({ ...d, lastYear: '2019' })).toEqual(['order']);
        expect(calendarProblems({ ...d, lastYear: '20x' })).toEqual(['year']);
        expect(calendarDraftOf({ tables: [] }, 'Europe/Amsterdam').timeZone).toBe('Europe/Amsterdam');
        expect(withCalendar({ tables: [], calendar: { timeZone: 'UTC' } }, null)).toEqual({ tables: [] });
        // A new calendar starts in the zone the app counts its days in now, as the builder's does.
        expect(appZone({ format: { timeZone: 'America/New_York' } })).toBe('America/New_York');
        expect(appZone({})).toBe('Europe/Amsterdam');
    });

    it('a fiscal year that starts in October has its last quarter in July to September', () => {
        expect(fiscalQuarters(10, 'en').map((q) => `${q.from}-${q.to}`)).toEqual(['October-December', 'January-March', 'April-June', 'July-September']);
    });
});
