import { isReauthRequired } from '../components/mfa/ReauthNotice';
import { opaquePinRegister } from '../lib/opaque';
import { errorMessage } from '../utils/caughtError';

export type PinSetupOutcome = { kind: 'done'; recoveryKey: string } | { kind: 'reauth' } | { kind: 'fallback' };

/**
 * Register an encryption PIN through OPAQUE (the PIN never reaches the server).
 * 'fallback' sends the caller to the legacy route. A refusal for want of a
 * recent sign-in is not a reason to fall back: the answer is to sign in again.
 */
export async function setupPinWithOpaque(pin: string): Promise<PinSetupOutcome> {
    try {
        const result = await opaquePinRegister(pin);
        if (result.recoveryKey) return { kind: 'done', recoveryKey: result.recoveryKey };
    } catch (opaqueErr) {
        if (isReauthRequired(opaqueErr)) return { kind: 'reauth' };
        console.warn('[Encryption] OPAQUE PIN setup failed, falling back to legacy:', errorMessage(opaqueErr));
    }
    return { kind: 'fallback' };
}

/**
 * After the old unlock route opened the key, move the PIN to OPAQUE when the server offers it
 * (`opaqueMigration`: the key, to wrap under the new registration). A failed move leaves the PIN
 * as it was; the next unlock offers it again.
 */
export async function movePinToOpaque(pin: string, offer: unknown): Promise<void> {
    const dek = (offer as { dek?: unknown } | null | undefined)?.dek;
    if (typeof dek !== 'string' || !dek) return;
    try {
        await opaquePinRegister(pin, dek);
    } catch (err) {
        console.warn('[Encryption] the move of the PIN to OPAQUE did not complete; retried at the next unlock:', errorMessage(err));
    }
}
