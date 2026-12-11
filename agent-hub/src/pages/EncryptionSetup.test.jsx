import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ok, fail } from '@/test/http';
import EncryptionSetup from './EncryptionSetup';
import { opaquePinRegister, opaquePinLogin } from '../lib/opaque';
import { authFetch } from '../utils/helpers';

/**
 * CHARACTERISATION — the encryption gate between signing in and the app (L0).
 *
 * AuthedApp renders this instead of the app when /auth/user reports
 * `needsEncryptionSetup` / `needsEncryptionPin`, and again straight after login
 * whenever a recovery key was minted. For the user it is part of signing in,
 * and for the Playwright suite it is the gate global-setup has to click
 * through, so its ids are pinned in LoginPage.e2eSelectors.test.jsx's spirit.
 *
 * The zero-knowledge promise on this screen is "the PIN never reaches the
 * server". That promise has a fallback path behind it, which is pinned below
 * exactly as it behaves — see the warts.
 */
vi.mock('../utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
vi.mock('../hooks/useTranslation', () => import('@/test/useTranslationMock'));
vi.mock('../lib/opaque', () => import('@/test/opaqueMock'));

let routes;
const isPath = (url, path) => {
    const u = String(url);
    return u === path || u.startsWith(`${path}/`) || u.startsWith(`${path}?`);
};
const route = (path, handler) => routes.unshift([path, handler]);
const callTo = (path) => authFetch.mock.calls.find(([u]) => isPath(u, path));
const bodyOf = (call) => JSON.parse(call[1].body);

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    authFetch.mockReset();
    opaquePinRegister.mockReset();
    opaquePinLogin.mockReset();
    routes = [];
    authFetch.mockImplementation((url, options) => {
        const u = String(url);
        const hit = routes.find(([path]) => isPath(u, path));
        return hit ? hit[1](options, u) : fail(404, { error: `unrouted: ${u}` });
    });
});

afterEach(() => { vi.restoreAllMocks(); });

const renderGate = (props = {}) => {
    const onComplete = vi.fn();
    return { ...render(<EncryptionSetup onComplete={onComplete} {...props} />), onComplete };
};

const typePin = async (pin, confirm = pin) => {
    const user = userEvent.setup();
    await user.clear(screen.getByTestId('encryption-pin'));
    await user.paste(pin);
    const confirmField = screen.queryByTestId('encryption-pin-confirm');
    if (confirmField) await user.clear(confirmField);
    if (confirmField) await user.paste(confirm);
    await user.click(screen.getByTestId('encryption-submit'));
};

describe('choosing an encryption PIN for the first time', () => {
    it('explains that this PIN is not the SSO password', () => {
        renderGate({ mode: 'setup' });
        expect(screen.getByText('Set Up Data Encryption')).toBeInTheDocument();
        expect(screen.getByText(/separate from your SSO login/)).toBeInTheDocument();
        expect(screen.getByText(/The server cannot read your encrypted data without it/)).toBeInTheDocument();
    });

    it('refuses a PIN under six characters without any request', async () => {
        renderGate({ mode: 'setup' });
        await typePin('12345');
        expect(screen.getByText('PIN must be at least 6 characters')).toBeInTheDocument();
        expect(opaquePinRegister).not.toHaveBeenCalled();
        expect(authFetch).not.toHaveBeenCalled();
    });

    it('refuses two PINs that do not match', async () => {
        renderGate({ mode: 'setup' });
        await typePin('123456', '654321');
        expect(screen.getByText('PINs do not match')).toBeInTheDocument();
        expect(opaquePinRegister).not.toHaveBeenCalled();
    });

    it('registers the PIN through OPAQUE and shows the recovery key it returns', async () => {
        opaquePinRegister.mockResolvedValue({ recoveryKey: 'AAAA-BBBB-CCCC', dek: 'REVL' });
        renderGate({ mode: 'setup' });
        await typePin('correct-pin');
        expect(await screen.findByTestId('encryption-recovery-key')).toHaveTextContent('AAAA-BBBB-CCCC');
        expect(opaquePinRegister).toHaveBeenCalledWith('correct-pin');
        expect(callTo('/auth/sso-encryption-setup')).toBeFalsy();
    });

    // wrat: "PIN never sent to server" holds only while OPAQUE succeeds. Both
    // a thrown error AND a success without a recovery key fall through to
    // /auth/sso-encryption-setup, which posts the PIN in the clear. The screen
    // says nothing about the difference. Hoort in stage L16 te veranderen.
    it('posts the PIN to the server when the OPAQUE registration throws', async () => {
        opaquePinRegister.mockRejectedValue(new Error('wasm unavailable'));
        route('/auth/sso-encryption-setup', () => ok({ success: true, recoveryKey: 'LEGACY-KEY' }));
        renderGate({ mode: 'setup' });
        await typePin('correct-pin');
        await waitFor(() => expect(callTo('/auth/sso-encryption-setup')).toBeTruthy());
        expect(bodyOf(callTo('/auth/sso-encryption-setup'))).toEqual({ pin: 'correct-pin' });
        expect(await screen.findByTestId('encryption-recovery-key')).toHaveTextContent('LEGACY-KEY');
    });

    // wrat: same fallback, quieter trigger — OPAQUE reported success but no key.
    // Hoort in stage L16 te veranderen.
    it('offers signing in again, and does not fall back, when replacing the PIN needs a recent sign-in', async () => {
        opaquePinRegister.mockRejectedValue(Object.assign(new Error('Sign in again before changing this.'), { code: 'reauth_required' }));
        renderGate({ mode: 'setup' });
        await typePin('correct-pin');
        expect(await screen.findByRole('alert')).toHaveTextContent('For your security, sign in again before making this change.');
        expect(callTo('/auth/sso-encryption-setup')).toBeFalsy();
    });

    it('posts the PIN to the server when OPAQUE succeeded but returned no key', async () => {
        opaquePinRegister.mockResolvedValue({ recoveryKey: null, dek: 'REVL' });
        route('/auth/sso-encryption-setup', () => ok({ success: true, recoveryKey: 'LEGACY-KEY' }));
        renderGate({ mode: 'setup' });
        await typePin('correct-pin');
        await waitFor(() => expect(callTo('/auth/sso-encryption-setup')).toBeTruthy());
    });

    it('shows the server\'s reason when the legacy setup is refused', async () => {
        opaquePinRegister.mockRejectedValue(new Error('nope'));
        route('/auth/sso-encryption-setup', () => fail(400, { error: 'PIN too common' }));
        renderGate({ mode: 'setup' });
        await typePin('correct-pin');
        expect(await screen.findByText('PIN too common')).toBeInTheDocument();
    });

    // wrat: every message on this screen is a hardcoded English literal —
    // 'PIN must be at least 6 characters', 'PINs do not match', 'Setup failed',
    // 'Connection error', 'Incorrect PIN'. The headings around them ARE
    // translated, so a Dutch user gets a Dutch screen with English errors.
    // Hoort in stage L16 te veranderen (samen met de i18n-retrofit).
    it('reports a connection failure in untranslated English', async () => {
        opaquePinRegister.mockRejectedValue(new Error('nope'));
        route('/auth/sso-encryption-setup', () => Promise.reject(new Error('offline')));
        renderGate({ mode: 'setup' });
        await typePin('correct-pin');
        expect(await screen.findByText('Connection error')).toBeInTheDocument();
    });
});

describe('unlocking with an existing PIN', () => {
    it('asks only for the PIN — no confirmation field', () => {
        renderGate({ mode: 'unlock' });
        expect(screen.getByText('Unlock Your Data')).toBeInTheDocument();
        expect(screen.getByTestId('encryption-pin')).toBeInTheDocument();
        expect(screen.queryByTestId('encryption-pin-confirm')).toBeNull();
    });

    it('refuses an empty PIN without any request', async () => {
        const user = userEvent.setup();
        renderGate({ mode: 'unlock' });
        await user.click(screen.getByTestId('encryption-submit'));
        expect(screen.getByText('Please enter your encryption PIN')).toBeInTheDocument();
        expect(opaquePinLogin).not.toHaveBeenCalled();
    });

    it('lets you in when OPAQUE accepts the PIN, without contacting the legacy route', async () => {
        opaquePinLogin.mockResolvedValue({ success: true });
        const { onComplete } = renderGate({ mode: 'unlock' });
        await typePin('correct-pin');
        await waitFor(() => expect(onComplete).toHaveBeenCalled());
        expect(callTo('/auth/sso-encryption-unlock')).toBeFalsy();
    });

    // Deliberate, and load-bearing: an account still on kdfMode
    // 'legacy_argon2' has no opaqueRecord, and returning early here trapped it
    // in a reload loop. The fall-through is the fix — pinned so it stays.
    it('falls through to the legacy route when OPAQUE says the account has no record', async () => {
        opaquePinLogin.mockResolvedValue({ needsSetup: true });
        route('/auth/sso-encryption-unlock', () => ok({ success: true }));
        const { onComplete } = renderGate({ mode: 'unlock' });
        await typePin('correct-pin');
        await waitFor(() => expect(callTo('/auth/sso-encryption-unlock')).toBeTruthy());
        expect(bodyOf(callTo('/auth/sso-encryption-unlock'))).toEqual({ pin: 'correct-pin' });
        expect(onComplete).toHaveBeenCalled();
    });

    it('moves a PIN the legacy route opened to OPAQUE when the server offers it', async () => {
        opaquePinLogin.mockResolvedValue({ legacy: true });
        route('/auth/sso-encryption-unlock', () => ok({ success: true, opaqueMigration: { dek: 'REVL' } }));
        const { onComplete } = renderGate({ mode: 'unlock' });
        await typePin('correct-pin');
        await waitFor(() => expect(onComplete).toHaveBeenCalled());
        expect(opaquePinRegister).toHaveBeenCalledWith('correct-pin', 'REVL');
    });

    it('lets you in even when that move fails; the next unlock offers it again', async () => {
        opaquePinLogin.mockResolvedValue({ legacy: true });
        opaquePinRegister.mockRejectedValue(new Error('network'));
        route('/auth/sso-encryption-unlock', () => ok({ success: true, opaqueMigration: { dek: 'REVL' } }));
        const { onComplete } = renderGate({ mode: 'unlock' });
        await typePin('correct-pin');
        await waitFor(() => expect(onComplete).toHaveBeenCalled());
    });

    it('says the PIN is wrong when it does not open over OPAQUE, without trying the legacy route', async () => {
        opaquePinLogin.mockRejectedValue(Object.assign(new Error('Invalid PIN'), { code: 'invalid_pin' }));
        const { onComplete } = renderGate({ mode: 'unlock' });
        await typePin('wrong-pin');
        expect(await screen.findByText('Incorrect PIN')).toBeInTheDocument();
        expect(callTo('/auth/sso-encryption-unlock')).toBeFalsy();
        expect(onComplete).not.toHaveBeenCalled();
    });

    it('shows the server\'s reason for refusing the PIN', async () => {
        opaquePinLogin.mockResolvedValue({ legacy: true });
        route('/auth/sso-encryption-unlock', () => fail(401, { error: 'Incorrect PIN' }));
        const { onComplete } = renderGate({ mode: 'unlock' });
        await typePin('wrong-pin');
        expect(await screen.findByText('Incorrect PIN')).toBeInTheDocument();
        expect(onComplete).not.toHaveBeenCalled();
    });

    it('offers the recovery key as a way out, with a new PIN', async () => {
        const user = userEvent.setup();
        renderGate({ mode: 'unlock' });
        await user.click(screen.getByText('Forgot your PIN? Use recovery key'));
        expect(screen.getByText('Recover Your Account')).toBeInTheDocument();
        expect(screen.getByPlaceholderText('Paste your recovery key here')).toBeInTheDocument();
    });
});

describe('recovering with the recovery key', () => {
    const openRecovery = async () => {
        const user = userEvent.setup();
        const rendered = renderGate({ mode: 'unlock' });
        await user.click(screen.getByText('Forgot your PIN? Use recovery key'));
        return rendered;
    };

    const fillRecovery = async (key, pin, confirm = pin) => {
        const user = userEvent.setup();
        await user.clear(screen.getByPlaceholderText('Paste your recovery key here'));
        await user.paste(key);
        await user.clear(screen.getByPlaceholderText('Minimum 6 characters'));
        await user.paste(pin);
        await user.clear(screen.getByPlaceholderText('Confirm your new PIN'));
        await user.paste(confirm);
        await user.click(screen.getByText('Recover & Set New PIN'));
    };

    it('refuses an empty recovery key', async () => {
        const user = userEvent.setup();
        await openRecovery();
        await user.click(screen.getByText('Recover & Set New PIN'));
        expect(screen.getByText('Please enter your recovery key')).toBeInTheDocument();
        expect(authFetch).not.toHaveBeenCalled();
    });

    it('refuses a new PIN under six characters', async () => {
        await openRecovery();
        await fillRecovery('AAAA-BBBB', '123');
        expect(screen.getByText('New PIN must be at least 6 characters')).toBeInTheDocument();
        expect(authFetch).not.toHaveBeenCalled();
    });

    it('posts the trimmed key with the new PIN and shows the fresh recovery key', async () => {
        route('/auth/sso-recovery', () => ok({ success: true, recoveryKey: 'NEW-KEY-1234' }));
        await openRecovery();
        await fillRecovery('  AAAA-BBBB  ', 'brand-new-pin');
        await waitFor(() => expect(callTo('/auth/sso-recovery')).toBeTruthy());
        expect(bodyOf(callTo('/auth/sso-recovery'))).toEqual({
            recoveryKey: 'AAAA-BBBB', newPin: 'brand-new-pin',
        });
        expect(await screen.findByTestId('encryption-recovery-key')).toHaveTextContent('NEW-KEY-1234');
    });

    it('shows the server\'s reason for refusing the recovery key', async () => {
        route('/auth/sso-recovery', () => fail(400, { error: 'Recovery key does not match' }));
        await openRecovery();
        await fillRecovery('AAAA-BBBB', 'brand-new-pin');
        expect(await screen.findByText('Recovery key does not match')).toBeInTheDocument();
    });

    it('walks back to PIN entry, forgetting what was typed', async () => {
        const user = userEvent.setup();
        await openRecovery();
        await user.clear(screen.getByPlaceholderText('Paste your recovery key here'));
        await user.type(screen.getByPlaceholderText('Paste your recovery key here'), 'AAAA');
        await user.click(screen.getByText('Back to PIN entry'));
        expect(screen.getByText('Unlock Your Data')).toBeInTheDocument();
        await user.click(screen.getByText('Forgot your PIN? Use recovery key'));
        expect(screen.getByPlaceholderText('Paste your recovery key here')).toHaveValue('');
    });
});

describe('the recovery-key screen the e2e suite has to click through', () => {
    it('shows a key handed down as a prop, with the warning and the only exit', async () => {
        const user = userEvent.setup();
        const { onComplete } = renderGate({ mode: 'recovery', recoveryKeyProp: 'PROP-KEY-9999' });
        expect(screen.getByTestId('encryption-recovery-key')).toHaveTextContent('PROP-KEY-9999');
        expect(screen.getByText(/permanently inaccessible/)).toBeInTheDocument();
        await user.click(screen.getByTestId('encryption-recovery-saved'));
        expect(onComplete).toHaveBeenCalled();
    });

    // The Playwright gate helpers match this button by its English label
    // (/saved my recovery key/i). The id above is the stable hook; the label is
    // pinned here so a copy change cannot silently break the suite.
    it('keeps the label the Playwright gate helpers match on', () => {
        renderGate({ mode: 'recovery', recoveryKeyProp: 'PROP-KEY-9999' });
        expect(screen.getByTestId('encryption-recovery-saved'))
            .toHaveTextContent("I've saved my recovery key — Continue");
    });

    // wrat: the key screen takes over from every mode, and its only control is
    // "Continue" — no confirmation, no second showing, and the copy button is
    // the sole way to keep it. Same shape as the operator's recovery-key modal
    // on the login screen. Hoort in stage L16 te veranderen.
    it('offers no way back and no second chance', () => {
        renderGate({ mode: 'recovery', recoveryKeyProp: 'PROP-KEY-9999' });
        expect(screen.getByTestId('encryption-recovery-key')).toBeInTheDocument();
        expect(screen.queryByTestId('encryption-pin')).toBeNull();
        expect(screen.queryByText(/Back/i)).toBeNull();
    });
});
