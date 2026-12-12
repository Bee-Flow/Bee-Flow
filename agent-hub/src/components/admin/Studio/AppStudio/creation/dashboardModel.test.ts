import { describe, expect, it } from 'vitest';
import { collectIds } from '../state/definitionOps';
import { dashboardFields, displayExpansions } from '@shared/appDefinition/dashboard.mjs';
import { addDashboard, chooseMetrics, dashboardGroups, defaultDashboard, type DashboardSource } from './dashboardModel';

const table: DashboardSource = {
    id: 'tbl_odo001', name: 'Invoices', fields: [
        { key: 'name', type: 'text' }, { key: 'date', type: 'date' }, { key: 'metadata', type: 'json' },
        { key: 'status', type: 'select' }, { key: 'amount', type: 'number' }, { key: 'contract', type: 'file' },
    ],
};
const start = { id: 'scr_home1', name: 'Home', sections: [{ id: 'sec_home1', children: [] }], visibleToRoles: ['finance'] };

describe('addDashboard', () => {
    it('uses the single relation label as a dimension, without adding unauthorised or ambiguous lookups', () => {
        const account = { id: 'tbl_acct01', fields: [{ key: 'name', type: 'text' }] };
        const relation = { table: account.id, displayField: 'name' };
        const link = { type: 'relation', key: 'company', relation };
        const fields = dashboardFields([link, { ...link, key: 'staff', relation: { ...relation, many: true } }], [account]);
        const source = { ...table, fields };
        expect(defaultDashboard(source).groupBy).toBe('company');
        expect(dashboardGroups(source, ['revenue'])).toEqual([]);
        expect(displayExpansions(fields, ['company', 'staff'])).toEqual({ expand: [{ field: 'company' }] });
        expect(displayExpansions([...fields, { key: 'company_record' }], ['company'])).toEqual({});
        const links = Array.from({ length: 8 }, (_, i) => ({ key: 'link' + i, labelKey: 'name' }));
        expect(displayExpansions(links, links.map((x) => x.key)).expand).toHaveLength(5);
    });

    it('makes a grouped report from up to three saved measures and never includes individual records', () => {
        const report = { ...table, metrics: ['revenue', 'count', 'volume', 'cost'].map((key) => ({ key })) };
        const spec = defaultDashboard(report);
        expect(spec).toEqual({ groupBy: 'status', measures: ['revenue', 'count', 'volume'] });
        const screen = addDashboard({ screens: [start] }, report, 'Forecast', spec)?.def.screens?.[0];
        const nodes = screen?.sections?.[0].children;
        expect(nodes?.map((node) => node.type)).toEqual(['page_header', 'stat', 'stat', 'stat', 'chart', 'data_grid']);
        expect(nodes?.at(-1)?.props?.source).toMatchObject({ kind: 'measures', measures: spec.measures, by: [{ field: 'status' }] });
        expect(nodes?.at(-1)?.props?.source).not.toBe(nodes?.at(-2)?.props?.source);
        expect(JSON.stringify(nodes)).not.toContain('records"');
        expect(addDashboard({}, report, 'Unused', { ...spec, measures: [] })).toBeNull();
    });

    it('unsets a monthly chart if a yearly measure is added', () => {
        const report = { ...table, metrics: [{ key: 'income' }, { key: 'annual', grain: 'year' }] };
        const keys = ['income', 'annual'];
        expect(dashboardGroups(report, keys).map((field) => field.key)).toEqual(['name', 'status']);
        expect(chooseMetrics(report, { groupBy: 'date', chart: 'area' }, keys)).toStrictEqual({ measures: keys, groupBy: undefined, chart: undefined });
        expect(chooseMetrics(report, { groupBy: 'status', chart: 'bars' }, keys)).toStrictEqual({ measures: keys });
    });

    it('reuses an empty Home atomically, retaining role gates and giving each component its own id', () => {
        const app = { screens: [start], homeScreenId: start.id };
        const spec = defaultDashboard(table);
        expect(spec).toEqual({ value: 'amount', groupBy: 'status', columns: ['name', 'date', 'status', 'amount'] });
        const made = addDashboard(app, table, 'Accounts', { ...spec, currency: 'EUR' });
        expect(made?.screenId).toBe(start.id);
        expect(made?.def.screens).toHaveLength(1);
        const first = made?.def.screens?.[0];
        expect(first?.visibleToRoles).toEqual(['finance']);
        expect(first?.kind).toBe('dashboard');
        expect(first?.sections?.[0].children?.map((node) => node.type)).toEqual(['page_header', 'stat', 'stat', 'stat', 'chart', 'data_grid']);
        expect(collectIds(made?.def).size).toBe(8);
        expect(start.sections[0].children).toEqual([]);
        expect(start.name).toBe('Home');
    });

    it('keeps the selected format across tiles, chart and rows and the heading local to the new screen', () => {
        const theme = { primary: '#008877' };
        const made = addDashboard({ theme, screens: [start] }, table, 'Forecast', {
            ...defaultDashboard(table), heading: 'spotlight', layout: 'stacked', groupBy: 'date', chart: 'line', currency: 'GBP',
        });
        const children = made?.def.screens?.[0].sections?.[0].children;
        const amount = { formatOptions: { currency: 'GBP', decimals: 2 } };
        expect(made?.def.theme).toEqual(theme);
        expect(children?.[0].props?.look).toBe('spotlight');
        expect(children?.[1].props).toMatchObject(amount);
        expect(children?.[2].props?.formatOptions).toBeUndefined();
        expect(children?.[4]).toMatchObject({ style: { span: 12 }, props: { chartType: 'line', xType: 'time', ...amount } });
        expect(children?.[5]).toMatchObject({ style: { span: 12 }, props: { columns: expect.arrayContaining([
            expect.objectContaining({ key: 'amount', format: 'currency', ...amount }),
        ]) } });
    });

    it('leaves a code screen called Home intact, even if it has no catalog components', () => {
        const code = { ...start, kind: 'code' };
        const made = addDashboard({ screens: [code] }, table, 'Rows', { columns: ['amount'] });
        expect(made?.def.screens?.[0]).toBe(code);
        expect(made?.def.screens).toHaveLength(2);
    });

    it('adds beside a named screen without touching that screen or adding a chart for ungrouped data', () => {
        const original = { ...start, name: 'Queue' };
        const made = addDashboard({ screens: [original] }, table, 'Activity', { columns: ['name'] });
        expect(made?.def.screens?.[0]).toBe(original);
        expect(made?.def.screens?.[1].id).toBe(made?.screenId);
        const children = made?.def.screens?.[1].sections?.[0].children;
        expect(children?.map((node) => node.type)).toEqual(['page_header', 'stat', 'data_grid']);
        expect(children?.[2].props?.columns).toMatchObject([{ key: 'name' }]);
        expect(children?.[2].props?.source).toMatchObject({ fields: ['name'] });
    });

    it('does not silently substitute different fields or invent a title', () => {
        const spec = { columns: ['name'] };
        expect(addDashboard({}, table, ' ', spec)).toBeNull();
        expect(addDashboard({}, table, 'Activity', { ...spec, value: 'removed' })).toBeNull();
        expect(addDashboard({}, table, 'Activity', { ...spec, columns: [] })).toBeNull();
    });
});
