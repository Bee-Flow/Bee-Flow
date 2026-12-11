/**
 * The sign-in endpoints, in the order the server expects them.
 *
 * The same sequence as agent-hub (src/pages/login/passwordSignIn.ts, src/lib/opaque.ts):
 *
 *   1. OPAQUE v2 first (/auth/opaque/v2/login/start + finish, sealed), unless this phone saw the
 *      account sign in the old way last time. The phone cannot tell an account not on OPAQUE yet
 *      from a wrong password (the server answers an unknown name like a real one), so a password
 *      that does not open over OPAQUE goes on to step 2.
 *   2. POST /auth/admin-login with the password, sealed, with the attempt id of step 1 so the
 *      attempt counts once. A sealed legacy answer may offer the move (`opaqueMigration`): the phone
 *      registers the same password over OPAQUE with the same key, in the same session.
 *
 * `mfaRequired` on either path means the password was verified and a second factor is owed →
 * POST /auth/mfa/verify-login. The DEK the phone unwrapped waits in memory across that step.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { api } from '@/core/api/client';
import { fromBase64, toBase64 } from '@/core/crypto/keys';
import * as opaque from '@/core/crypto/opaque';
import { PURPOSES, sealDekForSession, toHex, unwrapDek, wipe, wrapDek, wrapKeyFromExport } from '@/core/crypto/opaqueKeys';

import {
    readCurrentUser,
    readLoginResponse,
    readOpaqueLoginStart,
    readPermissions,
} from './readers';
import type { CurrentUserResponse, LoginResponse, PermissionsResponse } from './types';


export async function fetchCurrentUser(signal?: AbortSignal): Promise<CurrentUserResponse> {
    // Retries on purpose, unlike the login calls below. This is the first
    // request of a cold start, made the instant the app is opened — which on a
    // phone is routinely the instant before the radio has associated. It used
    // to run with `retry: false`, so one unlucky packet at launch put a signed-
    // in user at the login screen. The backoff costs a few hundred milliseconds
    // in the bad case and nothing in the good one, and there is no throttle
    // here to trip: /auth/user is a read.
    return readCurrentUser(await api.get<unknown>('/auth/user', { signal }));
}

export async function fetchPermissions(signal?: AbortSignal): Promise<PermissionsResponse | null> {
    return readPermissions(await api.get<unknown>('/auth/my-permissions', { signal }));
}

/**
 * Step 2. Note `retry: false`: a login attempt is rate-limited and
 * throttled per identifier (server/auth/loginThrottle.js), so silently
 * retrying a 500 would spend the user's attempts and could lock them out.
 * `loginAttemptId`: the OPAQUE try before it already counted this attempt.
 */
export async function passwordLogin(username: string, password: string, loginAttemptId?: string): Promise<LoginResponse> {
    return readLoginResponse(
        await api.post<unknown>(
            '/auth/admin-login',
            { username, password, ...(loginAttemptId ? { loginAttemptId } : {}) },
            { retry: false, sealed: 'auth.admin-login' },
        ),
    );
}

export async function verifyMfaLogin(code: string): Promise<LoginResponse> {
    return readLoginResponse(
        await api.post<unknown>('/auth/mfa/verify-login', { code }, { retry: false, sealed: 'auth.mfa-verify-login' }),
    );
}

/** A sign-in over OPAQUE: the server's answer, or `null` when the password did not open here. */
export interface OpaqueLoginResult {
    answer: LoginResponse;
    /** The unwrapped data encryption key, base64. Held only in memory by the vault. */
    dek: string | null;
}

/**
 * OPAQUE v2 sign-in, step 1. The server never sees the password; the DEK goes to its session
 * inside the sealed finish request under one more layer keyed by the OPAQUE session key (the
 * server needs it in memory to run AI over the user's own data). The session key stays here.
 * `null`: the password did not verify on the phone (a wrong one, or an account not on OPAQUE).
 * A refused finish throws, like the password route.
 */
export async function opaqueLogin(
    username: string,
    password: string,
    loginAttemptId: string,
    /**
     * Reports 0..1 while the key-stretching runs. That step is Argon2id at
     * 64 MiB in pure JavaScript — the single slowest thing the app does, and
     * measurably slower on Hermes than the ~1 s it costs on a desktop V8. The
     * sign-in screen shows this so the wait is legible instead of looking like
     * a frozen button.
     */
    onProgress?: (fraction: number) => void,
): Promise<OpaqueLoginResult | null> {
    const { clientLoginState, startLoginRequest } = await opaque.startLoginAsync({ password });
    const start = readOpaqueLoginStart(
        await api.post<unknown>('/auth/opaque/v2/login/start', { username, startLoginRequest, loginAttemptId }, { retry: false, sealed: 'opaque.login.start' }),
    );
    if (!start) throw new Error('The server did not answer the sign-in request.');

    const finished = await opaque.finishLoginAsync({ clientLoginState, loginResponse: start.loginResponse, password, onProgress });
    if (!finished) return null;

    const dek = unwrapDek(start.wrappedDEK, wrapKeyFromExport(finished.exportKey, PURPOSES.password), PURPOSES.password);
    try {
        const sealedDEK = dek ? sealDekForSession(dek, finished.sessionKey, start.loginId) : null;
        const answer = readLoginResponse(
            await api.post<unknown>(
                '/auth/opaque/v2/login/finish',
                { loginId: start.loginId, finishLoginRequest: finished.finishLoginRequest, sealedDEK },
                { retry: false, sealed: 'opaque.login.finish' },
            ),
        );
        return { answer, dek: dek ? toBase64(dek) : null };
    } finally {
        wipe(dek);
    }
}

/**
 * Register the password over OPAQUE with the DEK wrapped under it: the move a legacy sign-in
 * offered (same password, same key). Runs inside the session that sign-in made.
 */
export async function registerOpaquePassword(password: string, dekB64: string | null, onProgress?: (fraction: number) => void): Promise<void> {
    const { clientRegistrationState, registrationRequest } = await opaque.startRegistrationAsync({ password });
    const started = await api.post<{ registrationResponse?: unknown }>(
        '/auth/opaque/v2/register/start', { registrationRequest }, { retry: false, sealed: 'opaque.register.start' },
    );
    if (typeof started?.registrationResponse !== 'string') throw new Error('The server did not answer the registration.');
    const { registrationRecord, exportKey } = await opaque.finishRegistrationAsync({
        clientRegistrationState, registrationResponse: started.registrationResponse, password, onProgress,
    });
    const dek = dekB64 ? fromBase64(dekB64) : null;
    try {
        const wrappedDEK = dek ? wrapDek(dek, wrapKeyFromExport(exportKey, PURPOSES.password), PURPOSES.password) : null;
        await api.post('/auth/opaque/v2/register/finish', { registrationRecord, wrappedDEK }, { retry: false, sealed: 'opaque.register.finish' });
    } finally {
        wipe(dek);
    }
}

/** What a password change over OPAQUE came to. `legacy`: the account is not on OPAQUE; use the password route. */
export type OpaqueChangeResult = 'changed' | 'legacy' | 'wrong-password';

/** The account's sign-in scheme as the server reports it, or null when it does not answer. */
async function kdfMode(): Promise<string | null> {
    try {
        const status = await api.get<{ kdfMode?: unknown }>('/auth/opaque/status', { retry: false });
        return typeof status?.kdfMode === 'string' ? status.kdfMode : null;
    } catch {
        return null;
    }
}

/**
 * Change the password of an account on OPAQUE, from inside its session (agent-hub src/lib/opaque.ts
 * changeOpaquePassword): prove the current password over OPAQUE (a `reauth` finish: no new session,
 * no second factor again), open the key with it, and register the new password with the same key.
 * Neither password reaches the server; the caller checks the new one's rules.
 */
export async function changeOpaquePassword(oldPassword: string, newPassword: string, onProgress?: (fraction: number) => void): Promise<OpaqueChangeResult> {
    // Only an answer that says OPAQUE takes this way; anything else leaves it to the password route.
    if ((await kdfMode()) !== 'opaque_v2') return 'legacy';
    const userId = (await fetchCurrentUser()).user?.id;
    if (!userId) throw new Error('Not signed in');

    const { clientLoginState, startLoginRequest } = await opaque.startLoginAsync({ password: oldPassword });
    const start = readOpaqueLoginStart(
        await api.post<unknown>('/auth/opaque/v2/login/start', { username: userId, startLoginRequest }, { retry: false, sealed: 'opaque.login.start' }),
    );
    if (!start) throw new Error('The server did not answer the password check.');
    const finished = await opaque.finishLoginAsync({ clientLoginState, loginResponse: start.loginResponse, password: oldPassword, onProgress });
    if (!finished) return 'wrong-password';

    await api.post(
        '/auth/opaque/v2/login/finish',
        { loginId: start.loginId, finishLoginRequest: finished.finishLoginRequest, reauth: true },
        { retry: false, sealed: 'opaque.login.finish' },
    );
    const dek = unwrapDek(start.wrappedDEK, wrapKeyFromExport(finished.exportKey, PURPOSES.password), PURPOSES.password);
    try {
        await registerOpaquePassword(newPassword, dek ? toBase64(dek) : null, onProgress);
    } finally {
        wipe(dek);
    }
    return 'changed';
}

// Which way an account signs in, remembered per name on this phone. The name is kept as a
// digest, so the list of names typed here is not stored in clear.
const SCHEME_KEY = 'bf.signInScheme';
export type SignInScheme = 'opaque' | 'legacy';

const nameKey = (username: string): string => toHex(sha256(new TextEncoder().encode(username.trim().toLowerCase()))).slice(0, 32);

async function readSchemes(): Promise<Record<string, SignInScheme>> {
    try {
        const parsed: unknown = JSON.parse((await AsyncStorage.getItem(SCHEME_KEY)) || '{}');
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, SignInScheme>) : {};
    } catch {
        return {};
    }
}

export async function rememberedScheme(username: string): Promise<SignInScheme | null> {
    return (await readSchemes())[nameKey(username)] ?? null;
}

export async function rememberScheme(username: string, scheme: SignInScheme): Promise<void> {
    try {
        const schemes = await readSchemes();
        schemes[nameKey(username)] = scheme;
        await AsyncStorage.setItem(SCHEME_KEY, JSON.stringify(schemes));
    } catch { /* storage refused: OPAQUE is simply tried first again */ }
}

export class InvalidCredentialsError extends Error {
    constructor() {
        // Wording matches the server's generic answer on purpose: the client
        // must not be more specific than the server about which half was wrong.
        super('Invalid credentials');
        this.name = 'InvalidCredentialsError';
    }
}

export async function logout(): Promise<void> {
    // Best-effort: a failed logout must still clear local state, or a user who
    // is offline can never sign out of their own device.
    try {
        await api.post('/auth/logout', undefined, { retry: false, timeoutMs: 8000 });
    } catch {
        /* local sign-out proceeds regardless */
    }
}
