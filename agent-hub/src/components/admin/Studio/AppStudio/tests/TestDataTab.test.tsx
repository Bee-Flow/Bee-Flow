import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import TestDataTab from './TestDataTab';
import { readAttrs, attrsText } from './PersonasPanel';
import type { Persona, TestData, TestDataApi, TestRow } from './testDataApi';
import { cellText, cellValue } from './testDataApi';

/**
 * The test data tab: a table's rows in a grid, edge rows proposed and kept only when saved, and
 * the personas with a role or through their groups. The api is handed in.
 */

const DATA = (over: Partial<TestData> = {}): TestData => ({
    set: 'default', sets: ['default'], rows: 1, maxRows: 20000,
    tables: [{
        id: 'tbl_orders', key: 'orders', name: 'Orders',
        fields: [{ key: 'customer', name: 'Customer', type: 'text' }, { key: 'status', name: 'Status', type: 'select', options: ['open', 'approved'] }, { key: 'total', name: 'Total', type: 'computed' }],
        rows: [{ $key: 'o1', customer: 'Anna', status: 'open' }],
    }],
    personas: [], roles: [{ key: 'sales', name: 'Sales' }, { key: 'app', name: '', everyone: true }],
    ...over,
});

function fakeApi(initial = DATA()) {
    let data = initial;
    const api = {
        read: vi.fn(async () => data),
        write: vi.fn(async (_app: string, body: { tables?: Record<string, TestRow[]>; personas?: Persona[] }) => {
            data = {
                ...data,
                tables: data.tables.map((t) => (body.tables?.[t.id] ? { ...t, rows: body.tables[t.id] } : t)),
                ...(body.personas ? { personas: body.personas } : {}),
            };
            return data;
        }),
        groups: vi.fn(async () => [{ id: 'grp_north', name: 'North office' }, { id: 'grp_south', name: 'South office' }]),
        propose: vi.fn(async () => ({ tables: [{ id: 'tbl_orders', name: 'Orders', edgeRows: [{ $key: 'edge1', customer: '', status: 'open' }, { $key: 'edge2', customer: 'Zoë', status: 'approved' }] }] })),
    };
    return api as TestDataApi & typeof api;
}

beforeEach(() => cleanup());

describe('TestDataTab', () => {
    it('shows a table\'s rows in a grid, without the fields the app fills itself, and says the real rows are never touched', async () => {
        renderWithClient(<TestDataTab appId="app1" api={fakeApi()} />);
        expect(await screen.findByText(/the real rows are never touched/)).toBeTruthy();
        const grid = screen.getByRole('table');
        expect(within(grid).getByText('Customer')).toBeTruthy();
        expect(within(grid).queryByText('Total')).toBeNull();
        expect((within(grid).getByLabelText('Customer') as HTMLInputElement).value).toBe('Anna');
        expect(screen.getByText('1 of 20000 rows')).toBeTruthy();
    });

    it('proposes edge rows, which stay unsaved until the person saves them', async () => {
        const api = fakeApi();
        renderWithClient(<TestDataTab appId="app1" api={api} />);
        await userEvent.click(await screen.findByRole('button', { name: 'Suggest edge rows' }));
        expect(await screen.findByText('Not saved yet')).toBeTruthy();
        expect(screen.getAllByLabelText('Row name')).toHaveLength(3);
        expect(api.write).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.write).toHaveBeenCalledTimes(1));
        expect(api.write.mock.calls[0][1].tables?.tbl_orders?.map((r: TestRow) => r.$key)).toEqual(['o1', 'edge1', 'edge2']);
        await waitFor(() => expect(screen.queryByText('Not saved yet')).toBeNull());
    });

    it('saves personas with a role, or through their groups, with the attributes a row rule reads', async () => {
        const api = fakeApi();
        renderWithClient(<TestDataTab appId="app1" api={api} />);
        await userEvent.click(await screen.findByRole('button', { name: /Personas/ }));
        await userEvent.click(screen.getByRole('button', { name: 'Add persona' }));
        const role = screen.getByLabelText('Role') as HTMLSelectElement;
        expect([...role.options].map((o) => o.text)).toEqual(['No role', 'Sales', 'Everyone who opens the app', 'Through its groups']);
        await userEvent.selectOptions(role, 'sales');
        await userEvent.type(screen.getByLabelText('Attributes'), 'region = North');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.write).toHaveBeenCalledTimes(1));
        expect(api.write.mock.calls[0][1].personas).toEqual([{ key: 'persona1', role: 'sales', attrs: { region: 'North' } }]);
    });

    it('puts a persona in groups by their names, and never shows a group id', async () => {
        const api = fakeApi(DATA({ personas: [{ key: 'gone', groups: ['grp_removed'] }] }));
        renderWithClient(<TestDataTab appId="app1" api={api} />);
        await userEvent.click(await screen.findByRole('button', { name: /Personas/ }));
        expect(await screen.findByText('A group that no longer exists')).toBeTruthy();
        expect(screen.queryByText(/grp_/)).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Remove A group that no longer exists' }));
        const add = await screen.findByLabelText('Add a group') as HTMLSelectElement;
        await waitFor(() => expect([...add.options].map((o) => o.text)).toEqual(['Add a group', 'North office', 'South office']));
        await userEvent.selectOptions(add, 'grp_north');
        expect(screen.getByText('North office')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.write).toHaveBeenCalledTimes(1));
        expect(api.write.mock.calls[0][1].personas).toEqual([{ key: 'gone', groups: ['grp_north'] }]);
    });

    it('writes a relation as the name of a row of the test data, and shows it back by that name', () => {
        const field = { key: 'order', name: 'Order', type: 'relation', relation: { table: 'tbl_orders' } };
        expect(cellValue(field, 'o1')).toEqual({ $ref: 'tbl_orders.o1' });
        expect(cellText({ $ref: 'tbl_orders.o1' })).toBe('o1');
        expect(cellValue(field, '')).toBeNull();
    });

    it('reads attributes back as the person typed them, one per line', () => {
        expect(readAttrs('region = North\nteams = a, b\n\nbad line')).toEqual({ region: 'North', teams: ['a', 'b'] });
        expect(attrsText({ region: 'North', teams: ['a', 'b'] })).toBe('region = North\nteams = a, b');
        expect(readAttrs('')).toBeUndefined();
    });
});
