import { describe, expect, it } from 'vitest';
import { addDashboard } from '../creation/dashboardModel';
import type { AppNode } from './appDefinition';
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
