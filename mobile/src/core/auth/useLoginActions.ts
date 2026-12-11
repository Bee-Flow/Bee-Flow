/**
 * Password sign-in (OPAQUE first, the move to it at the next sign-in) and MFA, with the busy flag, the OPAQUE progress
 * and the error message the sign-in screens render. Split out of AuthProvider;
 * which stage a login answer leads to is decided in session.ts.
 */

import { useCallback, useRef, useState } from 'react';

import { InvalidCredentialsError, verifyMfaLogin } from './api';
import { afterPasswordAnswer, signInWithPassword } from './passwordSignIn';
import { stageForLoginResult } from './session';
import type { AuthStage, LoginResponse } from './types';
import * as vault from './vault';

interface LoginEffects {
    setStage: (stage: AuthStage) => void;
    /** Hold a recovery key the server minted during this sign-in. */
    setPendingRecoveryKey: (key: string) => void;
    /** Called on entering the signed-in stage. */
    onSignedIn: () => void;
}

export interface LoginActions {
    signIn: (username: string, password: string) => Promise<void>;
    submitMfaCode: (code: string) => Promise<void>;
    busy: boolean;
    setBusy: (busy: boolean) => void;
    keyProgress: number | null;
    error: string | null;
    clearError: () => void;
}

export function useLoginActions({ setStage, setPendingRecoveryKey, onSignedIn }: LoginEffects): LoginActions {
    const [busy, setBusy] = useState(false);
    const [keyProgress, setKeyProgress] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    /** The DEK of an OPAQUE sign-in that still owes its second factor. */
    const pendingDek = useRef<string | null>(null);
    /** The credentials of a sign-in that still owes its second factor, for the move after it. */
    const pendingCredentials = useRef<{ username: string; password: string } | null>(null);

    const enter = useCallback(
        (next: AuthStage) => {
            setStage(next);
            if (next.kind === 'signed-in') onSignedIn();
        },
        [setStage, onSignedIn],
    );

    const applyLoginResult = useCallback(
        (result: LoginResponse, username: string) => {
            if (result.recoveryKey) setPendingRecoveryKey(result.recoveryKey);
            enter(stageForLoginResult(result, username, 'Sign-in failed.'));
        },
        [enter, setPendingRecoveryKey],
    );

    const signIn = useCallback(
        async (username: string, password: string) => {
            setBusy(true);
            setError(null);
            try {
                // OPAQUE first, the password route after (passwordSignIn.ts).
                const { answer, dek } = await signInWithPassword(username, password, setKeyProgress);
                if (answer.mfaRequired) {
                    // Held back until the code is accepted: a key in the vault with no session
                    // behind it is a key for nobody. The password waits too: a legacy sign-in
                    // finished by its code may still offer the move to OPAQUE.
                    pendingDek.current = dek;
                    pendingCredentials.current = { username, password };
                    enter({ kind: 'mfa-required', username, methods: answer.mfaMethods });
                    return;
                }
                if (dek) vault.setDek(dek);
                applyLoginResult(answer, username);
            } catch (err) {
                setError(
                    err instanceof InvalidCredentialsError
                        ? 'Invalid credentials.'
                        : (err as Error)?.message || 'Sign-in failed.',
                );
                throw err;
            } finally {
                setBusy(false);
                setKeyProgress(null);
            }
        },
        [applyLoginResult, enter],
    );

    const submitMfaCode = useCallback(
        async (code: string) => {
            setBusy(true);
            setError(null);
            try {
                const result = await verifyMfaLogin(code);
                if (result.recoveryKey) setPendingRecoveryKey(result.recoveryKey);
                if (result.success && result.user) {
                    // The key an OPAQUE first factor unwrapped, now that the
                    // session exists.
                    if (pendingDek.current) vault.setDek(pendingDek.current);
                    pendingDek.current = null;
                    const pending = pendingCredentials.current;
                    pendingCredentials.current = null;
                    if (pending) await afterPasswordAnswer(pending.username, pending.password, result);
                    enter({ kind: 'signed-in', user: result.user });
                    return;
                }
                throw new Error(result.error || 'That code was not accepted.');
            } catch (err) {
                setError((err as Error)?.message || 'That code was not accepted.');
                throw err;
            } finally {
                setBusy(false);
            }
        },
        [enter, setPendingRecoveryKey],
    );

    const clearError = useCallback(() => setError(null), []);

    return { signIn, submitMfaCode, busy, setBusy, keyProgress, error, clearError };
}
