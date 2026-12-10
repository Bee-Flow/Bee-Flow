/**
 * OPAQUE v2 in the browser: password sign-in, the move of a legacy account, and the encryption
 * PIN, without the server ever seeing the password or the PIN.
 *
 * The protocol is @serenity-kit/opaque; the DEK is wrapped with shared/opaqueKeys, the code the
 * server and the phone run too. Every call goes through the transport seal. At a sign-in or an
 * unlock the DEK goes to the server's session inside the sealed finish request, under one more
 * layer keyed by the OPAQUE session key; the session key itself never leaves the browser.
 */

import * as opaque from '@serenity-kit/opaque';
import {
    PURPOSES, DEK_BYTES, RECOVERY_SALT_BYTES, generateRecoveryKey, sealDekForSession, toHex, unwrapDek, wipe,
    wrapDek, wrapKeyFromExport, recoveryWrapKey,
} from '@shared/opaqueKeys/index.mjs';
import { apiFetch } from '../api/typedRequest';
import { logger } from '../utils/logger';

const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));
const toB64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromB64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** The server's refusal as an Error carrying its `code` (e.g. reauth_required). */
async function refusal(res: Response, fallback: string): Promise<Error & { code?: string }> {
    const body = await res.json().catch(() => ({})) as { error?: string; code?: string };
    return Object.assign(new Error(body.error || fallback), { code: body.code });
}

// ============================================================
// Which way an account signs in, remembered per name on this device
// ============================================================

const SCHEME_KEY = 'bf.signInScheme';
export type SignInScheme = 'opaque' | 'legacy';

/** The name as a key: a digest, so the list of names typed here is not kept in clear. */
async function nameKey(username: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(username.trim().toLowerCase()));
    return toHex(new Uint8Array(digest)).slice(0, 32);
}

function readSchemes(): Record<string, SignInScheme> {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(SCHEME_KEY) || '{}');
        return parsed && typeof parsed === 'object' ? parsed as Record<string, SignInScheme> : {};
    } catch {
        return {};
    }
}

/** What this device last saw the account sign in with, or null. */
export async function rememberedScheme(username: string): Promise<SignInScheme | null> {
    return readSchemes()[await nameKey(username)] ?? null;
}

export async function rememberScheme(username: string, scheme: SignInScheme): Promise<void> {
    try {
        const schemes = readSchemes();
        schemes[await nameKey(username)] = scheme;
        localStorage.setItem(SCHEME_KEY, JSON.stringify(schemes));
    } catch (err) {
        // A private window without storage: OPAQUE is simply tried first again.
        logger.debug('[opaque] could not remember the sign-in scheme', err);
    }
}

// ============================================================
// Password
// ============================================================

/** A sign-in over OPAQUE: the server's answer to the finish, or `no-match` when the password did not open. */
export type OpaqueLoginResult =
    | { kind: 'no-match' }
    | { kind: 'answer'; ok: boolean; status: number; body: Record<string, unknown> };

/**
 * Sign in over OPAQUE. `no-match` means the password did not verify here: a wrong password, or an
 * account that is not on OPAQUE yet (the caller then tries the password route with the same
 * `loginAttemptId`, so the attempt counts once).
 */
export async function opaqueLogin(username: string, password: string, loginAttemptId: string): Promise<OpaqueLoginResult> {
    await opaque.ready;
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
    const startRes = await apiFetch('POST /auth/opaque/v2/login/start', {
        body: { username, startLoginRequest, loginAttemptId }, sealed: 'opaque.login.start',
    });
    if (!startRes.ok) {
        return { kind: 'answer', ok: false, status: startRes.status, body: await startRes.json().catch(() => ({})) };
    }
    const { loginResponse, loginId, wrappedDEK } = await startRes.json() as { loginResponse: string; loginId: string; wrappedDEK: unknown };

    const done = opaque.client.finishLogin({ clientLoginState, loginResponse, password });
    if (!done) return { kind: 'no-match' };

    const dek = unwrapDek(wrappedDEK, wrapKeyFromExport(done.exportKey, PURPOSES.password), PURPOSES.password);
    const sealedDEK = dek ? sealDekForSession(dek, done.sessionKey, loginId, random) : null;
    wipe(dek);
    const finishRes = await apiFetch('POST /auth/opaque/v2/login/finish', {
        body: { loginId, finishLoginRequest: done.finishLoginRequest, sealedDEK }, sealed: 'opaque.login.finish',
    });
    return { kind: 'answer', ok: finishRes.ok, status: finishRes.status, body: await finishRes.json().catch(() => ({})) };
}

/**
 * Register the password over OPAQUE with `dekB64` wrapped under it: the move a legacy sign-in
 * offered (same password, same DEK), or a password change right after an OPAQUE sign-in.
 */
export async function registerOpaquePassword(password: string, dekB64: string | null): Promise<void> {
    await opaque.ready;
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password });
    const startRes = await apiFetch('POST /auth/opaque/v2/register/start', { body: { registrationRequest }, sealed: 'opaque.register.start' });
    if (!startRes.ok) throw await refusal(startRes, 'Registration start failed');
    const { registrationResponse } = await startRes.json() as { registrationResponse: string };
    const { registrationRecord, exportKey } = opaque.client.finishRegistration({ clientRegistrationState, registrationResponse, password });

    const dek = dekB64 ? fromB64(dekB64) : null;
    const wrappedDEK = dek ? wrapDek(dek, wrapKeyFromExport(exportKey, PURPOSES.password), PURPOSES.password, random) : null;
    wipe(dek);
    const finishRes = await apiFetch('POST /auth/opaque/v2/register/finish', {
        body: { registrationRecord, wrappedDEK }, sealed: 'opaque.register.finish',
    });
    if (!finishRes.ok) throw await refusal(finishRes, 'Registration finish failed');
}

/** What a password change over OPAQUE came to. `legacy`: the account is not on OPAQUE; use the password route. */
export type OpaqueChangeResult = 'changed' | 'legacy' | 'wrong-password';

/**
 * Change the password of an account on OPAQUE, from inside its session: prove the current password
 * over OPAQUE (a `reauth` finish: no new session, no second factor again), open the key with it,
 * and register the new password with the same key. The new password's rules are checked by the
 * caller: the server never sees it.
 */
export async function changeOpaquePassword(oldPassword: string, newPassword: string): Promise<OpaqueChangeResult> {
    // Only an answer that says OPAQUE takes this way; anything else leaves it to the password route.
    const statusRes = await apiFetch('GET /auth/opaque/status');
    const status = statusRes.ok ? await statusRes.json().catch(() => ({})) as { kdfMode?: string } : {};
    if (status.kdfMode !== 'opaque_v2') return 'legacy';
    const me = await (await apiFetch('GET /auth/user')).json() as { user?: { id?: string } };
    const userId = me.user?.id;
    if (!userId) throw new Error('Not signed in');

    await opaque.ready;
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: oldPassword });
    const startRes = await apiFetch('POST /auth/opaque/v2/login/start', { body: { username: userId, startLoginRequest }, sealed: 'opaque.login.start' });
    if (!startRes.ok) throw await refusal(startRes, 'Password check failed');
    const { loginResponse, loginId, wrappedDEK } = await startRes.json() as { loginResponse: string; loginId: string; wrappedDEK: unknown };
    const done = opaque.client.finishLogin({ clientLoginState, loginResponse, password: oldPassword });
    if (!done) return 'wrong-password';

    const finishRes = await apiFetch('POST /auth/opaque/v2/login/finish', {
        body: { loginId, finishLoginRequest: done.finishLoginRequest, reauth: true }, sealed: 'opaque.login.finish',
    });
    if (!finishRes.ok) throw await refusal(finishRes, 'Password check failed');
    const dek = unwrapDek(wrappedDEK, wrapKeyFromExport(done.exportKey, PURPOSES.password), PURPOSES.password);
    const dekB64 = dek ? toB64(dek) : null;
    wipe(dek);
    await registerOpaquePassword(newPassword, dekB64);
    return 'changed';
}

// ============================================================
// The encryption PIN
// ============================================================

/**
 * Register the PIN over OPAQUE. Without `existingDekB64` this is a first PIN: the DEK, the
 * recovery key and its salt are made here, and the recovery key comes back to show once. With
 * it, the PIN a legacy unlock just opened moves (same DEK, the recovery key stays as it is).
 */
export async function opaquePinRegister(pin: string, existingDekB64: string | null = null, confirmReplace = false): Promise<{ recoveryKey: string | null; dek: string }> {
    await opaque.ready;
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ password: pin });
    const startRes = await apiFetch('POST /auth/opaque/v2/pin/register/start', { body: { registrationRequest }, sealed: 'opaque.pin.register.start' });
    if (!startRes.ok) throw await refusal(startRes, 'PIN registration start failed');
    const { registrationResponse } = await startRes.json() as { registrationResponse: string };
    const { registrationRecord, exportKey } = opaque.client.finishRegistration({ clientRegistrationState, registrationResponse, password: pin });

    const dek = existingDekB64 ? fromB64(existingDekB64) : random(DEK_BYTES);
    const wrappedDEK = wrapDek(dek, wrapKeyFromExport(exportKey, PURPOSES.pin), PURPOSES.pin, random);
    let recoveryKey: string | null = null;
    let recovery: { recoveryWrappedDEK: ReturnType<typeof wrapDek>; recoverySalt: string; sessionDek: string } | Record<string, never> = {};
    if (!existingDekB64) {
        const fresh = generateRecoveryKey(random);
        const salt = random(RECOVERY_SALT_BYTES);
        recovery = {
            recoveryWrappedDEK: wrapDek(dek, recoveryWrapKey(fresh.raw, salt), PURPOSES.recovery, random),
            recoverySalt: toHex(salt),
            sessionDek: toB64(dek),
        };
        recoveryKey = fresh.formatted;
        wipe(fresh.raw);
    }
    const finishRes = await apiFetch('POST /auth/opaque/v2/pin/register/finish', {
        body: { registrationRecord, wrappedDEK, ...recovery, ...(confirmReplace ? { confirmReplace: true } : {}) },
        sealed: 'opaque.pin.register.finish',
    });
    if (!finishRes.ok) throw await refusal(finishRes, 'PIN registration finish failed');
    const dekB64 = toB64(dek);
    wipe(dek);
    return { recoveryKey, dek: dekB64 };
}

/** A PIN unlock: the key is in the session after `success`; `legacy` and `needsSetup` send the caller elsewhere. */
export type PinLoginResult = { success: true } | { legacy: true } | { needsSetup: true };

export async function opaquePinLogin(pin: string): Promise<PinLoginResult> {
    await opaque.ready;
    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password: pin });
    const startRes = await apiFetch('POST /auth/opaque/v2/pin/login/start', { body: { startLoginRequest }, sealed: 'opaque.pin.login.start' });
    if (!startRes.ok) throw await refusal(startRes, 'PIN login start failed');
    const start = await startRes.json() as { legacy?: true; needsSetup?: true; loginResponse?: string; loginId?: string; wrappedDEK?: unknown };
    if (start.legacy) return { legacy: true };
    if (start.needsSetup || !start.loginResponse || !start.loginId) return { needsSetup: true };

    const done = opaque.client.finishLogin({ clientLoginState, loginResponse: start.loginResponse, password: pin });
    if (!done) throw Object.assign(new Error('Invalid PIN'), { code: 'invalid_pin' });
    const dek = unwrapDek(start.wrappedDEK, wrapKeyFromExport(done.exportKey, PURPOSES.pin), PURPOSES.pin);
    const sealedDEK = dek ? sealDekForSession(dek, done.sessionKey, start.loginId, random) : null;
    wipe(dek);
    const finishRes = await apiFetch('POST /auth/opaque/v2/pin/login/finish', {
        body: { loginId: start.loginId, finishLoginRequest: done.finishLoginRequest, sealedDEK }, sealed: 'opaque.pin.login.finish',
    });
    if (!finishRes.ok) throw await refusal(finishRes, 'PIN login finish failed');
    return { success: true };
}
