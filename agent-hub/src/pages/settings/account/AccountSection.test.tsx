import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeApi } from '@/components/projects/workspace/workspaceTestApi';
import { TranslationProvider } from '@/hooks/useTranslation';
import { renderWithClient } from '@/test/render';
import AccountSection from './AccountSection';

// Settings → Account: who you are (once, here), the language, and
// "Sign-in and security". The network is the seam; the security block's own
// behaviour is pinned by SecuritySection.test.tsx.
const MEMBER = { displayName: 'Lid Testkantoor', email: 'lid@testkantoor.test', orgRole: 'member' };

function serve(userSettings?: Record<string, unknown>) {
    const api = makeFakeApi({
        'GET /api/languages/user/locales': [{ code: 'en', name: 'English' }, { code: 'nl', name: 'Nederlands' }],
        'GET /auth/mfa/status': { enabled: false, hasPassword: true },
        ...(userSettings ? { 'GET /ai/user-settings': userSettings } : {}),
    });
    vi.stubGlobal('fetch', vi.fn(api.fetchImpl));
    return api;
}
beforeEach(() => { serve(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('AccountSection', () => {
    it('shows the name, e-mail and translated role once, and the language', async () => {
        renderWithClient(<AccountSection user={MEMBER} />);
        expect(screen.getByRole('heading', { level: 2, name: 'Account' })).toBeInTheDocument();
        expect(screen.getAllByText('Lid Testkantoor')).toHaveLength(1);
        expect(screen.getByText('lid@testkantoor.test')).toBeInTheDocument();
        expect(screen.getByTestId('account-role')).toHaveTextContent('Member');
        expect(await screen.findByLabelText('Language')).toBeInTheDocument();
        expect(screen.getByText('Dates follow the language you choose.')).toBeInTheDocument();
    });

    it('a chosen language is kept on this device and saved on the account, so what the server writes to the person follows it', async () => {
        const api = serve();
        api.routes['PUT /api/languages/user/locale'] = (call: { body: unknown }) => call.body;
        renderWithClient(<TranslationProvider><AccountSection user={MEMBER} /></TranslationProvider>);
        const picker = await screen.findByLabelText('Language');
        await screen.findByRole('option', { name: 'Nederlands' });
        await userEvent.setup().selectOptions(picker, 'nl');
        expect(localStorage.getItem('beeflow_locale')).toBe('nl');
        await waitFor(() => expect(api.callsTo('PUT', '/api/languages/user/locale')).toHaveLength(1));
        expect(api.callsTo('PUT', '/api/languages/user/locale')[0].body).toEqual({ locale: 'nl' });
        localStorage.removeItem('beeflow_locale');
    });

    it('holds "Sign-in and security"', async () => {
        renderWithClient(<AccountSection user={MEMBER} />);
        expect(await screen.findByRole('heading', { name: 'Sign-in and security' })).toBeInTheDocument();
    });

    it('signs out from the end of the page', async () => {
        const onLogout = vi.fn();
        renderWithClient(<AccountSection user={MEMBER} onLogout={onLogout} />);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
        expect(onLogout).toHaveBeenCalledTimes(1);
    });

    it('offers a generated avatar where the chat offers image generation, and not otherwise', async () => {
        serve({ hasImageGen: true, orgEnabledIntegrations: ['image-gen'] });
        const ui = userEvent.setup();
        const first = renderWithClient(<AccountSection user={MEMBER} />);
        await ui.click(screen.getByRole('button', { name: 'Avatar' }));
        expect(await screen.findByRole('button', { name: '✨ Generate with AI' })).toBeInTheDocument();
        first.unmount();

        const api = serve({ hasImageGen: true, orgEnabledIntegrations: ['agent-search'] });
        renderWithClient(<AccountSection user={MEMBER} />);
        await waitFor(() => expect(api.callsTo('GET', '/ai/user-settings')).toHaveLength(1));
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        await ui.click(screen.getByRole('button', { name: 'Avatar' }));
        await screen.findByPlaceholderText('Paste any emoji…');
        expect(screen.queryByRole('button', { name: '✨ Generate with AI' })).toBeNull();
    });
});
