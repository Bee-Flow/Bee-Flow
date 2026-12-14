// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { dataCacheKey, effectiveMeasures } from './resolveBinding';
import { filteredByNotes, registerNodeOwners, reportBinding } from './reportOwners';
import type { DataBinding } from './resolveBinding.types';

const source: DataBinding = { kind: 'measures', measures: ['revenue'], by: [{ date: 'ordered_on', level: 'month' }] };
const tile: DataBinding = { kind: 'measures', measures: ['revenue'] };
const chart = { id: 'cmp_chart1', type: 'chart', props: { source, drill: [{ date: 'ordered_on', level: 'year' }, { date: 'ordered_on', level: 'month' }] } };
const other = { id: 'cmp_tile01', type: 'stat', props: { value: tile } };
registerNodeOwners(chart);
registerNodeOwners(other);

const filters = {
    'bar:region': { key: 'bar:region', name: 'Region', source: 'cmp_bar', value: ['North'], context: [{ name: 'Region', path: 'customer.region', op: 'eq', value: 'North' }] },
    'xf:cmp_chart1': { key: 'xf:cmp_chart1', name: 'Year', source: 'cmp_chart1', value: '2026', context: [{ name: 'Year', date: 'ordered_on', level: 'year', value: '2026' }] },
};
const scope = (ui: Record<string, unknown>) => ({ screen: { id: 'scr_main' }, ui: { tabs: {}, modals: {}, selection: {}, filters: {}, drill: {}, ...ui } });

describe('reportBinding: what a visual reads of the screen', () => {
    it('a binding the screen has no filters for is the binding it was: same object, same key', () => {
        expect(reportBinding(tile, scope({}))).toBe(tile);
        expect(reportBinding(tile, null)).toBe(tile);
        expect(dataCacheKey(effectiveMeasures(tile, scope({})) as DataBinding)).toBe(dataCacheKey(tile));
    });

    it('a tile follows every filter; a chart follows all but its own click', () => {
        const ui = { filters: { scr_main: filters } };
        expect(reportBinding(tile, scope(ui)).context).toHaveLength(2);
        expect(reportBinding(source, scope(ui)).context).toEqual(filters['bar:region'].context);
    });

    it('the filters of another screen are not this screen\'s', () => {
        expect(reportBinding(tile, { screen: { id: 'scr_other' }, ui: { filters: { scr_main: filters } } })).toBe(tile);
    });

    it('another filter, another query: the key moves with the filter, so a changed filter is fetched', () => {
        const north = { 'bar:region': filters['bar:region'] };
        const south = { 'bar:region': { ...filters['bar:region'], context: [{ name: 'Region', path: 'customer.region', op: 'eq', value: 'South' }] } };
        const a = dataCacheKey(effectiveMeasures(tile, scope({ filters: { scr_main: north } })) as DataBinding);
        const b = dataCacheKey(effectiveMeasures(tile, scope({ filters: { scr_main: south } })) as DataBinding);
        expect(a).not.toBe(b);
        expect(a).not.toBe(dataCacheKey(tile));
    });

    it('a drilled chart reads the level it stands on, with the values it passed as its filters', () => {
        const top = reportBinding(source, scope({})) as DataBinding;
        expect(top.by).toEqual([{ date: 'ordered_on', level: 'year', as: 'ordered_on_month' }]);
        const month = reportBinding(source, scope({ drill: { cmp_chart1: ['2026'] } })) as DataBinding;
        expect(month.by).toEqual([{ date: 'ordered_on', level: 'month', as: 'ordered_on_month' }]);
        expect(month.context).toEqual([{ name: 'ordered_on', date: 'ordered_on', level: 'year', value: '2026' }]);
    });

    it('says what else filters a visual, besides the bar', () => {
        const ui = { filters: { scr_main: filters } };
        expect(filteredByNotes(tile, scope(ui))).toEqual(['Year: 2026']);
        expect(filteredByNotes(source, scope(ui))).toEqual([]);
    });
});
