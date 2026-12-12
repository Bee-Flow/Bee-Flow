// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
    appliedNotes, barKey, byAlias, clauseForBy, contextFor, drillDepth, drillLevels, drilledBinding, filterFromField, withContext, type ReportFilter,
} from './reportClauses';

const filter = (name: string, source: string, context: Record<string, unknown>[], extra: Partial<ReportFilter> = {}): ReportFilter => ({ key: name, name, source, value: 'x', context, ...extra });

describe('contextFor: the filters of a screen that apply to one visual', () => {
    const region = filter('bar:region', 'bar1', [{ path: 'customer.region', op: 'eq', value: 'North' }]);
    const click = filter('xf:chart1', 'chart1', [{ path: 'status', op: 'eq', value: 'paid' }], { skip: ['tile2'] });

    it('every visual follows the bar; a chart does not follow its own click; a visual the source leaves out does not either', () => {
        const all = { 'xf:chart1': click, 'bar:region': region };
        expect(contextFor(all, 'tile1')).toHaveLength(2);
        expect(contextFor(all, 'chart1')).toEqual(region.context);
        expect(contextFor(all, 'tile2')).toEqual(region.context);
    });

    it('is sorted by key, so the same filters make the same query whatever the order they were set in', () => {
        expect(contextFor({ 'xf:chart1': click, 'bar:region': region }, null)).toEqual(contextFor({ 'bar:region': region, 'xf:chart1': click }, null));
        expect(contextFor({ b: filter('b', 's', [{ n: 2 }]), a: filter('a', 's', [{ n: 1 }]) }, null)).toEqual([{ n: 1 }, { n: 2 }]);
    });

    it('nothing in, nothing out', () => {
        expect(contextFor(undefined, 'x')).toEqual([]);
        expect(contextFor({}, 'x')).toEqual([]);
    });
});

describe('what a bar or a period stands for', () => {
    it('names the column the server gives a split', () => {
        expect(byAlias({ path: 'customer.region' })).toBe('customer_region');
        expect(byAlias({ date: 'ordered_on', level: 'month' })).toBe('ordered_on_month');
        expect(byAlias({ date: 'ordered_on', level: 'month', as: 'm' })).toBe('m');
    });

    it('turns a clicked value into a filter: a period for a date, equality for a field, empty for no value', () => {
        expect(clauseForBy({ date: 'ordered_on', level: 'month' }, '2026-03', 'Month')).toEqual({ name: 'Month', date: 'ordered_on', level: 'month', value: '2026-03' });
        expect(clauseForBy({ path: 'status' }, 'paid', 'Status')).toEqual({ name: 'Status', path: 'status', op: 'eq', value: 'paid' });
        expect(clauseForBy({ path: 'status' }, null, 'Status')).toEqual({ name: 'Status', path: 'status', op: 'isNull' });
        expect(clauseForBy({ date: 'ordered_on', level: 'month' }, null, 'Month')).toBeNull();
    });
});

describe('drill: a chart on the level it stands on', () => {
    const levels = drillLevels([{ date: 'ordered_on', level: 'year' }, { date: 'ordered_on', level: 'month' }, { date: 'ordered_on', level: 'day' }]);
    const binding: Record<string, unknown> = { kind: 'measures', measures: ['revenue'], by: [{ date: 'ordered_on', level: 'month' }] };

    it('needs two levels at least', () => {
        expect(drillLevels([{ date: 'a', level: 'year' }])).toEqual([]);
        expect(drillLevels('year')).toEqual([]);
        expect(levels).toHaveLength(3);
    });

    it('starts on the first level and keeps the column name of the chart\'s own split, so its axis keeps reading it', () => {
        const top = drilledBinding(binding, levels, []);
        expect(top.by).toEqual([{ date: 'ordered_on', level: 'year', as: 'ordered_on_month' }]);
        expect(top.context).toBeUndefined();
    });

    it('goes down a level with the values passed as filters of this chart alone', () => {
        const month = drilledBinding(binding, levels, ['2026'], ['Year']);
        expect(month.by).toEqual([{ date: 'ordered_on', level: 'month', as: 'ordered_on_month' }]);
        expect(month.context).toEqual([{ name: 'Year', date: 'ordered_on', level: 'year', value: '2026' }]);
        const day = drilledBinding(binding, levels, ['2026', '2026-03']);
        expect(day.by).toEqual([{ date: 'ordered_on', level: 'day', as: 'ordered_on_month' }]);
        expect(day.context).toHaveLength(2);
    });

    it('never goes past its last level', () => {
        expect(drillDepth(levels, ['a', 'b', 'c', 'd'])).toBe(2);
        expect(drillDepth(levels, undefined)).toBe(0);
    });

    it('keeps the filters it already had', () => {
        const withOwn = drilledBinding({ ...binding, context: [{ n: 1 }] }, levels, ['2026']);
        expect(withOwn.context).toEqual([{ n: 1 }, { name: 'ordered_on', date: 'ordered_on', level: 'year', value: '2026' }]);
    });
});

describe('withContext and appliedNotes', () => {
    it('adds nothing when there is nothing: the binding keeps its key', () => {
        const b: Record<string, unknown> = { kind: 'measures', measures: ['revenue'] };
        expect(withContext(b, [])).toBe(b);
        expect(withContext(b, [{ path: 'status', op: 'eq', value: 'paid' }]).context).toEqual([{ path: 'status', op: 'eq', value: 'paid' }]);
    });

    it('lists what else filters a visual, besides the bar: clicks on other charts and a drill-through, not its own', () => {
        const filters = {
            'bar:region': filter('bar:region', 'bar1', []),
            'xf:chart1': filter('xf:chart1', 'chart1', [], { name: 'Region', value: 'South' }),
            'dt:chart2': filter('dt:chart2', 'dt:chart2', [], { name: 'Month', value: 'March 2026' }),
        };
        expect(appliedNotes(filters, 'tile1')).toEqual(['Month: March 2026', 'Region: South']);
        expect(appliedNotes(filters, 'chart1')).toEqual(['Month: March 2026']);
        expect(appliedNotes(undefined, 'tile1')).toEqual([]);
    });
});

describe('filterFromField: a control of the filter bar as a filter of the screen', () => {
    const f = (type: string, path: string | null = 'ordered_on') => ({ name: 'when', label: 'When', type, path });

    it('a control without a field filters nothing of a report', () => {
        expect(filterFromField(f('select', null), 'open', 'bar1')).toBeNull();
        expect(filterFromField(f('search'), 'x', 'bar1')).toBeNull();
    });

    it('a range of days keeps an open end open', () => {
        expect(filterFromField(f('dateRange'), { from: '2026-02-01' }, 'bar1')?.context).toEqual([{ name: 'When', path: 'ordered_on', op: 'between', from: '2026-02-01' }]);
        expect(filterFromField(f('dateRange'), {}, 'bar1')).toBeNull();
    });

    it('a period is one of the known words only', () => {
        expect(filterFromField(f('relativeDate'), 'last30Days', 'bar1')?.context).toEqual([{ name: 'When', path: 'ordered_on', relative: 'last30Days' }]);
        expect(filterFromField(f('relativeDate'), 'drop table', 'bar1')).toBeNull();
    });

    it('values of a field: one value is equality, several are a list, none is no filter', () => {
        const dim = { name: 'region', label: 'Region', type: 'dimension', path: 'customer.region' };
        expect(filterFromField(dim, ['North'], 'bar1')?.context).toEqual([{ name: 'Region', path: 'customer.region', op: 'eq', value: 'North' }]);
        expect(filterFromField(dim, ['North', 'South'], 'bar1')?.context).toEqual([{ name: 'Region', path: 'customer.region', op: 'in', value: ['North', 'South'] }]);
        expect(filterFromField(dim, [], 'bar1')).toBeNull();
        expect(filterFromField(dim, ['North'], 'bar1')?.key).toBe(barKey('region'));
    });

    it('select, toggle and date of the older kinds filter by a field when they name one', () => {
        expect(filterFromField(f('select', 'status'), 'open', 'bar1')?.context).toEqual([{ name: 'When', path: 'status', op: 'eq', value: 'open' }]);
        expect(filterFromField(f('toggle', 'paid'), true, 'bar1')?.context).toEqual([{ name: 'When', path: 'paid', op: 'eq', value: true }]);
        expect(filterFromField(f('toggle', 'paid'), false, 'bar1')).toBeNull();
        expect(filterFromField(f('date'), '2026-02-03', 'bar1')?.context).toEqual([{ name: 'When', path: 'ordered_on', op: 'between', from: '2026-02-03', to: '2026-02-03' }]);
    });
});
