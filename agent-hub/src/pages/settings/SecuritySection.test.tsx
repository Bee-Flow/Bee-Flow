import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

/**
 * Characterisation of Settings → Security: MFA status, TOTP enrollment, the
 * one-time recovery sheet, disable/regenerate, and the password form.
 *
 * No i18n mock: the real hook resolves against the EN catalogue, so every
 * string asserted here is the string a user actually reads — which for a few
 * keys is NOT the inline fallback in the source.
 *
 * The placeholder list moved to Settings → Memory (BeePrivacySection).
 */

let complianceAvailable = false;
vi.mock('../../components/licensing/privacyCompliance', () => ({ useComplianceAvailable: () => complianceAvailable }));
vi.mock('../../utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
// The MCP tokens panel has its own tests (components/mcpAccess).
vi.mock('../../components/mcpAccess/McpTokensPanel', async () => {
    const React = await import('react');
    return { default: () => React.createElement('div', { 'data-testid': 'mcp-tokens-stub' }) };
});
// The security-keys card has its own tests, and how this screen drives it is in
// SecuritySection.securityKeys.test.tsx.
vi.mock('../../components/mfa/SecurityKeysCard', async () => {
    const React = await import('react');
    return { default: () => React.createElement('div', { 'data-testid': 'security-keys-stub' }) };
});

import SecuritySection from './SecuritySection';
import { renderWithClient } from '../../test/render';
import { authFetch } from '../../utils/helpers';

const jsonRes = (body: object, status: number = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
});

type Res = ReturnType<typeof jsonRes>;
type ServeOpts = Partial<Record<'status' | 'setup' | 'enable' | 'disable' | 'regenerate' | 'changePassword' | 'policies', Res>>;

const ENABLED = { enabled: true, recoveryCodesRemaining: 8, hasPassword: true };
const DISABLED = { enabled: false, recoveryCodesRemaining: 0, hasPassword: true };
const SETUP = { otpauthUrl: 'otpauth://totp/x', qr: 'data:image/png;base64,QQ==', secret: 'JBSWY3DPEHPK3PXP', serverTime: Date.now() };

/**
 * Route every call the screen makes. `status` may be a response object so a
 * test can pin a failing status probe; the rest default to plain successes.
 */
function serve({ status = jsonRes(DISABLED), setup, enable, disable, regenerate, changePassword, policies }: ServeOpts = {}) {
    (authFetch as Mock).mockImplementation(async (url) => {
        const u = String(url);
        if (u.includes('/auth/mfa/status')) return status;
        if (u.includes('/auth/mfa/setup')) return setup || jsonRes(SETUP);
        if (u.includes('/auth/mfa/enable')) return enable || jsonRes({ recoveryCodes: ['aaaa-1111', 'bbbb-2222'] });
        if (u.includes('/auth/mfa/disable')) return disable || jsonRes({ success: true });
        if (u.includes('/auth/mfa/recovery-codes/regenerate')) return regenerate || jsonRes({ recoveryCodes: ['cccc-3333'] });
        if (u.includes('/auth/change-password')) return changePassword || jsonRes({ success: true });
        if (u.includes('/api/compliance/iso/docs')) return policies || jsonRes({ error: 'unlicensed' }, 402);
        // A password account: the work-account password card stays away (SecurityPasswordSignIn.test.tsx).
        if (u.includes('/auth/password-signin')) return jsonRes({ applies: false });
        throw new Error(`unrouted call: ${u}`);
    });
}

const posts = (fragment: string) => (authFetch as Mock).mock.calls.filter(c => c[1]?.method === 'POST' && String(c[0]).includes(fragment));

/** Mount and wait for the status probe to settle. */
async function mount(opts?: ServeOpts) {
    serve(opts);
    const view = renderWithClient(<SecuritySection />);
    await screen.findByRole('heading', { name: 'Sign-in and security' });
    return view;
}

/** Enabled account → open the "regenerate" confirm panel. */
async function openRegenerate() {
    await mount({ status: jsonRes(ENABLED) });
    fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate recovery codes' }));
    return screen.getByPlaceholderText('000000 or a1b2-c3d4');
}

const pwInputs = (container: HTMLElement) => ({
    current: container.querySelector<HTMLInputElement>('input[autocomplete="current-password"]') as HTMLInputElement,
    next: container.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]')[0],
    confirm: container.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]')[1],
});

beforeEach(() => { cleanup(); vi.clearAllMocks(); complianceAvailable = false; });

describe('SecuritySection — status probe', () => {
    it('renders only a spinner until the status call resolves', async () => {
        const releases: Array<() => void> = [];
        (authFetch as Mock).mockImplementation((url) => new Promise(res => {
            releases.push(() => res(jsonRes(String(url).includes('/auth/password-signin') ? { applies: false } : DISABLED)));
        }));
        const { container } = renderWithClient(<SecuritySection />);

        expect(screen.queryByRole('heading', { name: 'Sign-in and security' })).toBeNull();
        expect(container.querySelector('.animate-spin')).toBeTruthy();

        releases.forEach((release) => release());
        await screen.findByRole('heading', { name: 'Sign-in and security' });
    });

    it('shows the off state with an Enable button for an account without MFA', async () => {
        await mount({ status: jsonRes(DISABLED) });
        expect(screen.getByText('Two-factor authentication is off')).toBeInTheDocument();
        expect(screen.getByText('Use an authenticator app for an extra layer of security.')).toBeInTheDocument();
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' })).toBeInTheDocument();
    });

    it('shows the on state with the remaining recovery codes and both actions', async () => {
        await mount({ status: jsonRes(ENABLED) });
        expect(screen.getByText('Two-factor authentication is on')).toBeInTheDocument();
        expect(screen.getByText('8 recovery codes remaining')).toBeInTheDocument();
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate recovery codes' })).toBeInTheDocument();
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Turn off two-step verification' })).toBeInTheDocument();
    });

    it('SECURITY: a failing status probe says it failed, never "off" with an Enable button', async () => {
        // An account WITH 2FA must not be told 2FA is off because a read failed.
        await mount({ status: jsonRes({ error: 'Failed to load MFA status' }, 500) });

        const card = screen.getByTestId('mfa-status-error');
        expect(card).toHaveTextContent('Two-factor authentication');
        expect(card).toHaveTextContent('Request failed. Please try again.');
        expect(screen.queryByText('Two-factor authentication is off')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Enable' })).toBeNull();
        // The security-keys card would also state an unknown 2FA status.
        expect(screen.queryByTestId('security-keys-stub')).toBeNull();
        // The rest of the screen does not depend on the 2FA status.
        await userEvent.setup().click(screen.getByText('Advanced'));
        expect(screen.getByTestId('mcp-tokens-stub')).toBeInTheDocument();
    });

    it('SECURITY: a thrown status probe shows the same error, and hides the password form', async () => {
        (authFetch as Mock).mockImplementation(async (url) => {
            if (String(url).includes('/auth/mfa/status')) throw new Error('offline');
            return jsonRes({}, 402);
        });
        renderWithClient(<SecuritySection />);
        await screen.findByRole('heading', { name: 'Sign-in and security' });

        expect(screen.getByTestId('mfa-status-error')).toBeInTheDocument();
        expect(screen.queryByText('Two-factor authentication is off')).toBeNull();
        // hasPassword is unknown, so the change-password card is not offered.
        expect(screen.queryByText('Change password')).toBeNull();
    });

    it('a work account changes its password on its own card, not with the password-account form', async () => {
        serve({ status: jsonRes(ENABLED) });
        const base = (authFetch as Mock).getMockImplementation() as (url: string) => Promise<unknown>;
        (authFetch as Mock).mockImplementation(async (url: string) => (String(url).includes('/auth/password-signin')
            ? jsonRes({ applies: true, allowed: true, passwordSet: true, secondFactor: true, ssoSession: false, signInName: 'w@example.com' })
            : base(url)));
        renderWithClient(<SecuritySection />);
        expect(await screen.findByText('Sign in from another computer')).toBeInTheDocument();
        expect(screen.queryByText('Change password')).toBeNull();
    });

    it('"Try again" re-reads the status and shows the real state once it loads', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes({ error: 'Failed to load MFA status' }, 500) });

        serve({ status: jsonRes(ENABLED) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Try again' }));

        expect(await screen.findByText('Two-factor authentication is on')).toBeInTheDocument();
        expect(screen.queryByTestId('mfa-status-error')).toBeNull();
        expect(screen.getByTestId('security-keys-stub')).toBeInTheDocument();
        expect(screen.getByText('Change password')).toBeInTheDocument();
    });

    it('WART: MFA on with an unknown code count prints "undefined" and suppresses the low-codes warning', async () => {
        await mount({ status: jsonRes({ enabled: true, hasPassword: true }) });
        expect(screen.getByText('undefined recovery codes remaining')).toBeInTheDocument();
        expect(screen.queryByText(/running low on recovery codes/)).toBeNull();
    });

    it('warns at three remaining codes but not at four', async () => {
        await mount({ status: jsonRes({ ...ENABLED, recoveryCodesRemaining: 3 }) });
        expect(screen.getByText(/You are running low on recovery codes/)).toBeInTheDocument();

        cleanup();
        vi.clearAllMocks();
        await mount({ status: jsonRes({ ...ENABLED, recoveryCodesRemaining: 4 }) });
        expect(screen.queryByText(/You are running low on recovery codes/)).toBeNull();
    });

    it('still tells a user with zero codes left to confirm with one (wart in the copy)', async () => {
        await mount({ status: jsonRes({ ...ENABLED, recoveryCodesRemaining: 0 }) });
        expect(screen.getByText('0 recovery codes remaining')).toBeInTheDocument();
        expect(screen.getByText(/while you still have one to confirm with/)).toBeInTheDocument();
    });
});

describe('SecuritySection — enrollment', () => {
    it('posts an empty body to /auth/mfa/setup and shows the QR, the manual key and the steps', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));

        const qr = await screen.findByAltText('MFA QR code');
        expect(qr).toHaveAttribute('src', SETUP.qr);
        expect(posts('/auth/mfa/setup')[0][1].body).toBe('{}');
        // The setup key is in the DOM from the start; <details> only hides it visually.
        expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
        expect(screen.getByText(/Install an authenticator app on your phone/)).toBeInTheDocument();
        expect(screen.getByText('Enter the 6-digit code the app shows to confirm.')).toBeInTheDocument();
        // BFSF-280: enrolling on a phone needs the tap-to-add link, not only the QR.
        expect(screen.getByRole('link', { name: 'Add to the authenticator app on this device' })).toHaveAttribute('href', SETUP.otpauthUrl);
    });

    it('offers Bee help assistant inside enrollment', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        await screen.findByAltText('MFA QR code');
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Questions? Ask Bee' })).toBeInTheDocument();
    });

    it('keeps the confirm button disabled until six digits are typed', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        await screen.findByAltText('MFA QR code');

        const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' });
        expect(confirm.disabled).toBe(true);
        await user.clear(screen.getByPlaceholderText('000000'));
        await user.type(screen.getByPlaceholderText('000000'), '12345');
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }).disabled).toBe(true);
        await user.clear(screen.getByPlaceholderText('000000'));
        await user.type(screen.getByPlaceholderText('000000'), '123456');
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }).disabled).toBe(false);
    });

    it('warns about a device clock more than 30s off the server', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED), setup: jsonRes({ ...SETUP, serverTime: Date.now() - 120_000 }) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        expect(await screen.findByText(/differs from the server by about 1[12][0-9] seconds/)).toBeInTheDocument();
    });

    it('stays quiet at a 20s drift, and also when the server sends no serverTime at all (wart)', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED), setup: jsonRes({ ...SETUP, serverTime: Date.now() - 20_000 }) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        await screen.findByAltText('MFA QR code');
        expect(screen.queryByText(/differs from the server/)).toBeNull();

        cleanup();
        vi.clearAllMocks();
        // An older server omitting serverTime is read as "no drift", not "unknown".
        await mount({ status: jsonRes(DISABLED), setup: jsonRes({ otpauthUrl: 'x', qr: 'data:,', secret: 'S' }) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        await screen.findByAltText('MFA QR code');
        expect(screen.queryByText(/differs from the server/)).toBeNull();
    });

    it('cancelling enrollment drops the QR and returns to the off card', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        await screen.findByAltText('MFA QR code');

        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }));
        expect(screen.queryByAltText('MFA QR code')).toBeNull();
        expect(screen.getByText('Two-factor authentication is off')).toBeInTheDocument();
    });

    it('confirms with a trimmed code, shows the one-time sheet and re-reads the status', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        await screen.findByAltText('MFA QR code');

        fireEvent.change(screen.getByPlaceholderText('000000'), { target: { value: ' 123456 ' } });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));

        expect(await screen.findByText(/Save these one-time recovery codes somewhere safe/)).toBeInTheDocument();
        expect(JSON.parse(posts('/auth/mfa/enable')[0][1].body)).toEqual({ code: '123456' });
        expect(screen.getByText('aaaa-1111')).toBeInTheDocument();
        expect(screen.getByText('bbbb-2222')).toBeInTheDocument();
        await waitFor(() => expect((authFetch as Mock).mock.calls.filter(c => String(c[0]).includes('/auth/mfa/status'))).toHaveLength(2));
    });

    it('WART: a server that returns no codes still renders the "save these codes" sheet — empty', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED), enable: jsonRes({ success: true }) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        await screen.findByAltText('MFA QR code');
        await user.clear(screen.getByPlaceholderText('000000'));
        await user.type(screen.getByPlaceholderText('000000'), '123456');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));

        expect(await screen.findByText(/Save these one-time recovery codes somewhere safe/)).toBeInTheDocument();
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'I’ve saved them' })).toBeInTheDocument();
        expect(screen.queryByText(/^[a-z0-9]{4}-[a-z0-9]{4}$/)).toBeNull();
    });

    it('G6 BASELINE: the sheet is shown once — dismissing it leaves no way back to the codes', async () => {
        const user = userEvent.setup();
        // Today the ONLY route to a recovery sheet is minting a new one, which
        // itself needs a working second factor. Nothing on this screen offers
        // "show them again", and this test is what a G6 change has to move.
        await mount({ status: jsonRes(ENABLED) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate recovery codes' }));
        await user.clear(screen.getByPlaceholderText('000000 or a1b2-c3d4'));
        await user.type(screen.getByPlaceholderText('000000 or a1b2-c3d4'), '123456');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));

        expect(await screen.findByText('cccc-3333')).toBeInTheDocument();
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'I’ve saved them' }));

        expect(screen.queryByText('cccc-3333')).toBeNull();
        expect(screen.queryByText(/Save these one-time recovery codes somewhere safe/)).toBeNull();
        expect(screen.queryByRole('button', { name: /show/i })).toBeNull();
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate recovery codes' })).toBeInTheDocument();
    });
});

describe('SecuritySection — disable and regenerate', () => {
    it('asks for a code or recovery code before regenerating, and cancels cleanly', async () => {
        const user = userEvent.setup();
        const input = await openRegenerate();
        expect(screen.getByText('Enter a 6-digit code or a recovery code to confirm')).toBeInTheDocument();
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }).disabled).toBe(true);

        await user.clear(input);
        await user.type(input, 'a1b2-c3d4');
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }).disabled).toBe(false);

        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }));
        expect(screen.queryByPlaceholderText('000000 or a1b2-c3d4')).toBeNull();
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate recovery codes' })).toBeInTheDocument();
    });

    it('sends the trimmed confirmation code to the regenerate endpoint', async () => {
        const user = userEvent.setup();
        const input = await openRegenerate();
        await user.clear(input);
        await user.type(input, '  a1b2-c3d4  ');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));

        await waitFor(() => expect(posts('/auth/mfa/recovery-codes/regenerate')).toHaveLength(1));
        expect(JSON.parse(posts('/auth/mfa/recovery-codes/regenerate')[0][1].body)).toEqual({ code: 'a1b2-c3d4' });
    });

    it('disabling posts the code and flips the card to off', async () => {
        const user = userEvent.setup();
        let statusRes = jsonRes(ENABLED);
        serve({ status: jsonRes(ENABLED) });
        (authFetch as Mock).mockImplementation(async (url, opts = {}) => {
            const u = String(url);
            if (u.includes('/auth/mfa/status')) return statusRes;
            if (u.includes('/auth/mfa/disable')) { statusRes = jsonRes(DISABLED); return jsonRes({ success: true }); }
            if (u.includes('/api/compliance/iso/docs')) return jsonRes({}, 402);
            throw new Error(`unrouted: ${u} ${opts.method}`);
        });
        renderWithClient(<SecuritySection />);
        await screen.findByText('Two-factor authentication is on');

        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Turn off two-step verification' }));
        await user.clear(screen.getByPlaceholderText('000000 or a1b2-c3d4'));
        await user.type(screen.getByPlaceholderText('000000 or a1b2-c3d4'), '123456');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Disable' }));

        expect(await screen.findByText('Two-factor authentication is off')).toBeInTheDocument();
        expect(JSON.parse(posts('/auth/mfa/disable')[0][1].body)).toEqual({ code: '123456' });
    });
});

describe('SecuritySection — how server errors reach the user', () => {
    it('translates invalid_code to the CATALOGUE wording, not the fallback in the source', async () => {
        const user = userEvent.setup();
        // Source fallback: "Invalid code. Check your authenticator app and try
        // again." — the EN catalogue overrides it, so the extra guidance the
        // fallback promises is never shown.
        const input = await openRegenerate();
        serve({ status: jsonRes(ENABLED), regenerate: jsonRes({ error: 'Invalid code.', code: 'invalid_code' }, 400) });
        await user.clear(input);
        await user.type(input, '000000');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));

        expect(await screen.findByText('Invalid code. Please try again.')).toBeInTheDocument();
        expect(screen.queryByText(/Check your authenticator app/)).toBeNull();
    });

    it('a 429 outranks whatever code the body carries', async () => {
        const user = userEvent.setup();
        const input = await openRegenerate();
        serve({ status: jsonRes(ENABLED), regenerate: jsonRes({ error: 'slow down', code: 'invalid_code' }, 429) });
        await user.clear(input);
        await user.type(input, '000000');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));

        expect(await screen.findByText('Too many attempts — wait a few minutes and try again.')).toBeInTheDocument();
    });

    it('reauth_required on enable offers signing in again instead of the raw refusal', async () => {
        const user = userEvent.setup();
        await mount({ status: jsonRes(DISABLED), enable: jsonRes({ error: 'Sign in again before changing this.', code: 'reauth_required' }, 403) });
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));
        await screen.findByAltText('MFA QR code');
        await user.type(screen.getByPlaceholderText('000000'), '123456');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' }));

        expect(await screen.findByText('For your security, sign in again before making this change.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
        expect(screen.queryByText('Sign in again before changing this.')).toBeNull();
    });

    it('mfa_secret_unreadable points at a recovery code or an administrator', async () => {
        const user = userEvent.setup();
        const input = await openRegenerate();
        serve({ status: jsonRes(ENABLED), regenerate: jsonRes({ code: 'mfa_secret_unreadable' }, 400) });
        await user.clear(input);
        await user.type(input, '000000');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));

        expect(await screen.findByText(/Use a recovery code, or ask your administrator to reset two-factor authentication/)).toBeInTheDocument();
    });

    it('WART: an unmapped code echoes the raw English server message the comment says it avoids', async () => {
        const user = userEvent.setup();
        const input = await openRegenerate();
        serve({ status: jsonRes(ENABLED), regenerate: jsonRes({ error: 'Start MFA setup first', code: 'setup_required' }, 400) });
        await user.clear(input);
        await user.type(input, '000000');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));

        expect(await screen.findByText('Start MFA setup first')).toBeInTheDocument();
    });

    it('WART: a bodyless failure shows the literal "Request failed" — mfa.request_failed is unreachable', async () => {
        const user = userEvent.setup();
        // post() always builds an Error with the message 'Request failed', so
        // msgFor's default branch returns e.message and never reaches its own
        // localized string ("Request failed. Please try again.").
        const input = await openRegenerate();
        serve({ status: jsonRes(ENABLED), regenerate: jsonRes({}, 500) });
        await user.clear(input);
        await user.type(input, '000000');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));

        expect(await screen.findByText('Request failed')).toBeInTheDocument();
        expect(screen.queryByText('Request failed. Please try again.')).toBeNull();
    });

    it('WART: a transport exception is printed verbatim on the page', async () => {
        const user = userEvent.setup();
        const input = await openRegenerate();
        (authFetch as Mock).mockImplementation(async (url) => {
            const u = String(url);
            if (u.includes('/auth/mfa/status')) return jsonRes(ENABLED);
            if (u.includes('/api/compliance/iso/docs')) return jsonRes({}, 402);
            throw new Error('NetworkError when attempting to fetch resource.');
        });
        await user.clear(input);
        await user.type(input, '000000');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));

        expect(await screen.findByText('NetworkError when attempting to fetch resource.')).toBeInTheDocument();
    });

    it('clears a standing error when the user cancels out of the confirm panel', async () => {
        const user = userEvent.setup();
        const input = await openRegenerate();
        serve({ status: jsonRes(ENABLED), regenerate: jsonRes({ code: 'invalid_code' }, 400) });
        await user.clear(input);
        await user.type(input, '000000');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }));
        await screen.findByText('Invalid code. Please try again.');

        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }));
        expect(screen.queryByText('Invalid code. Please try again.')).toBeNull();
    });
});

describe('SecuritySection — change password', () => {
    it('appears only for accounts the server says have a password', async () => {
        await mount({ status: jsonRes({ ...ENABLED, hasPassword: false }) });
        expect(screen.queryByText('Change password')).toBeNull();

        cleanup();
        vi.clearAllMocks();
        await mount({ status: jsonRes(ENABLED) });
        expect(screen.getByText('Change password')).toBeInTheDocument();
    });

    it('ties each of the three password labels to its input', async () => {
        const { container } = await mount({ status: jsonRes(ENABLED) });
        const f = pwInputs(container);
        expect(screen.getByLabelText('Current password')).toBe(f.current);
        expect(screen.getByLabelText('New password')).toBe(f.next);
        expect(screen.getByLabelText('Confirm new password')).toBe(f.confirm);
    });

    it('rejects a short password in the browser without contacting the server', async () => {
        const user = userEvent.setup();
        const { container } = await mount({ status: jsonRes(ENABLED) });
        const f = pwInputs(container);
        await user.clear(f.current);
        await user.type(f.current, 'oldpassword');
        await user.clear(f.next);
        await user.type(f.next, 'short');
        await user.clear(f.confirm);
        await user.type(f.confirm, 'short');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Update password' }));

        expect(await screen.findByText('Password must be at least 8 characters')).toBeInTheDocument();
        expect(posts('/auth/change-password')).toHaveLength(0);
    });

    it('rejects a mismatched confirmation without contacting the server', async () => {
        const user = userEvent.setup();
        const { container } = await mount({ status: jsonRes(ENABLED) });
        const f = pwInputs(container);
        await user.clear(f.current);
        await user.type(f.current, 'oldpassword');
        await user.clear(f.next);
        await user.type(f.next, 'longenough1');
        await user.clear(f.confirm);
        await user.type(f.confirm, 'longenough2');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Update password' }));

        expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
        expect(posts('/auth/change-password')).toHaveLength(0);
    });

    it('posts both passwords in the clear body and empties the form on success', async () => {
        const user = userEvent.setup();
        const { container } = await mount({ status: jsonRes(ENABLED) });
        const f = pwInputs(container);
        await user.clear(f.current);
        await user.type(f.current, 'oldpassword');
        await user.clear(f.next);
        await user.type(f.next, 'longenough1');
        await user.clear(f.confirm);
        await user.type(f.confirm, 'longenough1');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Update password' }));

        expect(await screen.findByText('Password changed successfully.')).toBeInTheDocument();
        expect(JSON.parse(posts('/auth/change-password')[0][1].body))
            .toEqual({ oldPassword: 'oldpassword', newPassword: 'longenough1' });
        const after = pwInputs(container);
        expect((after.current as NonNullable<typeof after.current>).value).toBe('');
        expect(after.next.value).toBe('');
    });

    it('WART: a 200 without success:true is a failure, and the raw server error is echoed', async () => {
        const user = userEvent.setup();
        const { container } = await mount({
            status: jsonRes(ENABLED),
            changePassword: jsonRes({ error: 'Current password is incorrect' }),
        });
        const f = pwInputs(container);
        await user.clear(f.current);
        await user.type(f.current, 'oldpassword');
        await user.clear(f.next);
        await user.type(f.next, 'longenough1');
        await user.clear(f.confirm);
        await user.type(f.confirm, 'longenough1');
        await user.click(screen.getByRole<HTMLButtonElement>('button', { name: 'Update password' }));

        expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
        expect(screen.queryByText('Password changed successfully.')).toBeNull();
    });
});

describe('SecuritySection — what else lives on this screen', () => {
    it('keeps the MCP tokens behind Advanced, which says what it holds, loaded when opened', async () => {
        await mount({ status: jsonRes(DISABLED) });
        expect(screen.queryByTestId('mcp-tokens-stub')).toBeNull();
        expect(screen.getByText('MCP tokens for Claude Code, Cursor and other MCP clients')).toBeInTheDocument();
        await userEvent.setup().click(screen.getByText('Advanced'));
        expect(screen.getByTestId('mcp-tokens-stub')).toBeInTheDocument();
    });

    it('opens Advanced by itself on /app/settings/security#mcp-tokens', async () => {
        window.history.replaceState(null, '', '/app/settings/security#mcp-tokens');
        try {
            await mount({ status: jsonRes(DISABLED) });
            expect(screen.getByTestId('mcp-tokens-stub')).toBeInTheDocument();
            expect(screen.getByTestId('security-advanced')).toHaveAttribute('open');
        } finally {
            window.history.replaceState(null, '', '/');
        }
    });

    it('does not request policies when Compliance is unavailable', async () => {
        await mount({ status: jsonRes(DISABLED) });
        expect((authFetch as Mock).mock.calls.some(c => String(c[0]).includes('/api/compliance/iso/docs'))).toBe(false);
        expect(screen.queryByText('Organisation policies')).toBeNull();
    });

    it('keeps the ISMS policy card invisible when the compliance call is refused', async () => {
        complianceAvailable = true;
        await mount({ status: jsonRes(DISABLED), policies: jsonRes({ error: 'unlicensed' }, 402) });
        await waitFor(() => expect((authFetch as Mock).mock.calls.some(c => String(c[0]).includes('/api/compliance/iso/docs'))).toBe(true));
        // Assert the RENDERED heading, not the key: t() resolves
        // settings.policy_ack_title against the EN catalogue, so a query for
        // the bare key is null whether the card is on screen or not.
        expect(screen.queryByText('Organisation policies')).toBeNull();
        expect(screen.queryByText('Policies your organisation asks you to read and confirm.')).toBeNull();
    });

    it('shows the section heading and its one-line explanation', async () => {
        await mount({ status: jsonRes(DISABLED) });
        expect(screen.getByRole('heading', { name: 'Sign-in and security' })).toBeInTheDocument();
        expect(screen.getByText('Add a second factor to protect your account at sign-in.')).toBeInTheDocument();
    });
});
