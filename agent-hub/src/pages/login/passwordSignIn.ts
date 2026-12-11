// A password sign-in, OPAQUE first (lib/opaque.ts).
//
// The browser cannot know whether an account is on OPAQUE yet, and the server does not say (an
// unknown name must look like a real one). So: OPAQUE first, unless this device saw the account
// sign in the old way last time; when the password does not open over OPAQUE, the password route
// with the same attempt id, so the attempt counts once. A sealed legacy sign-in may offer the move:
// the browser then registers the same password over OPAQUE with the same key, in the same session.
// A failed move leaves the account as it was; the next sign-in offers it again.

import { postAdminLogin } from '../../api/loginRequests';
import { opaqueLogin, registerOpaquePassword, rememberScheme, rememberedScheme } from '../../lib/opaque';
import { logger } from '../../utils/logger';
import type { AuthAnswer } from './loginShared';

export interface PasswordSignInAnswer {
    ok: boolean;
    data: AuthAnswer;
}

async function viaOpaque(username: string, password: string, attemptId: string): Promise<PasswordSignInAnswer | null> {
    let result;
    try {
        result = await opaqueLogin(username, password, attemptId);
    } catch (err) {
        logger.debug('OPAQUE sign-in unavailable, using the password route', err);
        return null;
    }
    if (result.kind === 'no-match') return null;
    // A server that cannot do OPAQUE right now: the password route still can.
    if (!result.ok && result.status >= 500) return null;
    if (result.ok) await rememberScheme(username, 'opaque');
    return { ok: result.ok, data: result.body as AuthAnswer };
}

/**
 * What a successful answer from the password route asks of the browser: remember the account is
 * on OPAQUE already, or make the move it offers. Also after the second factor of such a sign-in.
 */
export async function afterPasswordAnswer(username: string, password: string, data: AuthAnswer): Promise<void> {
    if (data.opaqueAccount) {
        await rememberScheme(username, 'opaque');
        return;
    }
    if (!data.opaqueMigration) {
        if (data.success) await rememberScheme(username, 'legacy');
        return;
    }
    try {
        await registerOpaquePassword(password, data.opaqueMigration.dek ?? null);
        await rememberScheme(username, 'opaque');
    } catch (err) {
        // The account stays as it was; the next sign-in offers the move again.
        logger.warn('The move to OPAQUE did not complete; it is retried at the next sign-in', err);
        await rememberScheme(username, 'legacy');
    }
}

export async function signInWithPassword(username: string, password: string): Promise<PasswordSignInAnswer> {
    const attemptId = crypto.randomUUID();
    const remembered = await rememberedScheme(username);
    if (remembered !== 'legacy') {
        const answer = await viaOpaque(username, password, attemptId);
        if (answer) return answer;
    }
    const res = await postAdminLogin(username, password, attemptId);
    const data = await res.json().catch(() => ({})) as AuthAnswer;
    if (res.ok) {
        await afterPasswordAnswer(username, password, data);
        return { ok: true, data };
    }
    // Remembered as legacy, but moved since (on another device): OPAQUE once more.
    if (res.status === 401 && remembered === 'legacy') {
        const answer = await viaOpaque(username, password, attemptId);
        if (answer) return answer;
    }
    return { ok: false, data };
}
