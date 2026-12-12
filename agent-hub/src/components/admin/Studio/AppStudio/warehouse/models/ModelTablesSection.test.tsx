import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithClient } from '@/test/render';
import { asBuilder } from '../../collab/buildRights.testkit';
import { fakeApi, RUN, VIEW } from '../warehouse.testkit';
import { chooseStep, LIST, modelApi, TABLE } from './modelTables.testkit';
import ModelTablesSection from './ModelTablesSection';

/**
 * The model tables of the Models subtab: a table made from raw data as it is, its row count and who
 * reads it, a refresh by hand, its screen across the area (the rows after a step across the page,
 * the steps and checks on the right, one Edit button), a step added to the draft and published, the
 * draft kept when the screen closes, and access given to a role only after a confirmation. A builder
 * is told these are the owner's.
 */

beforeEach(() => sessionStorage.clear());

describe('ModelTablesSection', () => {
    it('lists a model table with where it comes from, its rows and who reads it, and refreshes it by hand', async () => {
        const api = modelApi(LIST());
        renderWithClient(<ModelTablesSection appId="app-1" api={api} runsApi={fakeApi(VIEW())} />);
        expect(await screen.findByText('Contacts')).toBeInTheDocument();
        expect(screen.getByText('From Contacts (raw) · 6 rows · Refreshed after each load · Only you')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        await waitFor(() => expect(api.refresh).toHaveBeenCalledWith('app-1', 'tbl_mod001'));
    });

    it('says on the card that a large table is stored per month, and in how many parts', async () => {
        renderWithClient(<ModelTablesSection appId="app-1" api={modelApi(LIST({ tables: [TABLE({ storage: { parts: 36 } })] }))} runsApi={fakeApi(VIEW())} />);
        expect(await screen.findByText('From Contacts (raw) · 6 rows · Stored per month, 36 parts · Refreshed after each load · Only you')).toBeInTheDocument();
    });

    it('makes a model table from raw data as it is', async () => {
        const api = modelApi(LIST({ tables: [] }));
        renderWithClient(<ModelTablesSection appId="app-1" api={api} runsApi={fakeApi(VIEW())} />);
        await userEvent.click(await screen.findByRole('button', { name: 'New model table' }));
        const form = await screen.findByTestId('model-create');
        await userEvent.type(within(form).getByLabelText('Name'), 'Customers');
        await userEvent.click(within(form).getByRole('button', { name: 'Make model table' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app-1', 'tbl_raw001', 'Customers'));
    });

    it('shows the steps and the rows after the chosen one, adds a filter and saves the steps', async () => {
        const api = modelApi(LIST());
        renderWithClient(<ModelTablesSection appId="app-1" api={api} runsApi={fakeApi(VIEW())} />);
        await userEvent.click(await screen.findByRole('button', { name: /Contacts/ }));
        const panel = await screen.findByTestId('model-panel');
        expect(within(panel).getByText('Start with Contacts (raw)')).toBeInTheDocument();
        await waitFor(() => expect(within(panel).getByTestId('preview-grid')).toBeInTheDocument());
        await chooseStep(userEvent, 'Keep only some rows');
        await userEvent.selectOptions(within(panel).getByLabelText('Column'), 'amount');
        await userEvent.selectOptions(within(panel).getByLabelText('Condition'), 'gte');
        await userEvent.type(within(panel).getByLabelText('Value'), '3');
        await userEvent.click(within(panel).getByRole('button', { name: 'Add this step' }));
        expect(within(panel).getByText('Keep the rows where amount is at least 3')).toBeInTheDocument();
        await waitFor(() => expect(api.preview).toHaveBeenLastCalledWith('app-1', { tableId: 'tbl_mod001', steps: [{ from: 'tbl_raw001' }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 3 }] } }], upTo: 1 }));
        await userEvent.click(within(panel).getByRole('button', { name: 'Publish changes' }));
        await userEvent.click(within(await screen.findByTestId('publish-summary')).getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(api.setRecipe).toHaveBeenCalledWith('app-1', 'tbl_mod001', [{ from: 'tbl_raw001' }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 3 }] } }], { publish: true }));
    });

    it('closing the screen keeps the draft: the list says Draft on the table, and opening it again shows the draft', async () => {
        const api = modelApi(LIST());
        renderWithClient(<ModelTablesSection appId="app-1" api={api} runsApi={fakeApi(VIEW())} />);
        await userEvent.click(await screen.findByRole('button', { name: /Contacts/ }));
        const panel = await screen.findByTestId('model-panel');
        await chooseStep(userEvent, 'Keep only some rows');
        await userEvent.selectOptions(within(panel).getByLabelText('Column'), 'amount');
        await userEvent.type(within(panel).getByLabelText('Value'), '3');
        await userEvent.click(within(panel).getByRole('button', { name: 'Add this step' }));
        // The other tab and back: the steps are still there.
        await userEvent.click(within(panel).getByRole('tab', { name: 'Access' }));
        await userEvent.click(within(panel).getByRole('tab', { name: 'Steps' }));
        expect(within(panel).getByTestId('draft-status').textContent).toMatch(/^Draft · 1 changed/);
        // Back to the list: nothing is asked, nothing is thrown away.
        await userEvent.click(screen.getByRole('button', { name: '‹ Model tables' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(await screen.findByText(/Only you · Draft$/)).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: /Contacts/ }));
        const again = await screen.findByTestId('model-panel');
        expect(within(again).getByText(/Keep the rows where amount/)).toBeInTheDocument();
        expect(within(again).getByTestId('draft-status').textContent).toMatch(/^Draft/);
        expect(api.setRecipe).not.toHaveBeenCalled();
    });

    it('opens a table as a wide screen beside the chat: the rows across the page, steps and checks on the right, one Edit button and its freshness', async () => {
        const api = modelApi(LIST({ tables: [TABLE({ refreshedAt: new Date(Date.now() - 10 * 60_000).toISOString() })] }));
        renderWithClient(<><textarea aria-label="Chat" /><ModelTablesSection appId="app-1" api={api} runsApi={fakeApi(VIEW())} /></>);
        await userEvent.click(await screen.findByRole('button', { name: /Contacts/ }));
        const panel = await screen.findByTestId('model-panel');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByText('New model table')).toBeNull();
        const preview = within(panel).getByTestId('table-preview');
        await waitFor(() => expect(within(preview).getByTestId('preview-grid')).toBeInTheDocument());
        const side = within(panel).getByTestId('table-side');
        expect(within(side).getByTestId('step-list')).toBeInTheDocument();
        expect(within(side).getByTestId('checks')).toBeInTheDocument();
        expect(within(side).getByRole('tab', { name: 'Access' })).toBeInTheDocument();
        expect(within(preview).queryByTestId('step-list')).toBeNull();
        expect(within(panel).getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
        expect(within(panel).getByTestId('table-freshness').textContent).toBe('Refreshed 10 minutes ago');
        // The assistant's chat beside the screen takes a message while it is open.
        await userEvent.type(screen.getByRole('textbox', { name: 'Chat' }), 'Add a column');
        expect(screen.getByRole('textbox', { name: 'Chat' })).toHaveValue('Add a column');
        await userEvent.click(screen.getByRole('button', { name: '‹ Model tables' }));
        await waitFor(() => expect(screen.queryByTestId('model-panel')).not.toBeInTheDocument());
    });

    it('keeps every tab of the right-hand panel in sight: the tab strip wraps instead of scrolling them out of view', async () => {
        renderWithClient(<ModelTablesSection appId="app-1" api={modelApi(LIST())} runsApi={fakeApi(VIEW())} />);
        await userEvent.click(await screen.findByRole('button', { name: /Contacts/ }));
        const side = within(await screen.findByTestId('model-panel')).getByTestId('table-side');
        const strip = within(side).getByRole('tablist');
        expect(within(strip).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Steps', 'Access', 'Refreshes', 'Links', 'Speed', 'Pictures']);
        // A row that scrolls sideways with its scroll bar hidden cut "Steps" to its last letter at 1440 px.
        expect(strip.className).toContain('flex-wrap');
        expect(strip.className).not.toContain('overflow-x-auto');
    });

    it('the Refreshes tab writes its counts in the reader\'s language', async () => {
        renderWithClient(<ModelTablesSection appId="app-1" api={modelApi(LIST())} runsApi={fakeApi(VIEW(), [RUN({ kind: 'refresh', tableId: 'tbl_mod001', inserted: 105_000 })])} />);
        await userEvent.click(await screen.findByRole('button', { name: /Contacts/ }));
        await userEvent.click(within(await screen.findByTestId('table-side')).getByRole('tab', { name: 'Refreshes' }));
        expect(await screen.findByText('105,000 rows')).toBeInTheDocument();
    });

    it('a refresh whose new rows wait for the owner says so, not that it failed', async () => {
        const held = TABLE({ held: true, lastRun: RUN({ kind: 'refresh', tableId: 'tbl_mod001', sourceId: null, status: 'failed', errorCode: 'check_held', error: '1 check(s) failed' }) });
        renderWithClient(<ModelTablesSection appId="app-1" api={modelApi(LIST({ tables: [held] }))} runsApi={fakeApi(VIEW())} />);
        expect(await screen.findByText('Waits for you')).toBeInTheDocument();
        expect(screen.queryByText('Failed')).not.toBeInTheDocument();
    });

    it('gives a role access only after the confirmation', async () => {
        const api = modelApi(LIST());
        renderWithClient(<ModelTablesSection appId="app-1" api={api} runsApi={fakeApi(VIEW())} />);
        await userEvent.click(await screen.findByRole('button', { name: /Contacts/ }));
        const panel = await screen.findByTestId('model-panel');
        await userEvent.click(within(panel).getByRole('tab', { name: 'Access' }));
        await userEvent.click(within(panel).getByRole('checkbox', { name: 'Staff' }));
        await userEvent.click(within(panel).getByRole('button', { name: 'Save who reads it' }));
        expect(api.setAccess).not.toHaveBeenCalled();
        expect(await screen.findByText('Give Staff access to "Contacts"?')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
        await waitFor(() => expect(api.setAccess).toHaveBeenCalledWith('app-1', 'tbl_mod001', { roles: ['staff'], rowFilters: {} }));
    });

    it('a builder is told that model tables are the owner\'s, and reads none', () => {
        const api = modelApi(LIST());
        renderWithClient(asBuilder(<ModelTablesSection appId="app-1" api={api} runsApi={fakeApi(VIEW())} />));
        expect(screen.getByRole('note')).toBeInTheDocument();
        expect(api.list).not.toHaveBeenCalled();
    });
});
