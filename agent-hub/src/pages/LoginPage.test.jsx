import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ok, fail } from '@/test/http';
import { renderWithClient } from '@/test/render';
import LoginPage from './LoginPage';
import { opaqueLogin, registerOpaquePassword, rememberScheme, rememberedScheme } from '../lib/opaque';
import { authFetch } from '../utils/helpers';

/**
 * CHARACTERISATION — signing in, exactly as it works today (L0).
 *
 * The safety net for the L-track redesign. Everything here pins CURRENT
 * behaviour, warts included: which request goes out, what the user sees back,
 * and what happens when the server refuses. A test that describes how sign-in
 * OUGHT to work does not belong in this file.
 *
 * This file covers the password path, its failure modes, the transparent
 * OPAQUE hand-off and the second-factor step. The recovery paths (forgot /
 * reset / e-mail verification / first-run setup / invite) live next door in
 * LoginPage.recovery.test.jsx.
 *
 * Two deliberate stubs:
 *  - `t()` returns the source's own fallback string, or the bare key when the
 *    source passes none. The dictionaries are owned by another track and are
 *    being rewritten; asserting on keys pins WHICH message is shown without
 *    tying this net to this week's copy.
 *  - lib/opaque is stubbed (test/opaqueMock.ts): the real one loads a wasm
 *    OPAQUE client. By default the password does not open over OPAQUE, so a
 *    sign-in goes on to /auth/admin-login as an account not moved yet.
 */
vi.mock('../utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn(), setSessionToken: vi.fn() }));
vi.mock('../hooks/useTranslation', () => import('@/test/useTranslationMock'));
vi.mock('../lib/opaque', () => import('@/test/opaqueMock'));
// jsdom has no authenticator: the browser half of a security-key sign-in is
// stubbed, the requests around it are real calls into the mocked authFetch.
vi.mock('@simplewebauthn/browser', () => ({
    browserSupportsWebAuthn: vi.fn(() => true),
    startAuthentication: vi.fn(async () => ({ id: 'cred', rawId: 'cred', type: 'public-key', response: {} })),
    startRegistration: vi.fn(),
}));
vi.mock('./login/SignupWizard', () => ({ default: () => <div data-testid="signup-wizard" /> }));

const SETUP_STATUS = {
    isSetupComplete: true,
    isOAuthConfigured: false,
    isGoogleConfigured: false,
    isMicrosoftConfigured: false,
    allowSignups: true,
    allowPasswordLogin: true,
    deploymentMode: 'cloud',
};

let routes;
// Path match, not substring match: `/auth/setup` must not swallow
// `/auth/setup-status`, while `/auth/invite` still catches `/auth/invite/<token>`.
const isPath = (url, path) => {
    const u = String(url);
    return u === path || u.startsWith(`${path}/`) || u.startsWith(`${path}?`);
};
/** Register a response for `path` (and anything under it). Last registered wins. */
const route = (path, handler) => routes.unshift([path, handler]);
const callTo = (path) => authFetch.mock.calls.find(([u]) => isPath(u, path));
const bodyOf = (call) => JSON.parse(call[1].body);

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.history.replaceState({}, '', '/');
    authFetch.mockReset();
    for (const fn of [opaqueLogin, registerOpaquePassword, rememberScheme, rememberedScheme]) fn.mockReset();
    routes = [
        ['/auth/setup-status', () => ok({ ...SETUP_STATUS })],
        ['/auth/organizations/public', () => ok([])],
        ['/auth/pending-invite', () => ok({ valid: false })],
    ];
    authFetch.mockImplementation((url, options) => {
        const u = String(url);
        const hit = routes.find(([path]) => isPath(u, path));
        return hit ? hit[1](options, u) : fail(404, { error: `unrouted: ${u}` });
    });
});

afterEach(() => { vi.restoreAllMocks(); });

async function renderLogin() {
    const onLogin = vi.fn();
    const utils = renderWithClient(<LoginPage onLogin={onLogin} />);
    await screen.findByTestId('login-submit-button');
    return { ...utils, onLogin };
}

async function signIn(username = 'ada@example.com', password = 'hunter2') {
    const user = userEvent.setup();
    await user.clear(screen.getByTestId('username'));
    await user.paste(username);
    await user.clear(screen.getByTestId('password'));
    await user.paste(password);
    fireEvent.submit(screen.getByTestId('login-submit-button').closest('form'));
}

describe('what the screen asks the server before it draws anything', () => {
    it('shows a spinner instead of a form until the auth settings have landed', async () => {
        const { container } = renderWithClient(<LoginPage onLogin={vi.fn()} />);
        // Pin the spinner itself, not just the absence of the form. `allowPasswordLogin`
        // starts at null, so the fields also stay away when the spinner branch would
        // disappear entirely.
        expect(container.querySelector('.animate-spin')).not.toBeNull();
        expect(screen.queryByTestId('login-submit-button')).toBeNull();
        expect(screen.queryByTestId('username')).toBeNull();
        await screen.findByTestId('login-submit-button');
        expect(container.querySelector('.animate-spin')).toBeNull();
    });

    it('asks /auth/setup-status which methods this deployment offers', async () => {
        await renderLogin();
        expect(callTo('/auth/setup-status')).toBeTruthy();
    });

    it('draws the card and its footer inside the one main landmark of the page', async () => {
        await renderLogin();
        const main = screen.getByRole('main');
        expect(within(main).getByTestId('login-submit-button')).toBeInTheDocument();
        expect(within(main).getByText('login.platform_name')).toBeInTheDocument();
    });

    // wrat: the anonymous login screen still fetches the public organisation
    // directory on every load, even though that endpoint stopped answering
    // anonymously on cloud (it was disclosing the whole customer list) and the
    // result now only feeds the signup wizard. Hoort in stage L1 te veranderen.
    it('also fetches the public organisation list before anyone has asked to sign up', async () => {
        await renderLogin();
        expect(callTo('/auth/organizations/public')).toBeTruthy();
    });

    it('asks whether a server-side invite is waiting for this browser', async () => {
        await renderLogin();
        expect(callTo('/auth/pending-invite')).toBeTruthy();
    });

    it('falls back to showing every method when setup-status answers with an error', async () => {
        route('/auth/setup-status', () => fail(500, { error: 'boom' }));
        await renderLogin();
        expect(screen.getByTestId('username')).toBeInTheDocument();
        expect(screen.getByTestId('create-account-button')).toBeInTheDocument();
    });

    // wrat: `setAuthSettingsLoaded(true)` sits INSIDE the try, after the await.
    // A setup-status that rejects (offline, DNS, CORS) therefore jumps straight
    // to the catch, and the screen keeps spinning forever — no form, no error,
    // no retry. The non-2xx path above is handled; the throwing one is not.
    // Hoort in stage L16 te veranderen.
    it('spins forever, with no error and no form, when setup-status never arrives', async () => {
        route('/auth/setup-status', () => Promise.reject(new Error('offline')));
        const { container } = renderWithClient(<LoginPage onLogin={vi.fn()} />);
        await waitFor(() => expect(console.error).toHaveBeenCalled());
        expect(container.querySelector('.animate-spin')).not.toBeNull();
        expect(screen.queryByTestId('login-submit-button')).toBeNull();
        expect(screen.queryByTestId('username')).toBeNull();
        expect(screen.queryByText(/login\.connection_error/)).toBeNull();
    });

    it('offers a language picker only when the server lists more than one locale', async () => {
        route('/auth/setup-status', () => ok({ ...SETUP_STATUS, availableLocales: [{ code: 'en' }] }));
        const { container } = await renderLogin();
        expect(container.querySelector('select')).toBeNull();
    });

    it('offers a language picker when the server lists several locales', async () => {
        route('/auth/setup-status', () => ok({
            ...SETUP_STATUS, availableLocales: [{ code: 'en' }, { code: 'nl' }],
        }));
        const { container } = await renderLogin();
        expect(container.querySelector('select')).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'NL' })).toBeInTheDocument();
    });

    it('wears the organisation logo and the "powered by" line on a self-hosted server', async () => {
        route('/auth/setup-status', () => ok({
            ...SETUP_STATUS, deploymentMode: 'self-hosted', branding: { logo: '/uploads/org.png' },
        }));
        await renderLogin();
        expect(screen.getByAltText('Organization')).toHaveAttribute('src', '/uploads/org.png');
        expect(screen.getByText('Powered by Bee Flow')).toBeInTheDocument();
    });

    it('wears the Bee Flow logo and no "powered by" line on cloud', async () => {
        route('/auth/setup-status', () => ok({ ...SETUP_STATUS, branding: { logo: '/uploads/org.png' } }));
        await renderLogin();
        expect(screen.getByAltText('Bee Flow')).toBeInTheDocument();
        expect(screen.queryByText('Powered by Bee Flow')).toBeNull();
    });

    it('drops the create-account button when the server closed signups', async () => {
        route('/auth/setup-status', () => ok({ ...SETUP_STATUS, allowSignups: false }));
        await renderLogin();
        expect(screen.queryByTestId('create-account-button')).toBeNull();
    });
});

describe('signing in with a password', () => {
    it('posts the typed credentials to /auth/admin-login as JSON', async () => {
        route('/auth/admin-login', () => ok({ success: true, user: { id: 'u1' } }));
        await renderLogin();
        await signIn('ada@example.com', 'hunter2');
        await waitFor(() => expect(callTo('/auth/admin-login')).toBeTruthy());
        const [, options] = callTo('/auth/admin-login');
        expect(options.method).toBe('POST');
        expect(options.headers['Content-Type']).toBe('application/json');
        // The attempt id of the OPAQUE try before it, so the attempt counts once.
        expect(bodyOf(callTo('/auth/admin-login'))).toEqual({ username: 'ada@example.com', password: 'hunter2', loginAttemptId: expect.any(String) });
    });

    it('hands the user and any recovery key straight to the app', async () => {
        route('/auth/admin-login', () => ok({ success: true, user: { id: 'u1' }, recoveryKey: 'RK-1234' }));
        const { onLogin } = await renderLogin();
        await signIn();
        await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'u1' }, 'RK-1234'));
    });

    it('shows the server\'s refusal for a wrong password', async () => {
        route('/auth/admin-login', () => fail(401, { error: 'Invalid credentials' }));
        await renderLogin();
        await signIn();
        expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
    });

    // The server answers an unknown account with the exact same 401 body, on
    // purpose (no account enumeration) — so the screen has nothing to tell
    // apart, and neither does this test. Pinned so a redesign cannot "helpfully"
    // add a "no such account" state.
    it('treats an unknown account exactly like a wrong password', async () => {
        route('/auth/admin-login', () => fail(401, { error: 'Invalid credentials' }));
        await renderLogin();
        await signIn('nobody@example.com', 'whatever');
        expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
        expect(screen.getByTestId('username')).toBeInTheDocument();
    });

    // wrat: the throttle sends `code: 'too_many_attempts'` and a `retryAfter`
    // in seconds; the screen renders `data.error` and throws both away. A
    // locked-out user gets "please wait" with no idea how long, and no
    // countdown. Hoort in stage L16 te veranderen.
    it('shows the lockout sentence but silently drops the retry-after the server sent', async () => {
        route('/auth/admin-login', () => fail(429, {
            error: 'Too many failed sign-in attempts. Please wait and try again.',
            code: 'too_many_attempts',
            retryAfter: 42,
        }));
        await renderLogin();
        await signIn();
        expect(await screen.findByText(/Too many failed sign-in attempts/)).toBeInTheDocument();
        expect(screen.queryByText(/42/)).toBeNull();
        expect(screen.queryByText(/too_many_attempts/)).toBeNull();
    });

    it('shows the SSO-only refusal on a server with password login disabled', async () => {
        route('/auth/admin-login', () => fail(403, { error: 'Password login is disabled on this server.' }));
        await renderLogin();
        await signIn();
        expect(await screen.findByText('Password login is disabled on this server.')).toBeInTheDocument();
    });

    it('falls back to a generic message when the refusal carries no text', async () => {
        route('/auth/admin-login', () => fail(401, {}));
        await renderLogin();
        await signIn();
        expect(await screen.findByText('login.login_failed')).toBeInTheDocument();
    });

    it('reports a connection error when the request never lands', async () => {
        route('/auth/admin-login', () => Promise.reject(new Error('offline')));
        await renderLogin();
        await signIn();
        expect(await screen.findByText('login.connection_error')).toBeInTheDocument();
    });

    it('replaces the previous complaint on the next attempt instead of stacking them', async () => {
        let n = 0;
        route('/auth/admin-login', () => fail(401, { error: n++ === 0 ? 'First refusal' : 'Second refusal' }));
        await renderLogin();
        await signIn();
        await screen.findByText('First refusal');
        await signIn();
        expect(await screen.findByText('Second refusal')).toBeInTheDocument();
        expect(screen.queryByText('First refusal')).toBeNull();
    });

    it('lets you try again with the form still filled in', async () => {
        route('/auth/admin-login', () => fail(401, { error: 'Invalid credentials' }));
        await renderLogin();
        await signIn('ada@example.com', 'hunter2');
        await screen.findByText('Invalid credentials');
        expect(screen.getByTestId('username')).toHaveValue('ada@example.com');
        expect(screen.getByTestId('password')).toHaveValue('hunter2');
        expect(screen.getByTestId('login-submit-button')).not.toBeDisabled();
    });

    // wrat: the error block is a plain <div>. No role="alert", no aria-live —
    // so a screen-reader user submits the form and is told nothing at all.
    // Hoort in stage L16 te veranderen.
    it('announces a failed sign-in to nobody using a screen reader', async () => {
        route('/auth/admin-login', () => fail(401, { error: 'Invalid credentials' }));
        const { container } = await renderLogin();
        await signIn();
        await screen.findByText('Invalid credentials');
        expect(container.querySelector('[role="alert"]')).toBeNull();
        expect(container.querySelector('[aria-live]')).toBeNull();
    });
});

describe('OPAQUE first, the password route after', () => {
    const opaqueAnswer = (body, status = 200) => ({ kind: 'answer', ok: status < 300, status, body });

    it('signs in over OPAQUE without calling the password route, and remembers the account is on it', async () => {
        opaqueLogin.mockResolvedValue(opaqueAnswer({ success: true, user: { id: 'u1' } }));
        const { onLogin } = await renderLogin();
        await signIn('ada@example.com', 'hunter2');
        await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'u1' }, undefined));
        expect(opaqueLogin).toHaveBeenCalledWith('ada@example.com', 'hunter2', expect.any(String));
        expect(callTo('/auth/admin-login')).toBeUndefined();
        expect(rememberScheme).toHaveBeenCalledWith('ada@example.com', 'opaque');
    });

    it('goes on to the password route with the same attempt id when the password does not open over OPAQUE', async () => {
        route('/auth/admin-login', () => ok({ success: true, user: { id: 'u1' } }));
        const { onLogin } = await renderLogin();
        await signIn();
        await waitFor(() => expect(onLogin).toHaveBeenCalled());
        const attemptId = opaqueLogin.mock.calls[0][2];
        expect(bodyOf(callTo('/auth/admin-login')).loginAttemptId).toBe(attemptId);
        expect(rememberScheme).toHaveBeenCalledWith('ada@example.com', 'legacy');
    });

    it('makes the move the password route offers, with the password and key, before entering the app', async () => {
        route('/auth/admin-login', () => ok({ success: true, user: { id: 'u1' }, opaqueMigration: { dek: 'REVL' } }));
        const { onLogin } = await renderLogin();
        await signIn('ada@example.com', 'hunter2');
        await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'u1' }, undefined));
        expect(registerOpaquePassword).toHaveBeenCalledWith('hunter2', 'REVL');
        expect(rememberScheme).toHaveBeenCalledWith('ada@example.com', 'opaque');
    });

    it('still signs in when the move fails, and leaves the account to move next time', async () => {
        route('/auth/admin-login', () => ok({ success: true, user: { id: 'u1' }, opaqueMigration: { dek: 'REVL' } }));
        registerOpaquePassword.mockRejectedValue(new Error('network'));
        const { onLogin } = await renderLogin();
        await signIn();
        await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'u1' }, undefined));
        expect(rememberScheme).toHaveBeenCalledWith('ada@example.com', 'legacy');
    });

    it('skips OPAQUE for an account this device saw sign in the old way', async () => {
        rememberedScheme.mockResolvedValue('legacy');
        route('/auth/admin-login', () => ok({ success: true, user: { id: 'u1' } }));
        const { onLogin } = await renderLogin();
        await signIn();
        await waitFor(() => expect(onLogin).toHaveBeenCalled());
        expect(opaqueLogin).not.toHaveBeenCalled();
    });

    it('tries OPAQUE after a refusal when the account moved since (on another device)', async () => {
        rememberedScheme.mockResolvedValue('legacy');
        route('/auth/admin-login', () => fail(401, { error: 'Invalid credentials' }));
        opaqueLogin.mockResolvedValue(opaqueAnswer({ success: true, user: { id: 'u1' } }));
        const { onLogin } = await renderLogin();
        await signIn();
        await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'u1' }, undefined));
        expect(opaqueLogin.mock.calls[0][2]).toBe(bodyOf(callTo('/auth/admin-login')).loginAttemptId);
    });

    it('falls back to the password route when the OPAQUE client fails, without showing its text', async () => {
        opaqueLogin.mockRejectedValue(new Error('Login start failed: envelope corrupt'));
        route('/auth/admin-login', () => fail(401, { error: 'Invalid credentials' }));
        await renderLogin();
        await signIn();
        expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
        expect(screen.queryByText('Login start failed: envelope corrupt')).toBeNull();
    });

    it('shows the refusal of an OPAQUE finish as the password route would', async () => {
        opaqueLogin.mockResolvedValue(opaqueAnswer({ error: 'Invalid credentials' }, 401));
        await renderLogin();
        await signIn();
        expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
        expect(callTo('/auth/admin-login')).toBeUndefined();
    });

    // The OPAQUE finish answers `mfaRequired` when the account has a second
    // factor (auth/opaqueRoutes.js /v2/login/finish): the same code step as the
    // password path, completed by the same /auth/mfa/verify-login.
    it('asks for the second factor when the OPAQUE finish says one is owed', async () => {
        opaqueLogin.mockResolvedValue(opaqueAnswer({ mfaRequired: true, mfaMethods: ['totp'] }));
        route('/auth/mfa/verify-login', () => ok({ success: true, user: { id: 'u1' } }));
        const { onLogin } = await renderLogin();
        await signIn();
        await screen.findByTestId('mfa-code-input');
        expect(onLogin).not.toHaveBeenCalled();
        const user = userEvent.setup();
        await user.type(screen.getByTestId('mfa-code-input'), '123456');
        await user.click(screen.getByTestId('mfa-verify-button'));
        await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'u1' }, undefined));
    });
});

describe('the second factor', () => {
    const arriveAtMfa = async () => {
        route('/auth/admin-login', () => ok({ mfaRequired: true }));
        const rendered = await renderLogin();
        await signIn();
        await screen.findByTestId('mfa-code-input');
        return rendered;
    };

    it('replaces the credentials form with the code prompt once the password checks out', async () => {
        await arriveAtMfa();
        expect(screen.queryByTestId('username')).toBeNull();
        expect(screen.queryByTestId('password')).toBeNull();
        expect(screen.getByText('Two-factor authentication')).toBeInTheDocument();
    });

    it('posts only the code to /auth/mfa/verify-login — the session carries the rest', async () => {
        const user = userEvent.setup();
        route('/auth/mfa/verify-login', () => ok({ success: true, user: { id: 'u1' } }));
        await arriveAtMfa();
        await user.clear(screen.getByTestId('mfa-code-input'));
        await user.type(screen.getByTestId('mfa-code-input'), '123456');
        await user.click(screen.getByTestId('mfa-verify-button'));
        await waitFor(() => expect(callTo('/auth/mfa/verify-login')).toBeTruthy());
        expect(bodyOf(callTo('/auth/mfa/verify-login'))).toEqual({ code: '123456' });
    });

    it('signs the user in with the payload the verify step returned', async () => {
        const user = userEvent.setup();
        route('/auth/mfa/verify-login', () => ok({ success: true, user: { id: 'u1' }, recoveryKey: 'RK-9' }));
        const { onLogin } = await arriveAtMfa();
        await user.clear(screen.getByTestId('mfa-code-input'));
        await user.type(screen.getByTestId('mfa-code-input'), '123456');
        await user.click(screen.getByTestId('mfa-verify-button'));
        await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'u1' }, 'RK-9'));
    });

    it('keeps you on the code prompt and shows why a wrong code was refused', async () => {
        const user = userEvent.setup();
        route('/auth/mfa/verify-login', () => fail(401, { error: 'Invalid or expired code' }));
        await arriveAtMfa();
        await user.clear(screen.getByTestId('mfa-code-input'));
        await user.type(screen.getByTestId('mfa-code-input'), '000000');
        await user.click(screen.getByTestId('mfa-verify-button'));
        expect(await screen.findByText('Invalid or expired code')).toBeInTheDocument();
        expect(screen.getByTestId('mfa-code-input')).toBeInTheDocument();
    });

    it('falls back to its own wording when the refusal carries no text', async () => {
        const user = userEvent.setup();
        route('/auth/mfa/verify-login', () => fail(401, {}));
        await arriveAtMfa();
        await user.clear(screen.getByTestId('mfa-code-input'));
        await user.type(screen.getByTestId('mfa-code-input'), '000000');
        await user.click(screen.getByTestId('mfa-verify-button'));
        expect(await screen.findByText('Invalid code. Please try again.')).toBeInTheDocument();
    });

    it('reports a connection error when the verify request never lands', async () => {
        const user = userEvent.setup();
        route('/auth/mfa/verify-login', () => Promise.reject(new Error('offline')));
        await arriveAtMfa();
        await user.clear(screen.getByTestId('mfa-code-input'));
        await user.type(screen.getByTestId('mfa-code-input'), '123456');
        await user.click(screen.getByTestId('mfa-verify-button'));
        expect(await screen.findByText('login.connection_error')).toBeInTheDocument();
    });

    // wrat: "Back" only resets client state — the server still holds the
    // half-authenticated `session.mfaPending` blob (including the password, so
    // the DEK can be derived after the code). Nothing tells the server the user
    // walked away. Hoort in stage L16 te veranderen.
    it('walks back to the credentials form, keeping the e-mail and dropping the password', async () => {
        const user = userEvent.setup();
        await arriveAtMfa();
        await user.click(screen.getByText('Back'));
        await screen.findByTestId('username');
        expect(screen.getByTestId('username')).toHaveValue('ada@example.com');
        expect(screen.getByTestId('password')).toHaveValue('');
        expect(callTo('/auth/mfa/cancel')).toBeFalsy();
    });
});

describe('the second factor with a security key', () => {
    // apiClient reads content-type on a success, which the shared ok() lacks.
    const jsonOk = (body) => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body });

    const arriveAtKey = async () => {
        route('/auth/admin-login', () => ok({ mfaRequired: true, mfaMethods: ['totp', 'security_key'] }));
        route('/auth/mfa/security-key/options', () => jsonOk({ options: { challenge: 'abc', rpId: 'localhost' } }));
        const rendered = await renderLogin();
        await signIn();
        await screen.findByTestId('mfa-security-key-button');
        return rendered;
    };

    it('opens on the key when the account has one, and signs in with a touch', async () => {
        route('/auth/mfa/security-key/verify-login', () => jsonOk({ success: true, user: { id: 'u1' }, recoveryKey: 'RK-1' }));
        const { onLogin } = await arriveAtKey();
        await userEvent.click(screen.getByTestId('mfa-security-key-button'));
        await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ id: 'u1' }, 'RK-1'));
        expect(callTo('/auth/mfa/security-key/options')).toBeTruthy();
    });

    it('keeps you on the step, with the reason, when the key is refused', async () => {
        route('/auth/mfa/security-key/verify-login', () => fail(401, { error: 'x', code: 'security_key_rejected' }));
        await arriveAtKey();
        await userEvent.click(screen.getByTestId('mfa-security-key-button'));
        expect(await screen.findByText('The security key could not be verified. Try again.')).toBeInTheDocument();
        expect(screen.getByTestId('mfa-security-key-button')).toBeInTheDocument();
    });

    it('sends you back to the password once the attempts are spent, saying why', async () => {
        route('/auth/admin-login', () => ok({ mfaRequired: true }));
        route('/auth/mfa/verify-login', () => fail(401, {
            error: 'Too many incorrect codes. Sign in again with your password.', code: 'mfa_attempts_exhausted',
        }));
        await renderLogin();
        await signIn();
        await userEvent.type(await screen.findByTestId('mfa-code-input'), '000000');
        await userEvent.click(screen.getByTestId('mfa-verify-button'));
        expect(await screen.findByText('Too many incorrect codes. Sign in again with your password.')).toBeInTheDocument();
        expect(screen.getByTestId('password')).toHaveValue('');
        expect(screen.queryByTestId('mfa-code-input')).toBeNull();
    });
});

describe('SSO provisioning failures come back as ?error=', () => {
    afterEach(() => { window.history.replaceState({}, '', '/'); });

    it.each([['seat_cap_exceeded', /user limit/], ['signup_failed', /could not be created/]])(
        'explains %s instead of showing a bare login page', async (code, text) => {
            window.history.replaceState({}, '', `/?error=${code}`);
            await renderLogin();
            expect(await screen.findByText(text)).toBeTruthy();
        });
});
