import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import AllowAutomationsSetting from './AllowAutomationsSetting';

const view = (over: Record<string, unknown> = {}) => ({ allowAutomations: false, fixed: false, tier: 'zk', keptOn: false, pending: false, ...over });

afterEach(() => { vi.unstubAllGlobals(); });

describe('AllowAutomationsSetting', () => {
    it('switches a project\'s automations on through its encryption route', async () => {
        const calls = stubRecordingFetch((call) => jsonResponse(call.method === 'PUT' ? view({ allowAutomations: true }) : view()));
        renderWithClient(<AllowAutomationsSetting scope={{ kind: 'project', id: 'p1' }} canChange />);
        const toggle = await screen.findByRole('switch', { name: 'Allow automations' });
        expect(toggle).not.toBeChecked();
        await userEvent.click(toggle);
        await waitFor(() => expect(screen.getByRole('switch', { name: 'Allow automations' })).toBeChecked());
        const put = calls.find((c) => c.method === 'PUT');
        expect(put?.url).toContain('/api/projects/p1/encryption');
        expect(put?.body).toEqual({ allowAutomations: true });
    });

    it('shows nothing where the server always keeps access (every tier but zero-knowledge)', async () => {
        const calls = stubRecordingFetch(() => jsonResponse(view({ allowAutomations: true, fixed: true, tier: 'managed' })));
        const { container } = renderWithClient(<AllowAutomationsSetting scope={{ kind: 'me' }} canChange wrap={(row) => <section>{row}</section>} />);
        await waitFor(() => expect(calls).toHaveLength(1));
        expect(calls[0]?.url).toContain('/api/me/encryption/automations');
        expect(container.querySelector('section')).toBeNull();
    });

    it('says why it is on for content from before, and greys out for whoever may not change it', async () => {
        stubRecordingFetch(() => jsonResponse(view({ allowAutomations: true, keptOn: true })));
        renderWithClient(<AllowAutomationsSetting scope={{ kind: 'app', id: 'a1' }} canChange={false} />);
        expect(await screen.findByTestId('allow-automations-kept-on')).toBeInTheDocument();
        expect(screen.getByRole('switch', { name: 'Allow automations' })).toBeDisabled();
        expect(screen.getByText('Only the owner of the app can change this.')).toBeInTheDocument();
    });
});
