/**
 * A password sign-in, OPAQUE first (core/auth/api.ts): the same sequence as agent-hub's
 * src/pages/login/passwordSignIn.ts.
 *
 * OPAQUE first unless this phone saw the account sign in the old way last time; a password that
 * does not open over OPAQUE goes on to the password route with the same attempt id, so the
 * attempt counts once. A sealed legacy answer may offer the move; a failed move leaves the account
 * as it was and the next sign-in offers it again.
 */

import type { ApiError } from '@/core/api/client';
import { freshBytes, toHex } from '@/core/crypto/opaqueKeys';

import { opaqueLogin, passwordLogin, registerOpaquePassword, rememberScheme, rememberedScheme } from './api';
import type { LoginResponse } from './types';

export interface PasswordSignIn {
    answer: LoginResponse;
    /** The DEK an OPAQUE sign-in unwrapped on the phone, base64; null on the password route. */
    dek: string | null;
}

/** Statuses of an OPAQUE finish that are the answer itself, not a reason to try the other route. */
const FINAL = new Set([401, 403, 426, 429]);

async function viaOpaque(username: string, password: string, attemptId: string, onProgress?: (f: number) => void): Promise<PasswordSignIn | null> {
    try {
        const result = await opaqueLogin(username, password, attemptId, onProgress);
        if (!result) return null;
        await rememberScheme(username, 'opaque');
        return result;
    } catch (err) {
        // A refusal is the answer; a server without OPAQUE v2 or a network hiccup is not.
        if (FINAL.has((err as ApiError | undefined)?.status ?? 0)) throw err;
        return null;
    }
}

/** What a successful password-route answer asks of the phone: remember, or make the move it offers. */
export async function afterPasswordAnswer(username: string, password: string, answer: LoginResponse, onProgress?: (f: number) => void): Promise<void> {
    if (answer.opaqueAccount) {
        await rememberScheme(username, 'opaque');
        return;
    }
    if (!answer.opaqueMigration) {
        if (answer.success) await rememberScheme(username, 'legacy');
        return;
    }
    try {
        await registerOpaquePassword(password, answer.opaqueMigration.dek, onProgress);
        await rememberScheme(username, 'opaque');
    } catch {
        // The account stays as it was; the next sign-in offers the move again.
        await rememberScheme(username, 'legacy');
    }
}

export async function signInWithPassword(username: string, password: string, onProgress?: (f: number) => void): Promise<PasswordSignIn> {
    const attemptId = toHex(freshBytes(16));
    const remembered = await rememberedScheme(username);
    if (remembered !== 'legacy') {
        const viaOpaqueFirst = await viaOpaque(username, password, attemptId, onProgress);
        if (viaOpaqueFirst) return viaOpaqueFirst;
    }
    try {
        const answer = await passwordLogin(username, password, attemptId);
        if (!answer.mfaRequired) await afterPasswordAnswer(username, password, answer, onProgress);
        return { answer, dek: null };
    } catch (err) {
        // Remembered as legacy, but moved since (on another device): OPAQUE once more.
        if (remembered === 'legacy' && (err as ApiError | undefined)?.status === 401) {
            const moved = await viaOpaque(username, password, attemptId, onProgress);
            if (moved) return moved;
        }
        throw err;
    }
}
