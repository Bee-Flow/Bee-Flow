import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { SourceArgs } from '@/api/studioWarehouse';
import SourceWizard from './SourceWizard';
import { fakeApi, INSPECTION, TRIAL, VIEW } from './warehouse.testkit';

/**
 * "Add a source" on its own: closing asks before typed input is lost; an integration is picked from
 * the connected ones and their list actions by name; a column renamed for the table is said; a
 * column the scan could not check shows its values to the owner and can be unmarked; "Add source"
 * stays off while no row of the test load would load, with one sentence, not an empty grid.
 */
function openWizard(tune: (api: ReturnType<typeof fakeApi>) => void = () => {}) {
    const user = userEvent.setup();
    const api = fakeApi(VIEW());
    tune(api);
    const onClose = vi.fn();
    renderWithClient(<SourceWizard appId="app-1" api={api} onClose={onClose} onSaved={vi.fn()} />);
    const wizard = within(screen.getByTestId('source-wizard'));
    const next = () => screen.getByRole('button', { name: 'Next' });
    return { user, api, onClose, wizard, next };
}

const planned = (api: ReturnType<typeof fakeApi>): Array<[string, string, SourceArgs]> => api.planSpy.mock.calls as Array<[string, string, SourceArgs]>;

describe('SourceWizard', () => {
    it('closes at once while nothing was typed', async () => {
        const first = openWizard();
        await first.user.click(screen.getByRole('button', { name: 'Close' }));
        expect(first.onClose).toHaveBeenCalled();
    });

    it('typed input is not lost without a question', async () => {
        const { user, wizard, onClose } = openWizard();
        await user.type(wizard.getByLabelText('Name'), 'Orders');
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        const ask = await screen.findByRole('dialog', { name: 'Stop adding this source?' });
        await user.click(within(ask).getByRole('button', { name: 'Keep going' }));
        expect(onClose).not.toHaveBeenCalled();
        expect(wizard.getByLabelText('Name')).toHaveValue('Orders');
        await user.click(screen.getByRole('button', { name: 'Close' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Stop adding this source?' })).getByRole('button', { name: 'Stop' }));
        expect(onClose).toHaveBeenCalled();
    });

    it('an empty file is refused with a plain sentence before anything is uploaded', async () => {
        const { user, api, wizard } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'File' }));
        await user.upload(wizard.getByLabelText('File (CSV, Excel, OpenDocument or JSON)'), new File([], 'leeg.csv', { type: 'text/csv' }));
        expect(await wizard.findByText('This file is empty: there is nothing in it to load.')).toBeInTheDocument();
        expect(api.uploadFile).not.toHaveBeenCalled();
    });

    it('an integration is picked from the connected ones and their list actions, by name', async () => {
        const { user, api, wizard, next } = openWizard();
        await user.click(wizard.getByRole('radio', { name: 'Integration' }));
        const integration = await wizard.findByLabelText('Integration');
        await user.selectOptions(integration, 'Notes');
        expect(wizard.getByText('Notes has no action that lists rows, so it cannot be a source.')).toBeInTheDocument();
        await user.selectOptions(integration, 'Contacts');
        await user.selectOptions(wizard.getByLabelText('Action that lists the rows'), 'List contacts');
        await user.click(next());
        await waitFor(() => expect(planned(api)[0]?.[2].connection).toEqual({ integrationId: 'contacts', tool: 'contacts_list', rowsPath: 'contacts' }));
    });

    it('says when no integration is connected', async () => {
        const { user, wizard } = openWizard((api) => { api.integrations.mockResolvedValue({ integrations: [] }); });
        await user.click(wizard.getByRole('radio', { name: 'Integration' }));
        expect(await wizard.findByText(/You have no integration connected yet/)).toBeInTheDocument();
    });

    it('a renamed column is said; a column the scan could not check shows its values and can be unmarked', async () => {
        const unchecked = { ...INSPECTION, renamed: [{ from: 'id', to: 'source_id' }], scanUnavailable: { columns: ['order_id'], note: '' },
            columns: INSPECTION.columns.map((c) => (c.key === 'order_id' ? { ...c, personal: 'personal' } : c)) };
        const { user, api, wizard, next } = openWizard((a) => { a.answers.inspect = unchecked; });
        await user.type(wizard.getByLabelText('Address of the rows'), 'https://api.example.test/orders');
        await user.click(next());
        expect(await wizard.findByText('The column "id" is kept as "source_id": the table uses "id" for itself.')).toBeInTheDocument();
        expect(wizard.getByText(/The scan for personal data could not run/)).toBeInTheDocument();
        expect(wizard.getByText('Personal: not checked')).toBeInTheDocument();
        await user.click(next());
        const marks = wizard.getAllByRole('checkbox', { name: /^Personal data/ });
        expect(marks[0]).toBeChecked();
        expect(marks[1]).toBeDisabled();
        await user.click(marks[0]);
        await user.click(next());
        await waitFor(() => expect(planned(api).find((c) => c[1] === 'trial')?.[2].table?.subjectFields).toEqual(['email']));
    });

    it('when no row of the test load would load, "Add source" is off and one sentence says why', async () => {
        const nothing = { ...TRIAL, trial: { ...TRIAL.trial, rows: 0, rejected: 3 }, rows: [] };
        const { user, wizard, next } = openWizard((a) => { a.answers.trial = nothing; });
        await user.type(wizard.getByLabelText('Address of the rows'), 'https://api.example.test/orders');
        await user.click(next());
        await wizard.findByText('Personal: e-mail address');
        await user.click(next());
        await user.click(next());
        expect(await wizard.findByText(/None of the rows would load, so there are no rows to show/)).toBeInTheDocument();
        expect(wizard.queryByText('No columns were read.')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Add source' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Add source' })).toHaveAccessibleDescription(/None of the rows would load/);
    });
});
