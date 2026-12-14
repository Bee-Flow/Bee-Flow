import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import toast from '@/components/shared/Toast';
import type { SourceArgs } from '@/api/studioWarehouse';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import { savedText } from './SourceSettingsForm';
import SourcesTab from './SourcesTab';
import { fakeApi, SOURCE, VIEW } from './warehouse.testkit';

/**
 * The source panel and the wizard: a source's name opens a wide panel on the right with the tabs
 * Settings | Preview | Loads | Test | Used by and one "Edit" AI button that drafts a request with
 * this source as its context; the preview shows a person column as "hidden" with its profile; the
 * AI values switch goes to the server; a paused source is resumed from its panel; erasing a person
 * asks for the identifier; "Add source" walks inspect, key, table and a test load, each step saying
 * what happens and why Next is off, a refused read in plain words, and saves through the plan route.
 */

/** Open the first source's panel, then an item of its menu; answers the dialog that item opens. */
async function openMenuItem(user: ReturnType<typeof userEvent.setup>, item: string, title: RegExp) {
    await user.click(await screen.findByRole('button', { name: /^Orders/ }));
    await screen.findByTestId('source-panel');
    await user.click(screen.getByRole('button', { name: 'More for this source' }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
    return screen.findByRole('alertdialog', { name: title });
}

function openTab(view = VIEW({ sources: [SOURCE({ usedBy: [{ kind: 'measure', name: 'Revenue' }, { kind: 'screen', name: 'Pipeline' }] })] })) {
    const user = userEvent.setup();
    const askAi = vi.fn();
    const api = fakeApi(view);
    renderWithClient(
        <EditorChromeContext.Provider value={{ askAi }}>
            <SourcesTab appId="app-1" api={api} />
        </EditorChromeContext.Provider>,
    );
    return { user, askAi, api };
}

describe('SourcePanel', () => {
    it('opens on the right with five tabs and one AI button that drafts a request about this source', async () => {
        const { user, askAi } = openTab();
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const panel = await screen.findByTestId('source-panel');
        const tabs = within(panel).getAllByRole('tab').map((t) => t.textContent ?? '');
        expect(tabs.slice(0, 4)).toEqual(['Settings', 'Preview', 'Loads', 'Test']);
        expect(tabs[4]).toMatch(/^Used by/);
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
        await user.click(within(dialog).getByRole('button', { name: 'Edit' }));
        expect(askAi).toHaveBeenCalledWith('Change the source "Orders": ', { kind: 'source', sourceId: 'conn_orders' });
        await user.click(within(panel).getByRole('tab', { name: /Used by/ }));
        // Named in the person's words, the screen whose grid reads the table included.
        expect(within(panel).getByText('Measure "Revenue"')).toBeInTheDocument();
        expect(within(panel).getByText('Screen "Pipeline"')).toBeInTheDocument();
    });

    it('the preview shows a person column as hidden with its profile, and the AI values switch reaches the server', async () => {
        const { user, api } = openTab();
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const panel = await screen.findByTestId('source-panel');
        const ai = within(panel).getByRole('switch', { name: 'The AI may read what is in columns with personal data' });
        expect(within(panel).getByText('The AI may read what is in columns with personal data')).toBeVisible();
        expect(within(panel).getByText(/^Off: the AI only sees/)).toBeInTheDocument();
        await user.click(ai);
        expect(api.setAiValues).not.toHaveBeenCalled();
        const ask = await screen.findByRole('dialog', { name: /Let the AI read personal data from "Orders"/ });
        await user.click(within(ask).getByRole('button', { name: 'Let the AI read them' }));
        await waitFor(() => expect(api.setAiValues).toHaveBeenCalledWith('app-1', 'conn_orders', true));
        api.aiValues.mockResolvedValue({ objectIds: ['conn_orders'] });
        await user.click(within(panel).getByRole('tab', { name: 'Preview' }));
        await user.click(within(panel).getByRole('button', { name: 'Read the first page' }));
        const grid = await within(panel).findByTestId('preview-grid');
        expect(within(grid).getByText('Personal: e-mail address')).toBeInTheDocument();
        expect(within(grid).getAllByText('hidden')).toHaveLength(3);
        expect(within(grid).getByText('o1')).toBeInTheDocument();
        await user.click(within(panel).getByRole('tab', { name: 'Test' }));
        await user.click(within(panel).getByRole('button', { name: 'Test load' }));
        expect(await within(panel).findByText(/A test load read 3 rows: 2 would load, 1 would be refused/)).toBeInTheDocument();
        expect(within(panel).getByText('order_id: the column that identifies a row is empty (1×)')).toBeInTheDocument();
    });

    it('settings name where the source reads; the menu removes the source after a confirmation', async () => {
        const origin = { host: 'api.example.test', connection: 'example_crm', integration: null, tool: null, file: null };
        const { user, api } = openTab(VIEW({ sources: [SOURCE({ origin })] }));
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const panel = await screen.findByTestId('source-panel');
        expect(within(panel).getByText('api.example.test')).toBeInTheDocument();
        expect(within(panel).getByText('example_crm')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'More for this source' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Remove source' }));
        const confirm = await screen.findByRole('alertdialog', { name: /Remove the source "Orders"/ });
        expect(within(confirm).queryByRole('textbox')).not.toBeInTheDocument();
        await user.click(within(confirm).getByRole('button', { name: 'Remove source' }));
        await waitFor(() => expect(api.remove).toHaveBeenCalledWith('app-1', 'conn_orders', undefined));
        await waitFor(() => expect(screen.queryByTestId('source-panel')).not.toBeInTheDocument());
    });

    it('a source whose table was part of the published app asks why it goes, and sends the reason along', async () => {
        const { user, api } = openTab(VIEW({ sources: [SOURCE({ wasLive: true })] }));
        const confirm = await openMenuItem(user, 'Remove source', /Remove the source "Orders"/);
        const remove = within(confirm).getByRole('button', { name: 'Remove source' });
        expect(remove).toBeDisabled();
        await user.type(within(confirm).getByLabelText(/is part of the published app\. Why does it go\?/), 'Replaced by the new export');
        await user.click(remove);
        await waitFor(() => expect(api.remove).toHaveBeenCalledWith('app-1', 'conn_orders', 'Replaced by the new export'));
    });

    it('when the server still asks a reason, the dialog stays open with the reason field', async () => {
        const { user, api } = openTab();
        api.remove.mockRejectedValueOnce(Object.assign(new Error('give a reason'), { status: 422, body: { code: 'reason_required' } }));
        const confirm = await openMenuItem(user, 'Remove source', /Remove the source "Orders"/);
        await user.click(within(confirm).getByRole('button', { name: 'Remove source' }));
        expect(await within(confirm).findByLabelText(/Why does it go\?/)).toBeInTheDocument();
        expect(within(confirm).getByRole('button', { name: 'Remove source' })).toBeDisabled();
    });

    it('erasing a person needs subject fields on the raw table and sends the identifier', async () => {
        const tables = [{ id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', rows: 1000, subjectFields: ['email'] }];
        const { user, api } = openTab(VIEW({ tables }));
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        await screen.findByTestId('source-panel');
        await user.click(screen.getByRole('button', { name: 'More for this source' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Erase a person' }));
        const confirm = await screen.findByRole('alertdialog', { name: /Erase a person from "Orders \(raw\)"/ });
        expect(confirm).toHaveTextContent(/holds this value, as a whole/);
        expect(confirm).toHaveTextContent(/An e-mail address is found whatever its capitals; any other value must match exactly/);
        await user.type(within(confirm).getByLabelText(/^The person's identifier/), 'someone@example.test');
        await user.click(within(confirm).getByRole('button', { name: 'Erase a person' }));
        await waitFor(() => expect(api.erase).toHaveBeenCalledWith('app-1', 'tbl_raw001', 'someone@example.test'));
    });

    it('erasing a value nobody has says so in the dialog, which stays open; one row reads in the singular', async () => {
        const tables = [{ id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', rows: 1000, subjectFields: ['email'], fields: [{ key: 'email', name: 'E-mailadres', type: 'text' }] }];
        const { user, api } = openTab(VIEW({ tables }));
        const success = vi.spyOn(toast, 'success');
        api.erase.mockResolvedValueOnce({ keys: 0, rows: 0 }).mockResolvedValueOnce({ keys: 1, rows: 1 });
        const confirm = await openMenuItem(user, 'Erase a person', /Erase a person from "Orders \(raw\)"/);
        await user.type(within(confirm).getByLabelText(/^The person's identifier/), 'nobody@example.test');
        await user.click(within(confirm).getByRole('button', { name: 'Erase a person' }));
        // The columns by their names, never their keys.
        expect(await within(confirm).findByText(/^Nobody with this value was found in E-mailadres\./)).toBeInTheDocument();
        await user.clear(within(confirm).getByLabelText(/^The person's identifier/));
        await user.type(within(confirm).getByLabelText(/^The person's identifier/), 'someone@example.test');
        await user.click(within(confirm).getByRole('button', { name: 'Erase a person' }));
        await waitFor(() => expect(success).toHaveBeenCalledWith('1 row of that person is deleted.'));
        expect(success).toHaveBeenCalledTimes(1);
        success.mockRestore();
    });

    it('erasing without an identifier: the button is off, with the reason under it', async () => {
        const tables = [{ id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', rows: 1000, subjectFields: ['email'] }];
        const { user, api } = openTab(VIEW({ tables }));
        const confirm = await openMenuItem(user, 'Erase a person', /Erase a person from "Orders \(raw\)"/);
        expect(within(confirm).getByRole('button', { name: 'Erase a person' })).toBeDisabled();
        expect(within(confirm).getByRole('status')).toHaveTextContent('Type the person\'s identifier first.');
        expect(api.erase).not.toHaveBeenCalled();
    });

    it('Load now opens the Loads tab, so the run that started is seen', async () => {
        const { user, api } = openTab();
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const panel = await screen.findByTestId('source-panel');
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Load now' }));
        await waitFor(() => expect(api.runNow).toHaveBeenCalled());
        await waitFor(() => expect(within(panel).getByRole('tab', { name: 'Loads' })).toHaveAttribute('aria-selected', 'true'));
    });

    it('accounts for upstream grouping and can restore the original schedule in the same editing session', async () => {
        const source = SOURCE({ everyMinutes: null, groupSchedule: { minutes: 15, table: 'Sales by month' } });
        const { user, api } = openTab(VIEW({ sources: [source] }));
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const form = within(await screen.findByRole('region', { name: 'Change the source' }));
        expect(form.getByText(/Sales by month groups these rows/)).toHaveTextContent('15 minutes');
        const field = form.getByLabelText(/^Load every/);
        const save = form.getByRole('button', { name: 'Save changes' });
        await user.type(field, '5');
        expect(field).toBeInvalid();
        expect(save).toBeDisabled();
        await user.click(form.getByRole('button', { name: 'Hourly' }));
        expect(field).toHaveValue('60');
        await user.click(save);
        await waitFor(() => expect(api.settings).toHaveBeenLastCalledWith('app-1', source.id, { everyMinutes: 60 }));
        await user.click(form.getByRole('button', { name: 'Manual' }));
        await user.click(save);
        await waitFor(() => expect(api.settings).toHaveBeenLastCalledWith('app-1', source.id, { everyMinutes: null }));
    });

    it('the owner changes the name, schedule, a column\'s type and format and its personal mark by hand', async () => {
        const tables = [{ id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', rows: 1000, subjectFields: [], fields: [{ key: 'datum', type: 'text' }] }];
        const { user, api } = openTab(VIEW({ tables }));
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const form = within(await screen.findByRole('region', { name: 'Change the source' }));
        await user.clear(form.getByLabelText('Name'));
        await user.type(form.getByLabelText('Name'), 'Orders by hand');
        await user.clear(form.getByLabelText(/^Load every/));
        await user.selectOptions(form.getByLabelText('Type of datum'), 'date');
        await user.selectOptions(form.getByLabelText('How datum writes a date'), 'dmy');
        await user.click(form.getByRole('checkbox', { name: 'Personal data' }));
        await user.click(form.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(api.settings).toHaveBeenCalledWith('app-1', 'conn_orders', {
            name: 'Orders by hand', everyMinutes: null, fields: [{ key: 'datum', type: 'date' }], formats: { datum: { date: 'dmy' } }, subjectFields: ['datum'],
        }));
    });

    it('keeps unsaved column changes across searches and tabs, and asks before discarding them', async () => {
        const fields = Array.from({ length: 9 }, (_, i) => ({ key: 'column_' + i, type: 'text' }));
        const tables = [{ id: 'tbl_raw001', key: 'orders_raw', name: 'Orders', rows: 1, subjectFields: [], fields }];
        const { user, api } = openTab(VIEW({ tables }));
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const drawer = within(await screen.findByRole('dialog', { name: 'Orders' }));
        const input = drawer.getByLabelText('Find a column');
        const save = drawer.getByRole('button', { name: 'Save changes' });
        expect(save).toBeDisabled();
        await user.type(input, 'column_7');
        const mark = drawer.getByRole('checkbox', { name: 'Personal data' });
        await user.click(mark);
        await user.clear(input);
        await user.click(drawer.getByRole('tab', { name: 'Loads' }));
        expect(input).not.toBeVisible();
        await user.click(drawer.getByRole('button', { name: 'Close' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Discard unsaved source settings?' }));
        await user.click(dialog.getByRole('button', { name: 'Cancel' }));
        await user.click(drawer.getByRole('tab', { name: 'Settings' }));
        expect(mark).toBeChecked();
        await user.click(save);
        await waitFor(() => expect(api.settings).toHaveBeenLastCalledWith('app-1', 'conn_orders', { subjectFields: ['column_7'] }));
        await waitFor(() => expect(save).toBeDisabled());
    });

    it('settings send only what the owner changed, and a column whose name says personal is found and stays marked', async () => {
        const tables = [{
            id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', rows: 1000, subjectFields: ['klant'],
            fields: [{ key: 'email', type: 'text' }, { key: 'klant', type: 'text' }, { key: 'bedrag', type: 'number' }], personalByName: { email: 'email' },
        }];
        const { user, api } = openTab(VIEW({ tables }));
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const form = within(await screen.findByRole('region', { name: 'Change the source' }));
        const marks = form.getAllByRole('checkbox', { name: 'Personal data' });
        expect(marks[0]).toBeChecked();
        expect(marks[0]).toBeDisabled();
        expect(form.getByText('Found: e-mail address')).toBeInTheDocument();
        await user.clear(form.getByLabelText('Name'));
        await user.type(form.getByLabelText('Name'), 'Orders renamed');
        await user.click(form.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(api.settings).toHaveBeenLastCalledWith('app-1', 'conn_orders', { name: 'Orders renamed' }));
        // A second save must not re-submit the name. An intervening rename by the builder would be lost.
        await user.click(marks[1]);
        await user.click(form.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(api.settings).toHaveBeenLastCalledWith('app-1', 'conn_orders', { subjectFields: [] }));
    });

    it('after a type change the saved message says how many values could not be read as the new type', () => {
        const t = (_k: string, en: string, v?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (_m, k: string) => String(v?.[k] ?? ''));
        expect(savedText({ saved: true }, t)).toBe('The source is saved. The next load uses the new settings.');
        expect(savedText({ saved: true, retyped: [{ field: 'bedrag', from: 'text', to: 'number', rows: 2, cleared: 1 }] }, t))
            .toBe('The source is saved and the type of bedrag is changed in the table. 1 values could not be read as the new type: they are empty until the source loads them again.');
        expect(savedText({ saved: true, retyped: [{ field: 'bedrag', from: 'number', to: 'text', rows: 2, cleared: 0 }] }, t)).toMatch(/Every value was kept/);
    });

    it('a test load in the panel where nothing loads sends the owner to Settings, not to columns above', async () => {
        const { user, api } = openTab();
        api.trial.mockResolvedValueOnce({ mode: 'trial', sourceId: 'conn_orders', trial: { read: 3, more: false, rows: 0, rejected: 3, rejects: [], missingKey: [] }, rows: [] });
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const panel = await screen.findByTestId('source-panel');
        await user.click(within(panel).getByRole('tab', { name: 'Test' }));
        await user.click(within(panel).getByRole('button', { name: 'Test load' }));
        expect(await within(panel).findByText(/Change the type of the columns under Settings/)).toBeInTheDocument();
    });

    it('a paused source is resumed from its panel: Resume is its first button, and its settings say it is paused', async () => {
        // Paused by an install and confirmed since: Resume is what it needs, so its state does not ask for a confirmation.
        const { user, api } = openTab(VIEW({ sources: [SOURCE({ paused: true, pausedReason: 'installed', block: 'paused' })] }));
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const panel = await screen.findByTestId('source-panel');
        expect(within(panel).getByText(/This source is paused: it loads nothing/)).toBeInTheDocument();
        expect(within(panel).getByText('Paused: loads nothing until you resume it')).toBeInTheDocument();
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
        await user.click(within(dialog).getAllByRole('button', { name: 'Resume' })[0]);
        await waitFor(() => expect(api.pause).toHaveBeenCalledWith('app-1', 'conn_orders', false));
    });

    it('without a column marked personal the erase item is off', async () => {
        const { user } = openTab();
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        await screen.findByTestId('source-panel');
        await user.click(screen.getByRole('button', { name: 'More for this source' }));
        expect(await screen.findByRole('menuitem', { name: 'Erase a person' })).toBeDisabled();
    });
});

describe('SourceWizard', () => {
    it('inspects, proposes the key, tries the mapping and saves the source as a draft through the plan route', async () => {
        const { user, api } = openTab();
        await user.click(await screen.findByRole('button', { name: 'Add source' }));
        const wizard = await screen.findByTestId('source-wizard');
        const next = () => screen.getByRole('button', { name: 'Next' });
        expect(within(wizard).getByText(/Next reads the first page/)).toBeInTheDocument();
        expect(next()).toBeDisabled();
        expect(next()).toHaveAccessibleDescription('Give the address of the rows, starting with https://.');
        await user.type(within(wizard).getByLabelText('Name'), 'Orders');
        await user.type(within(wizard).getByLabelText('Address of the rows'), 'https://api.example.test/orders');
        await user.click(next());
        await waitFor(() => expect(api.planSpy).toHaveBeenCalledWith('app-1', 'inspect', { kind: 'rest', name: 'Orders', connection: { url: 'https://api.example.test/orders' } }));
        expect(await within(wizard).findByText('Personal: e-mail address')).toBeInTheDocument();
        expect(within(wizard).getByRole('checkbox', { name: 'order_id' })).toBeChecked();
        await user.click(next());
        expect(within(wizard).getByLabelText('Technical name of the table')).toHaveValue('orders_raw');
        await user.click(next());
        expect(await within(wizard).findByText(/A test load read 3 rows/)).toBeInTheDocument();
        const calls = (): Array<[string, string, SourceArgs]> => api.planSpy.mock.calls;
        const trialArgs = calls().find((c) => c[1] === 'trial')?.[2];
        expect(trialArgs?.load).toEqual({ strategy: 'full', key: ['order_id'] });
        expect(trialArgs?.table?.subjectFields).toEqual(['email']);
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add source' }));
        await waitFor(() => expect(calls().some((c) => c[1] === 'save')).toBe(true));
    });

    it('a read the source refused says in plain words what went wrong, not its code', async () => {
        const { user, api } = openTab();
        const problem = { reason: 'address_not_found', key: 'studio_warehouse.problem.address_not_found', values: { status: 404 }, text: 'The source answered that this address does not exist. Check the address of the source.' };
        api.plan = async () => { throw Object.assign(new Error('The source could not be read: connector fetch failed (404)'), { status: 422, body: { code: 'source_read_failed', details: { problem } } }); };
        await user.click(await screen.findByRole('button', { name: 'Add source' }));
        const wizard = await screen.findByTestId('source-wizard');
        await user.type(within(wizard).getByLabelText('Address of the rows'), 'https://api.example.test/nope');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(await within(wizard).findByRole('alert')).toHaveTextContent(problem.text);
        const answered = within(wizard).getByText(/connector fetch failed/);
        expect(answered).not.toBeVisible();
        await user.click(within(wizard).getByText('Details'));
        expect(answered).toBeVisible();
    });

    it('the panel\'s test load that the source refused says what went wrong in the tab, with what it answered under Details', async () => {
        const { user, api } = openTab();
        const problem = { reason: 'source_failed', key: 'studio_warehouse.problem.source_failed', values: {}, text: 'The source could not be read. Open the details to see what it answered, or try again later.' };
        api.trial.mockRejectedValueOnce(Object.assign(new Error('The source could not be read: Invalid API key'), { status: 422, body: { code: 'source_read_failed', details: { problem } } }));
        await user.click(await screen.findByRole('button', { name: /^Orders/ }));
        const panel = await screen.findByTestId('source-panel');
        await user.click(within(panel).getByRole('tab', { name: 'Test' }));
        await user.click(within(panel).getByRole('button', { name: 'Test load' }));
        expect(await within(panel).findByRole('alert')).toHaveTextContent(problem.text);
        await user.click(within(panel).getByText('Details'));
        expect(within(panel).getByText(/Invalid API key/)).toBeVisible();
    });
});
