import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeApi } from '@/components/projects/workspace/workspaceTestApi';
import { renderWithClient } from '@/test/render';
import AccountSection from './AccountSection';

// Settings → Account: who you are (once, here), the language, and
// "Sign-in and security". The network is the seam; the security block's own
// behaviour is pinned by SecuritySection.test.tsx.
const MEMBER = { displayName: 'Lid Testkantoor', email: 'lid@testkantoor.test', orgRole: 'member' };

beforeEach(() => {
    const api = makeFakeApi({
        'GET /api/languages/user/locales': [{ code: 'en', name: 'English' }, { code: 'nl', name: 'Nederlands' }],
        'GET /auth/mfa/status': { enabled: false, hasPassword: true },
    });
    vi.stubGlobal('fetch', vi.fn(api.fetchImpl));
});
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
});
