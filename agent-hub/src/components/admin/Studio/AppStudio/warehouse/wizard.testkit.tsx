// "Add a source" opened on a fake api, for the wizard's tests: the user, the api, the panel's own queries and Next.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { SourceArgs } from '@/api/studioWarehouse';
import SourceWizard from './SourceWizard';
import { fakeApi, VIEW } from './warehouse.testkit';

export function openWizard(tune: (api: ReturnType<typeof fakeApi>) => void = () => {}) {
    const user = userEvent.setup();
    const api = fakeApi(VIEW());
    tune(api);
    const onClose = vi.fn();
    const onSaved = vi.fn();
    renderWithClient(<SourceWizard appId="app-1" api={api} onClose={onClose} onSaved={onSaved} />);
    const wizard = within(screen.getByTestId('source-wizard'));
    const next = () => screen.getByRole('button', { name: 'Next' });
    return { user, api, onClose, onSaved, wizard, next };
}

export const planned = (api: ReturnType<typeof fakeApi>): Array<[string, string, SourceArgs]> => api.planSpy.mock.calls as Array<[string, string, SourceArgs]>;
