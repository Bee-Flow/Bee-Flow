import { describe, expect, it } from 'vitest';
import { addDashboard } from '../creation/dashboardModel';
import type { AppNode } from './appDefinition';
import { editableFilters, filterLayout, updateDashboardFilters } from './dashboardFilters';
import { dashboardSettings, labelledSource, styleDashboard } from './dashboardSettings';

const relation = { table: 'tbl_cust01', displayField: 'title' };
const accounts = { id: relation.table, key: 'accounts', fields: [{ key: 'title', type: 'text' }] };
const invoices = {
    id: 'tbl_bill01', key: 'invoices', name: 'Invoices',
    fields: [{ key: 'company', type: 'relation', relation }, { key: 'vat', type: 'number' }, { key: 'region', type: 'text' }],
};

function makeDashboard() {
    const screen = { id: 'scr_home1', name: 'Home', sections: [{ id: 'sec_home1', children: [] }], visibleToRoles: ['finance'] };
    const made = addDashboard({ screens: [screen] }, invoices, 'Bills', {
        columns: ['company', 'vat'], value: 'vat', currency: 'EUR', groupBy: 'region',
    });
    if (!made) throw Error('Could not generate test dashboard');
    const settings = dashboardSettings(made.def.screens?.[0]);
    if (!settings) throw Error('Missing layout controls');
    return { definition: made.def, ...settings };
}

describe('dashboard inspector', () => {
    it('can change appearance while retaining permissions, data, captions and the original for undo', () => {
        const { parts, definition, spec } = makeDashboard();
        expect(spec).toEqual({ chart: 'bars', layout: 'split', heading: 'split', framing: 'panels' });
        const before = structuredClone(definition);
        const next = styleDashboard(definition, parts, { layout: 'stacked', chart: 'columns', heading: 'banner', framing: 'plain' });
        const screen = next.screens?.[0];
        expect(screen?.visibleToRoles).toEqual(['finance']);
        expect(dashboardSettings(screen)).toMatchObject({
            spec: { chart: 'columns', layout: 'stacked', heading: 'banner', framing: 'plain' },
            parts: {
                chart: { style: { span: 12 }, props: { source: parts.chart.props?.source, title: parts.chart.props?.title } },
                grid: { style: { span: 12 }, props: { ...parts.grid.props, framed: false } },
            },
        });
        expect(definition).toEqual(before);
    });

    it('does not guess which components to move on a custom dashboard', () => {
        const { parts } = makeDashboard();
        const children = [parts.header, parts.chart, parts.chart, parts.grid];
        expect(dashboardSettings({ id: 'one', kind: 'dashboard', sections: [{ children }] })).toBeNull();
    });

    it('only offers the declared label for visible local relationships, never overwriting an expansion', () => {
        const { grid } = makeDashboard().parts;
        const tables = [invoices, accounts];
        const source = labelledSource(grid, tables);
        expect(source).toMatchObject({ expand: [{ field: 'company' }], fields: ['company', 'vat'], limit: 50 });
        expect(labelledSource(grid, [invoices])).toBeNull();
        const linked: AppNode = { ...grid, props: { ...grid.props, source } };
        expect(labelledSource(linked, tables)).toBeNull();
    });
});

function settingsFor(definition: Parameters<typeof styleDashboard>[0], measures: unknown[] = []) {
    const layout = filterLayout(definition.screens?.[0]);
    return layout ? editableFilters(layout, [invoices], measures) : null;
}

describe('editing a generated dashboard', () => {
    it('adds and removes a filter bar without overwriting the chart or an access gate', () => {
        const { parts, definition } = makeDashboard();
        const state = settingsFor(definition)!;
        const next = updateDashboardFilters(definition, state, { filters: ['region'] });
        const screen = next.screens?.[0];
        expect(screen?.visibleToRoles).toEqual(['finance']);
        expect(screen?.sections?.[0].children?.[1].type).toBe('filter_bar');
        expect(dashboardSettings(screen)?.parts.chart.id).toBe(parts.chart.id);
        const edited = settingsFor(next)!;
        const expression = edited.layout.bar?.props?.fields;
        expect(expression).toMatchObject([{ type: 'search', path: 'region' }]);
        for (const visual of edited.layout.visuals) {
            expect(visual.binding.filter).toMatchObject([{ field: 'region', op: 'contains' }]);
        }
        const original = updateDashboardFilters(next, edited, { filters: [] });
        expect(original).toEqual(definition);
        expect(updateDashboardFilters(definition, state, { filters: ['vat'] })).toBe(definition);
    });

    it('declines a hand-authored filter or a custom filter bar', () => {
        const { definition, parts } = makeDashboard();
        const original = structuredClone(definition);
        const state = settingsFor(definition)!;
        const added = updateDashboardFilters(definition, state, { filters: ['region'] });
        const bar = added.screens![0].sections![0].children![1];
        bar.visibleToRoles = ['management'];
        expect(settingsFor(added)).toBeNull();
        delete bar.visibleToRoles;
        bar.props = { ...bar.props, fields: [{ type: 'search', name: 'handmade' }] };
        expect(settingsFor(added)).toBeNull();
        expect(definition).toEqual(original);
        parts.grid.props!.source = { ...Object(parts.grid.props?.source), filter: [{ field: 'region', op: 'eq', value: 'North' }] };
        expect(settingsFor(definition)).toBeNull();
    });

    it('allows a new drill level only for the available measures and the existing breakdown', () => {
        const measures = [{ key: 'amount', table: invoices.key }];
        const table = { ...invoices, fields: [...invoices.fields, { key: 'day', type: 'date' }] };
        const made = addDashboard({}, { ...table, metrics: measures }, 'VAT', { groupBy: 'region', measures: ['amount'] })!;
        const layout = filterLayout(made.def.screens?.[0])!;
        expect(editableFilters(layout, [table])).toBeNull();
        const state = editableFilters(layout, [table], measures)!;
        const next = updateDashboardFilters(made.def, state, { filters: ['day'], drillBy: 'day', relativePeriod: true });
        const settings = editableFilters(filterLayout(next.screens?.[0])!, [table], measures)!;
        expect(settings.spec).toMatchObject({ filters: ['day'], drillBy: 'day', relativePeriod: true });
        expect(settings.layout.chart?.props?.drill).toMatchObject([{ path: 'region' }, { date: 'day', level: 'month' }]);
        const reset = updateDashboardFilters(next, settings, { filters: [] });
        expect(filterLayout(reset.screens?.[0])?.bar).toBeUndefined();
    });
});
