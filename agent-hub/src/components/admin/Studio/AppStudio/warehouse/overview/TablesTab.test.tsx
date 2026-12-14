import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataGraph, ModelTableView } from '@/api/studioWarehouseModels';
import { renderWithClient } from '@/test/render';
import { EditorChromeContext } from '../../editor/EditorChromeContext';
import { LIST, modelApi, TABLE } from '../models/modelTables.testkit';
import { writeDraft } from '../query/recipeDraft';
import { fakeApi, VIEW } from '../warehouse.testkit';
import TablesTab from './TablesTab';

/**
 * The Tables tab of the Data area: one card per table with its kind, status, rows and what one row
 * is; a line for a link; the sources and loaded data folded away until F (or the toggle); one next
 * step; a card that opens its table; and three starts when the app has no tables.
 */

const GRAPH = (over: Partial<DataGraph> = {}): DataGraph => ({
    nodes: [
        { id: 'conn_orders', key: 'conn_orders', name: 'Orders', kind: 'source' },
        { id: 'tbl_raw001', key: 'contacts_raw', name: 'Contacts (raw)', kind: 'raw', rows: 1000 },
        { id: 'tbl_raw002', key: 'cities_raw', name: 'Cities (raw)', kind: 'raw', rows: 40 },
        { id: 'tbl_mod001', key: 'contacts', name: 'Contacts', kind: 'model', rows: 6 },
        { id: 'tbl_app001', key: 'customers', name: 'Customers', kind: 'app', rows: 3 },
    ],
    edges: [
        { from: 'conn_orders', to: 'tbl_raw001', kind: 'loads' },
        { from: 'tbl_raw001', to: 'tbl_mod001', kind: 'reads' },
        { from: 'tbl_mod001', to: 'tbl_app001', kind: 'links', field: 'customer' },
    ],
    screens: [],
    ...over,
});

/** Contacts says what one row is (its grain); Per city holds new rows for the owner. */
const CONTACTS = { ...TABLE(), grain: { fields: ['email'], label: 'contact' } } as ModelTableView;
const PER_CITY = TABLE({ id: 'tbl_mod002', key: 'per_city', name: 'Per city', from: { id: 'tbl_raw002', name: 'Cities (raw)' }, held: true, rows: 12 });

function setup({ graph = GRAPH(), tables = [CONTACTS], ask, onOpenAccess }: { graph?: DataGraph; tables?: ModelTableView[]; ask?: (text: string) => void; onOpenAccess?: () => void } = {}) {
    const api = modelApi(LIST({ tables }));
    api.graph.mockResolvedValue(graph);
    const onOpenDesigner = vi.fn();
    const activity = vi.fn(async () => ({ waiting: [], items: [], next: null, lastRunAt: null }));
    const ui = <TablesTab appId="app-1" warehouseOn api={api} runsApi={fakeApi(VIEW())} activityApi={{ activity }} onOpenDesigner={onOpenDesigner} onOpenAccess={onOpenAccess} />;
    renderWithClient(ask ? <EditorChromeContext.Provider value={{ askAi: ask }}>{ui}</EditorChromeContext.Provider> : ui);
    return { api, onOpenDesigner, activity };
}

const card = (name: string) => screen.getAllByTestId('table-card').find((c) => within(c).queryByText(name)) as HTMLElement;

beforeEach(() => sessionStorage.clear());

describe('TablesTab', () => {
    it('lets the keyboard follow a relationship, return to that table and keep typing when search switches the preview', async () => {
        const user = userEvent.setup();
        setup();
        await screen.findByTestId('tables-map');
        const details = (name: string) => within(card(name)).getByRole('button', { name: 'Details for ' + name });
        const panel = () => screen.getByRole('complementary', { name: 'Table details' });
        details('Customers').focus();
        await user.keyboard('{Enter}');
        expect(within(panel()).getByRole('heading', { name: 'Customers' })).toHaveFocus();
        await user.click(within(panel()).getByRole('button', { name: /Contacts/ }));
        expect(within(panel()).getByRole('heading', { name: 'Contacts' })).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('complementary', { name: 'Table details' })).toBeNull();
        expect(details('Contacts')).toHaveFocus();
        await user.keyboard('{Enter}');
        const search = screen.getByLabelText('Find a table or field');
        await user.type(search, 'Customers');
        expect(search).toHaveFocus();
        expect(within(panel()).getByRole('heading', { name: 'Customers' })).toBeInTheDocument();
        await user.click(within(panel()).getByRole('button', { name: /Contacts/ }));
        expect(search).toHaveValue('');
        expect(within(panel()).getByRole('heading', { name: 'Contacts' })).toHaveFocus();
    });

    it('shows every table as a card with its kind, status, rows and what one row is', async () => {
        const graph = GRAPH();
        graph.nodes.push({ id: 'tbl_mod002', key: 'per_city', name: 'Per city', kind: 'model', rows: 12 });
        setup({ graph, tables: [CONTACTS, PER_CITY] });
        await screen.findByTestId('tables-map');
        expect(screen.getAllByTestId('table-card')).toHaveLength(3);
        const contacts = card('Contacts');
        expect(within(contacts).getByText('Model table')).toBeInTheDocument();
        expect(within(contacts).getByText('Fresh')).toBeInTheDocument();
        expect(within(contacts).getByText('6 rows · One row per contact')).toBeInTheDocument();
        expect(within(card('Per city')).getByText('Waiting for you')).toBeInTheDocument();
        const customers = card('Customers');
        expect(within(customers).getByText('Table of the app')).toBeInTheDocument();
        expect(within(customers).getByText('3 rows')).toBeInTheDocument();
        // The former subtabs' functions are one click away.
        expect(screen.getByRole('button', { name: 'Add data' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /As list/ })).toBeInTheDocument();
    });

    it('says Draft on the card of a model table whose changed steps are not published yet, as the list does', async () => {
        writeDraft('app-1', 'tbl_mod001', { steps: [{ from: 'tbl_raw001' }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 3 }] } }], at: 1 });
        setup();
        await screen.findByTestId('tables-map');
        expect(within(card('Contacts')).getByText('Model table · Draft')).toBeInTheDocument();
        expect(card('Contacts').getAttribute('data-draft')).toBe('true');
        expect(within(card('Customers')).getByText('Table of the app')).toBeInTheDocument();
    });

    it('draws a line for a link between two tables', async () => {
        setup();
        const map = await screen.findByTestId('tables-map');
        const lines = map.querySelectorAll('[data-line="links"]');
        expect(lines).toHaveLength(1);
        expect(lines[0].getAttribute('data-from')).toBe('tbl_mod001');
        expect(lines[0].getAttribute('data-to')).toBe('tbl_app001');
        expect(lines[0].textContent).toContain('Contacts links to Customers by customer');
        expect(map.querySelectorAll('[data-line="reads"], [data-line="loads"]')).toHaveLength(0);
    });

    it('folds the sources and loaded data away until F, and the toggle folds them again', async () => {
        const user = userEvent.setup();
        setup();
        await screen.findByTestId('tables-map');
        expect(screen.queryByText('Orders')).not.toBeInTheDocument();
        await user.keyboard('f');
        expect(within(card('Orders')).getByText('Source')).toBeInTheDocument();
        expect(within(card('Contacts (raw)')).getByText('Loaded data')).toBeInTheDocument();
        expect(within(card('Contacts (raw)')).getByText('1,000 rows')).toBeInTheDocument();
        const map = screen.getByTestId('tables-map');
        expect(map.querySelectorAll('[data-line="loads"]')).toHaveLength(1);
        expect(map.querySelectorAll('[data-line="reads"]')).toHaveLength(1);
        const toggle = screen.getByRole('button', { name: /Sources and loaded data/ });
        expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await user.click(toggle);
        expect(screen.queryByText('Orders')).not.toBeInTheDocument();
    });

    it('names the next step: loaded data without a model table, made into one from there', async () => {
        const user = userEvent.setup();
        const { api } = setup();
        const next = await screen.findByTestId('next-step');
        expect(within(next).getByText('Cities (raw) is loaded, but no model table is made from it yet.')).toBeInTheDocument();
        await user.click(within(next).getByRole('button', { name: 'Make a model table from this' }));
        const form = await screen.findByTestId('model-create');
        expect(within(form).getByLabelText('Loaded data')).toHaveValue('tbl_raw002');
        await user.click(within(form).getByRole('button', { name: 'Make model table' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app-1', 'tbl_raw002', undefined));
    });

    it('opens a model table on its wide screen, and an app table in the designer', async () => {
        const user = userEvent.setup();
        const { onOpenDesigner } = setup();
        await screen.findByTestId('tables-map');
        await user.click(within(card('Customers')).getByTestId('table-card-open'));
        expect(onOpenDesigner).toHaveBeenCalledWith('tbl_app001');
        await user.click(within(card('Contacts')).getByTestId('table-card-open'));
        expect(await screen.findByTestId('model-panel')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '‹ Model tables' }));
        expect(await screen.findByTestId('tables-map')).toBeInTheDocument();
    });

    it('opens Activity from the toolbar, and on one table from its card\'s status and from the next step', async () => {
        const user = userEvent.setup();
        const graph = GRAPH();
        graph.nodes.push({ id: 'tbl_mod002', key: 'per_city', name: 'Per city', kind: 'model', rows: 12 });
        const { activity } = setup({ graph, tables: [CONTACTS, PER_CITY] });
        await screen.findByTestId('tables-map');
        await user.click(screen.getByRole('button', { name: 'Needs you 1' }));
        expect(await screen.findByTestId('activity-view')).toBeInTheDocument();
        await waitFor(() => expect(activity).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ tableId: null })));
        await user.click(screen.getByRole('button', { name: '‹ Tables' }));
        await user.click(within(card('Per city')).getByRole('button', { name: 'Activity of Per city' }));
        expect(await screen.findByTestId('activity-view')).toBeInTheDocument();
        expect(screen.getByLabelText('Table')).toHaveValue('tbl_mod002');
        await waitFor(() => expect(activity).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ tableId: 'tbl_mod002' })));
        await user.click(screen.getByRole('button', { name: '‹ Tables' }));
        const next = await screen.findByTestId('next-step');
        expect(within(next).getByText('Per city is waiting for you.')).toBeInTheDocument();
        await user.click(within(next).getByRole('button', { name: 'Open' }));
        expect(await screen.findByTestId('activity-view')).toBeInTheDocument();
        expect(screen.getByLabelText('Table')).toHaveValue('tbl_mod002');
    });

    it('opens Access and privacy from the toolbar, and a model table\'s Access tab is a door to it instead of a second form', async () => {
        const user = userEvent.setup();
        const onOpenAccess = vi.fn();
        const { api } = setup({ onOpenAccess });
        await screen.findByTestId('tables-map');
        await user.click(screen.getByTestId('open-access'));
        expect(onOpenAccess).toHaveBeenCalledTimes(1);
        await user.click(within(card('Contacts')).getByTestId('table-card-open'));
        const panel = await screen.findByTestId('model-panel');
        await user.click(within(panel).getByRole('tab', { name: 'Access' }));
        const door = await within(panel).findByTestId('access-door');
        expect(within(door).queryByRole('checkbox')).not.toBeInTheDocument();
        await user.click(within(door).getByRole('button', { name: 'Access and privacy' }));
        expect(onOpenAccess).toHaveBeenCalledTimes(2);
        expect(api.setAccess).not.toHaveBeenCalled();
    });

    it('starts a file or example directly and lets the maker pick from all five sources', async () => {
        const user = userEvent.setup();
        const ask = vi.fn();
        setup({ graph: { nodes: [], edges: [], screens: [] }, tables: [], ask });
        const empty = await screen.findByTestId('tables-empty');
        await user.click(within(empty).getByRole('button', { name: /Start from an example/ }));
        expect(ask).toHaveBeenCalledWith(expect.stringContaining('example tables'));
        await user.click(within(empty).getByRole('button', { name: /Upload a file/ }));
        expect(await screen.findByTestId('warehouse-sources')).toBeInTheDocument();
        expect(await screen.findByRole('radio', { name: 'File' })).toBeChecked();
        await user.click(screen.getByRole('button', { name: '‹ Tables' }));
        await user.click(within(await screen.findByTestId('tables-empty')).getByRole('button', { name: /Connect a source/ }));
        const library = within(await screen.findByRole('dialog', { name: 'Add data' }));
        for (const type of ['File', 'Database', 'Integration', 'Web address', 'Sent to you']) {
            expect(library.getByRole('button', { name: new RegExp('^' + type) })).toBeEnabled();
        }
        await user.click(library.getByRole('button', { name: /^Database/ }));
        expect(await screen.findByRole('radio', { name: 'Database' })).toBeChecked();
    });
});
