/**
 * The encryption PIN — Bee Flow's zero-knowledge setup for accounts that sign
 * in through SSO.
 *
 * A password account wraps its key under the password itself (see
 * src/core/auth/api.ts opaqueLogin). An SSO account has no password this app
 * ever sees, so it gets a second, separate secret: the encryption PIN. Same
 * OPAQUE v2 protocol, different user identifier (`<userId>:pin` server-side),
 * and the one wrap format of shared/opaqueKeys (core/crypto/opaqueKeys) the
 * server and the browser use too.
 *
 * The same structure as agent-hub (src/lib/opaque.ts opaquePinRegister /
 * opaquePinLogin, src/pages/EncryptionSetup.tsx):
 *
 *   1. OPAQUE first, sealed. The PIN never leaves the device; the first set-up
 *      makes the key, the recovery key and its salt here.
 *   2. The legacy routes as a fallback: an account whose PIN is still checked by
 *      the server (`legacy: true` from /v2/pin/login/start), and any server or
 *      network that cannot do OPAQUE v2. A sealed legacy unlock may offer the
 *      move (`opaqueMigration`): the phone then registers the same key under the
 *      PIN over OPAQUE. A failed move leaves the PIN as it was.
 *
 * An older app calling the first OPAQUE version gets 410 there, and falls back
 * to the legacy routes the same way.
 */

import { api, ApiError, CLIENT_UPDATE_CODE } from '@/core/api/client';
import { fromBase64, toBase64 } from '@/core/crypto/keys';
import * as opaque from '@/core/crypto/opaque';
import {
    PURPOSES,
    RECOVERY_SALT_BYTES,
    freshBytes,
    generateRecoveryKey,
    recoveryWrapKey,
    sealDekForSession,
    toHex,
    unwrapDek,
    wipe,
    wrapDek,
    wrapKeyFromExport,
} from '@/core/crypto/opaqueKeys';
import { translate } from '@/core/i18n';

import { readPinLoginStart, readPinOutcome, readRegistrationStart } from './readers';

const DEK_BYTES = 32;

/**
 * Raised when the account already has a wrapped DEK and the server refused to
 * overwrite it (HTTP 409, `dek_already_exists`). Replacing it would orphan
 * every encrypted row the account owns, so this is surfaced as its own type
 * and the screen asks a very pointed question before retrying.
 */
export class EncryptionAlreadySetUpError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'EncryptionAlreadySetUpError';
    }
}

/**
 * The server answered the PIN set-up and said no (a step-up it wants first, too many attempts, a
 * body it would not take). Shown as it is: falling back to the legacy route after a refusal would
 * send the PIN to the server only to be refused again, under a message about something else.
 */
export class PinSetupRefusedError extends Error {
    readonly code: string | undefined;
    constructor(message: string, code?: string) {
        super(message);
        this.name = 'PinSetupRefusedError';
        this.code = code;
    }
}

/** Answers that mean this server cannot do the PIN over OPAQUE v2 at all: the legacy route is the way then. */
const OPAQUE_UNAVAILABLE = new Set([404, 405, 410, 501, 503]);


/** "HTTP 503" and the like: a client's stand-in for a missing message, not a sentence from the server. */
function isBareHttpStatus(text: string): boolean {
    if (text.length !== 8 || !text.startsWith('HTTP ')) return false;
    for (const ch of text.slice(5)) if (ch < '0' || ch > '9') return false;
    return true;
}
/**
 * A server refusal of a PIN set-up as the error to show, or null when `err` is not one (a network
 * failure, an older server). An update request stays the ApiError the error screen knows.
 */
function setupRefusal(err: unknown, { opaqueRoute }: { opaqueRoute: boolean }): Error | null {
    if (!(err instanceof ApiError) || !err.status) return null;
    if (opaqueRoute && OPAQUE_UNAVAILABLE.has(err.status)) return null;
    if (err.code === CLIENT_UPDATE_CODE) return err;
    if (err.code === 'reauth_required') {
        return new PinSetupRefusedError(
            translate('mobile.onboarding.pin_setup_reauth', 'Sign out and sign in again, then set your PIN. The server asks for a fresh sign-in before it changes a PIN.'),
            err.code,
        );
    }
    if (err.status === 429) {
        return new PinSetupRefusedError(translate('mobile.onboarding.pin_setup_busy', 'Too many attempts to set a PIN. Wait a minute and try again.'), err.code);
    }
    const said = (err.message || '').trim();
    const sentence = said && said !== err.code && !isBareHttpStatus(said) ? ` ${said}` : '';
    return new PinSetupRefusedError(`${translate('mobile.onboarding.pin_setup_refused', 'The server did not accept the PIN set-up.')}${sentence}`, err.code);
}

export interface PinSetupResult {
    /** Formatted recovery key, shown once. Null on the legacy path only if the server omitted it. */
    recoveryKey: string | null;
    /**
     * The DEK, base64 — non-null only on the OPAQUE path. The legacy endpoints
     * keep the key server-side in the session and never hand it back, so the
     * device vault stays empty and the app runs against the server's copy.
     */
    dek: string | null;
    /** Which path actually completed, for the message the screen shows. */
    mode: 'opaque' | 'legacy';
}

/**
 * First-time setup: choose a PIN, mint a DEK, wrap it twice.
 *
 * `confirmReplace` is the explicit "yes, destroy the old key" acknowledgement
 * the server demands; never pass it by default.
 */
export async function registerEncryptionPin(
    pin: string,
    { confirmReplace = false }: { confirmReplace?: boolean } = {},
): Promise<PinSetupResult> {
    try {
        return await opaquePinRegister(pin, confirmReplace);
    } catch (err) {
        if (err instanceof EncryptionAlreadySetUpError) throw err;
        // A refusal is the answer (PinSetupRefusedError). Anything else means this
        // server cannot do OPAQUE (no server setup, an older server): fall through
        // rather than stranding the user on a screen they cannot leave.
        const refused = setupRefusal(err, { opaqueRoute: true });
        if (refused) throw refused;
        return legacyPinSetup(pin);
    }
}

/**
 * The PIN over OPAQUE. Without `existingDek` a first PIN: the key, the recovery key and its salt
 * are made here. With it, the PIN a legacy unlock just opened moves (same key, the recovery key
 * stays as it is).
 */
async function opaquePinRegister(pin: string, confirmReplace: boolean, existingDek: string | null = null): Promise<PinSetupResult> {
    const { clientRegistrationState, registrationRequest } = await opaque.startRegistrationAsync({ password: pin });
    const start = readRegistrationStart(
        await api.post<unknown>('/auth/opaque/v2/pin/register/start', { registrationRequest }, { retry: false, sealed: 'opaque.pin.register.start' }),
    );
    if (!start?.registrationResponse) throw new Error('PIN registration could not be started.');

    const finished = await opaque.finishRegistrationAsync({
        clientRegistrationState,
        registrationResponse: start.registrationResponse,
        password: pin,
    });

    const dek = existingDek ? fromBase64(existingDek) : freshBytes(DEK_BYTES);
    const recovery = existingDek ? null : generateRecoveryKey();
    const salt = existingDek ? null : freshBytes(RECOVERY_SALT_BYTES);
    try {
        const wrappedDEK = wrapDek(dek, wrapKeyFromExport(finished.exportKey, PURPOSES.pin), PURPOSES.pin);
        const firstPin = recovery && salt ? firstPinFields(dek, recovery.raw, salt) : {};
        await postPinFinish({
            registrationRecord: finished.registrationRecord,
            wrappedDEK,
            ...firstPin,
            ...(confirmReplace ? { confirmReplace: true } : {}),
        });

        return { recoveryKey: recovery?.formatted ?? null, dek: toBase64(dek), mode: 'opaque' };
    } finally {
        wipe(dek, recovery?.raw, salt);
    }
}

/** What only a first PIN sends: the recovery wrap, its salt and the key for this session. */
function firstPinFields(dek: Uint8Array, recoveryRaw: Uint8Array, salt: Uint8Array) {
    return {
        recoveryWrappedDEK: wrapDek(dek, recoveryWrapKey(recoveryRaw, salt), PURPOSES.recovery),
        recoverySalt: toHex(salt),
        sessionDek: toBase64(dek),
    };
}

/** POST /v2/pin/register/finish; a 409 means a key already exists and is not replaced unasked. */
async function postPinFinish(body: Record<string, unknown>): Promise<void> {
    try {
        await api.post('/auth/opaque/v2/pin/register/finish', body, { retry: false, sealed: 'opaque.pin.register.finish' });
    } catch (err) {
        if (err instanceof ApiError && err.status === 409) throw new EncryptionAlreadySetUpError(err.message);
        throw err;
    }
}

/** POST /auth/sso-encryption-setup — the PIN goes to the server on this path. */
async function legacyPinSetup(pin: string): Promise<PinSetupResult> {
    let raw: unknown;
    try {
        raw = await api.post<unknown>('/auth/sso-encryption-setup', { pin }, { retry: false, sealed: 'auth.sso-encryption-setup' });
    } catch (err) {
        throw setupRefusal(err, { opaqueRoute: false }) ?? err;
    }
    const res = readPinOutcome(raw);
    if (!res?.success) throw new Error(res?.error || translate('mobile.onboarding.encryption_setup_failed', 'Encryption setup failed.'));
    return { recoveryKey: res.recoveryKey ?? null, dek: null, mode: 'legacy' };
}

export interface PinUnlockResult {
    dek: string | null;
    /** True when this account has never set a PIN — the screen must offer setup. */
    needsSetup: boolean;
    mode: 'opaque' | 'legacy';
}

/** Returning user: unlock the DEK with the PIN they already chose. */
export async function unlockEncryptionPin(pin: string): Promise<PinUnlockResult> {
    try {
        const result = await opaquePinLogin(pin);
        // A genuine wrong PIN throws; `legacy` and `needsSetup` are for the
        // legacy route to settle — see header.
        if (result) return result;
    } catch (err) {
        if (err instanceof WrongPinError) throw err;
        // fall through to legacy
    }
    return legacyPinUnlock(pin);
}

export class WrongPinError extends Error {
    constructor() {
        super(translate('mobile.onboarding.pin_wrong', 'That PIN is not correct.'));
        this.name = 'WrongPinError';
    }
}

/** The unlock over OPAQUE, or null when the legacy route has to settle it. */
async function opaquePinLogin(pin: string): Promise<PinUnlockResult | null> {
    const { clientLoginState, startLoginRequest } = await opaque.startLoginAsync({ password: pin });
    const start = readPinLoginStart(
        await api.post<unknown>('/auth/opaque/v2/pin/login/start', { startLoginRequest }, { retry: false, sealed: 'opaque.pin.login.start' }),
    );

    if (!start) throw new Error(translate('mobile.onboarding.unlock_no_answer', 'The server did not answer the unlock request.'));
    if (start.legacy || start.needsSetup) return null;
    if (!start.loginResponse || !start.loginId) {
        throw new Error(translate('mobile.onboarding.unlock_malformed', 'Malformed unlock response.'));
    }

    const finished = await opaque.finishLoginAsync({
        clientLoginState,
        loginResponse: start.loginResponse,
        password: pin,
    });
    // null is the protocol's way of saying the PIN is wrong. It is the only
    // signal there is, and it must not be softened into "try again later".
    if (!finished) throw new WrongPinError();

    const dek = unwrapDek(start.wrappedDEK, wrapKeyFromExport(finished.exportKey, PURPOSES.pin), PURPOSES.pin);
    try {
        // The backend needs the key in memory to run AI over the user's own rows
        // for the life of the session: it goes inside the sealed finish under one
        // more layer keyed by the OPAQUE session key, which itself stays here.
        const sealedDEK = dek ? sealDekForSession(dek, finished.sessionKey, start.loginId) : null;
        const result = readPinOutcome(
            await api.post<unknown>(
                '/auth/opaque/v2/pin/login/finish',
                { loginId: start.loginId, finishLoginRequest: finished.finishLoginRequest, sealedDEK },
                { retry: false, sealed: 'opaque.pin.login.finish' },
            ),
        );
        if (!result?.success) throw new WrongPinError();

        return { dek: dek ? toBase64(dek) : null, needsSetup: false, mode: 'opaque' };
    } finally {
        wipe(dek);
    }
}

/** POST /auth/sso-encryption-unlock — 401 is a wrong PIN, not a dead session. */
async function legacyPinUnlock(pin: string): Promise<PinUnlockResult> {
    try {
        const res = readPinOutcome(
            await api.post<unknown>('/auth/sso-encryption-unlock', { pin }, { retry: false, sealed: 'auth.sso-encryption-unlock' }),
        );
        if (res?.needsSetup) return { dek: null, needsSetup: true, mode: 'legacy' };
        if (!res?.success) throw new WrongPinError();
        // The server offers the move: the same key under the PIN, over OPAQUE.
        if (res.opaqueMigration) {
            try {
                const moved = await opaquePinRegister(pin, false, res.opaqueMigration.dek);
                return { dek: moved.dek, needsSetup: false, mode: 'opaque' };
            } catch {
                // The PIN stays as it was; the next unlock offers the move again.
            }
        }
        return { dek: null, needsSetup: false, mode: 'legacy' };
    } catch (err) {
        if (err instanceof ApiError && err.status === 401) throw new WrongPinError();
        throw err;
    }
}

/**
 * Forgot the PIN: unwrap with the recovery key and set a new one.
 *
 * This stays on the server route even for OPAQUE accounts, exactly as the web
 * app does: the server opens the recovery wrap (the phone's own, with the salt
 * stored at set-up) and sets the new PIN, which puts the account back on the
 * legacy routes until the next unlock moves it again. A NEW recovery key comes
 * back and the old one stops working, which is why the result goes straight
 * into RecoveryKeyCard rather than being confirmed away.
 */
export async function recoverWithRecoveryKey(
    recoveryKey: string,
    newPin: string,
): Promise<{ recoveryKey: string | null }> {
    try {
        const res = readPinOutcome(
            await api.post<unknown>(
                '/auth/sso-recovery',
                { recoveryKey: recoveryKey.trim(), newPin },
                { retry: false, sealed: 'auth.sso-recovery' },
            ),
        );
        if (!res?.success) throw new Error(res?.error || translate('mobile.onboarding.recovery_failed', 'Recovery failed.'));
        return { recoveryKey: res.recoveryKey ?? null };
    } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
            throw new Error(
                translate(
                    'mobile.onboarding.recovery_key_rejected',
                    'That recovery key was not accepted. Check for a missing character.',
                ),
            );
        }
        throw err;
    }
}
