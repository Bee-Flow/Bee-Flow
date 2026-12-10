/**
 * The sign-in actions: each login answer enters the right stage, a recovery
 * key is never swallowed, and a failure leaves a sentence for the screen and
 * the busy flag down.
 */

import { act, renderHook } from '@testing-library/react-native';

import {
    InvalidCredentialsError, opaqueLogin, passwordLogin, registerOpaquePassword, rememberScheme, rememberedScheme, verifyMfaLogin,
} from './api';
import type { User } from './types';
import { useLoginActions } from './useLoginActions';
import * as vault from './vault';

jest.mock('./api', () => ({
    ...jest.requireActual('./api'),
    passwordLogin: jest.fn(),
    // An account not on OPAQUE by default: the password does not open there.
    opaqueLogin: jest.fn(async () => null),
    registerOpaquePassword: jest.fn(async () => undefined),
    rememberScheme: jest.fn(async () => undefined),
    rememberedScheme: jest.fn(async () => null),
    verifyMfaLogin: jest.fn(),
}));
jest.mock('./vault', () => ({ setDek: jest.fn() }));

const ADA: User = { id: 'u1', displayName: 'Ada', isAdmin: false, role: 'user', provider: 'local' };

async function setup() {
    const effects = { setStage: jest.fn(), setPendingRecoveryKey: jest.fn(), onSignedIn: jest.fn() };
    const hook = await renderHook(() => useLoginActions(effects));
    return { ...hook, ...effects };
}

beforeEach(() => {
    jest.clearAllMocks();
    (opaqueLogin as jest.Mock).mockResolvedValue(null);
    (rememberedScheme as jest.Mock).mockResolvedValue(null);
    (registerOpaquePassword as jest.Mock).mockResolvedValue(undefined);
});

describe('useLoginActions', () => {
    it('enters the stage a password login answers, and keeps its recovery key', async () => {
        (passwordLogin as jest.Mock).mockResolvedValue({ success: true, user: ADA, recoveryKey: 'rk' });
        const { result, setStage, setPendingRecoveryKey, onSignedIn } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        expect(setPendingRecoveryKey).toHaveBeenCalledWith('rk');
        expect(setStage).toHaveBeenCalledWith({ kind: 'signed-in', user: ADA });
        expect(onSignedIn).toHaveBeenCalled();
        expect(result.current.busy).toBe(false);
    });

    it('does not load permissions for a stage short of signed in', async () => {
        (passwordLogin as jest.Mock).mockResolvedValue({ mfaRequired: true });
        const { result, setStage, onSignedIn } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        expect(setStage).toHaveBeenCalledWith({ kind: 'mfa-required', username: 'ada' });
        expect(onSignedIn).not.toHaveBeenCalled();
    });

    it('signs in over OPAQUE first, unlocks the vault, and never calls the password route', async () => {
        (opaqueLogin as jest.Mock).mockResolvedValue({ answer: { success: true, user: ADA }, dek: 'dek' });
        const { result, setStage } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        expect(vault.setDek).toHaveBeenCalledWith('dek');
        expect(setStage).toHaveBeenCalledWith({ kind: 'signed-in', user: ADA });
        expect(passwordLogin).not.toHaveBeenCalled();
        expect(rememberScheme).toHaveBeenCalledWith('ada', 'opaque');
        expect(result.current.keyProgress).toBeNull();
    });

    it('goes on to the password route with the same attempt id when the password does not open over OPAQUE', async () => {
        (passwordLogin as jest.Mock).mockResolvedValue({ success: true, user: ADA });
        const { result } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        const attemptId = (opaqueLogin as jest.Mock).mock.calls[0][2];
        expect(attemptId).toMatch(/^[0-9a-f]{32}$/);
        expect(passwordLogin).toHaveBeenCalledWith('ada', 'pw', attemptId);
        expect(rememberScheme).toHaveBeenCalledWith('ada', 'legacy');
    });

    it('makes the move a legacy sign-in offers, and still signs in when it fails', async () => {
        (passwordLogin as jest.Mock).mockResolvedValue({ success: true, user: ADA, opaqueMigration: { dek: 'REVL' } });
        const { result, setStage } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        expect(registerOpaquePassword).toHaveBeenCalledWith('pw', 'REVL', expect.any(Function));
        expect(rememberScheme).toHaveBeenCalledWith('ada', 'opaque');

        (registerOpaquePassword as jest.Mock).mockRejectedValueOnce(new Error('network'));
        await act(() => result.current.signIn('ada', 'pw'));
        expect(rememberScheme).toHaveBeenLastCalledWith('ada', 'legacy');
        expect(setStage).toHaveBeenLastCalledWith({ kind: 'signed-in', user: ADA });
    });

    it('skips OPAQUE for an account this phone saw sign in the old way, and tries it after a refusal', async () => {
        (rememberedScheme as jest.Mock).mockResolvedValue('legacy');
        (passwordLogin as jest.Mock).mockRejectedValue(Object.assign(new Error('Invalid credentials'), { status: 401 }));
        (opaqueLogin as jest.Mock).mockResolvedValue({ answer: { success: true, user: ADA }, dek: 'dek' });
        const { result, setStage } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        expect((opaqueLogin as jest.Mock).mock.calls).toHaveLength(1);
        expect((opaqueLogin as jest.Mock).mock.calls[0][2]).toBe((passwordLogin as jest.Mock).mock.calls[0][2]);
        expect(setStage).toHaveBeenCalledWith({ kind: 'signed-in', user: ADA });
    });

    it('falls back to the password route when OPAQUE v2 is not there (an older server)', async () => {
        (opaqueLogin as jest.Mock).mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }));
        (passwordLogin as jest.Mock).mockResolvedValue({ success: true, user: ADA });
        const { result, setStage } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        expect(setStage).toHaveBeenCalledWith({ kind: 'signed-in', user: ADA });
    });

    it('holds an OPAQUE sign-in that owes its second factor, and unlocks the vault only once the code passes', async () => {
        (opaqueLogin as jest.Mock).mockResolvedValue({ answer: { mfaRequired: true, mfaMethods: ['totp'] }, dek: 'dek' });
        const { result, setStage, onSignedIn } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        expect(setStage).toHaveBeenCalledWith({ kind: 'mfa-required', username: 'ada', methods: ['totp'] });
        expect(vault.setDek).not.toHaveBeenCalled();
        expect(onSignedIn).not.toHaveBeenCalled();

        (verifyMfaLogin as jest.Mock).mockResolvedValueOnce({ success: true, user: ADA });
        await act(() => result.current.submitMfaCode('123456'));
        expect(vault.setDek).toHaveBeenCalledWith('dek');
        expect(setStage).toHaveBeenCalledWith({ kind: 'signed-in', user: ADA });
        expect(onSignedIn).toHaveBeenCalled();
    });

    it('makes the move a legacy sign-in offers once its second factor passes', async () => {
        (passwordLogin as jest.Mock).mockResolvedValue({ mfaRequired: true, mfaMethods: ['totp'] });
        const { result } = await setup();
        await act(() => result.current.signIn('ada', 'pw'));
        expect(registerOpaquePassword).not.toHaveBeenCalled();
        (verifyMfaLogin as jest.Mock).mockResolvedValueOnce({ success: true, user: ADA, opaqueMigration: { dek: 'REVL' } });
        await act(() => result.current.submitMfaCode('123456'));
        expect(registerOpaquePassword).toHaveBeenCalledWith('pw', 'REVL', undefined);
    });

    it('says "Invalid credentials." for wrong credentials and rethrows', async () => {
        (passwordLogin as jest.Mock).mockRejectedValue(new InvalidCredentialsError());
        const { result } = await setup();
        await act(async () => {
            await expect(result.current.signIn('ada', 'nope')).rejects.toBeInstanceOf(InvalidCredentialsError);
        });
        expect(result.current.error).toBe('Invalid credentials.');
        expect(result.current.busy).toBe(false);
        await act(async () => result.current.clearError());
        expect(result.current.error).toBeNull();
    });

    it('signs in on an accepted MFA code and reports a refused one', async () => {
        (verifyMfaLogin as jest.Mock).mockResolvedValueOnce({ success: true, user: ADA });
        const { result, setStage } = await setup();
        await act(() => result.current.submitMfaCode('123456'));
        expect(setStage).toHaveBeenCalledWith({ kind: 'signed-in', user: ADA });

        (verifyMfaLogin as jest.Mock).mockResolvedValueOnce({ success: false });
        await act(async () => {
            await expect(result.current.submitMfaCode('000000')).rejects.toThrow('That code was not accepted.');
        });
        expect(result.current.error).toBe('That code was not accepted.');
    });
});
