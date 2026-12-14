import { describe, it, expect, beforeEach } from 'vitest';
import { collectDataBindings } from './AppDataScope';
import { getUiSnapshot, resetUiStateForTests, setDrill, setReportFilter, clearReportFilter, replaceReportFilters, definitionReadsUi } from './uiState';

const measures = (extra: Record<string, unknown> = {}) => ({ kind: 'measures', measures: ['revenue'], ...extra });
const DEF = {
    homeScreenId: 's1',
    screens: [{ id: 's1', name: 'Sales', sections: [{ id: 'sec1', children: [
        { id: 'cmp_tile01', type: 'stat', props: { value: measures() } },
        { id: 'cmp_tile02', type: 'stat', props: { value: measures() } },
    ] }] }],
};

describe('collectDataBindings in a report', () => {
    it('two visuals reading the same measures are two entries, so each can follow the screen\'s filters except its own', () => {
        const found = collectDataBindings(DEF, 's1');
        expect(found).toHaveLength(2);
        expect(found[0].cacheKey).not.toBe(found[1].cacheKey);
        expect(found[0].cacheKey).toContain('@cmp_tile01');
    });

    it('a binding outside a node keeps the key it always had', () => {
        const def = { homeScreenId: 's1', screens: [{ id: 's1', sections: [{ id: 'sec1', children: [{ id: 'cmp_x', type: 'text', props: { value: { kind: 'static', value: 'x' } } }] }] }] };
        expect(collectDataBindings(def, 's1')).toHaveLength(0);
    });
});

describe('the report state of the ui root', () => {
    beforeEach(() => { resetUiStateForTests(); });

    it('keeps a filter per screen, replaces it by key, and takes it away', () => {
        const f = { key: 'bar:region', name: 'Region', source: 'bar', value: 'North', context: [{ path: 'region', op: 'eq', value: 'North' }] };
        setReportFilter('s1', f);
        const first = getUiSnapshot();
        setReportFilter('s1', { ...f });
        expect(getUiSnapshot()).toBe(first); // the same filter again changes nothing, and renders nothing
        setReportFilter('s1', { ...f, value: 'South' });
        expect(getUiSnapshot().filters.s1['bar:region'].value).toBe('South');
        clearReportFilter('s1', 'bar:region');
        expect(getUiSnapshot().filters.s1).toEqual({});
        replaceReportFilters('s2', { 'bar:region': f });
        expect(getUiSnapshot().filters.s2['bar:region']).toBe(f);
    });

    it('keeps the values a chart passed in its drill, and forgets them at the top', () => {
        setDrill('cmp_c1', ['2026']);
        expect(getUiSnapshot().drill.cmp_c1).toEqual(['2026']);
        setDrill('cmp_c1', []);
        expect(getUiSnapshot().drill).toEqual({});
    });

    it('a definition with a screen filter bar, a drill or a drill target is read by the ui root, without a formula naming it', () => {
        expect(definitionReadsUi({ a: 1 })).toBe(false);
        expect(definitionReadsUi({ type: 'chart', props: { source: measures({ by: [{ field: 'region' }] }) } })).toBe(true);
        expect(definitionReadsUi({ type: 'chart', props: { source: { kind: 'aggregate' } } })).toBe(false);
        expect(definitionReadsUi({ props: { target: 'screen' } })).toBe(true);
        expect(definitionReadsUi({ props: { drill: [{ date: 'x', level: 'year' }] } })).toBe(true);
        expect(definitionReadsUi({ props: { drillTarget: 'scr_x' } })).toBe(true);
        expect(definitionReadsUi({ props: { interactions: [{ target: 'a', mode: 'none' }] } })).toBe(true);
    });
});
