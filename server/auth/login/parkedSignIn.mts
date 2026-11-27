/**
 * GET /auth/user for a password sign-in parked until its first second factor
 * exists (auth/secondFactorDuty.mts): who it is and that it must enrol,
 * nothing else. Asked first by GET /auth/user (login/currentUserRoutes.js),
 * which answers every other session.
 *
 * Only the enrolment this sign-in completes signs it in (/auth/mfa/enable,
 * the first security key). When the account has a factor this sign-in did
 * not enrol, or the sign-in waited too long, it is dropped: the person signs
 * in again.
 */

import { createRequire } from 'node:module';
import { parkedEnrolment } from '../secondFactorDuty.mts';
import type { EnrolmentSession, AccountRow } from '../secondFactorDuty.mts';

const nodeRequire = createRequire(import.meta.url);

interface ParkedRequest { session: EnrolmentSession }
interface ParkedResponse { json(body: unknown): unknown }

export interface ParkedDeps {
    getUser: (id: string) => Promise<(AccountRow & { displayName?: string | null; email?: string | null }) | null>;
    oauthConfigured: () => Promise<boolean>;
}

/**
 * The answer, with its reads handed in (the tests pass their own). True when
 * it answered; false when the normal /auth/user answer follows.
 */
export function parkedSignInAnswerer(deps: ParkedDeps) {
    return async function answerParkedSignIn(req: ParkedRequest, res: ParkedResponse): Promise<boolean> {
        const session = req.session;
        if (!session || session.isAuthenticated || !session.mfaEnrolment) return false;
        const parked = parkedEnrolment(session);
        if (!parked) {
            delete session.mfaEnrolment;
            return false;
        }
        const row = await deps.getUser(parked.user.id);
        if (row?.mfa_enabled) {
            // A factor this sign-in did not enrol: it proved none.
            delete session.mfaEnrolment;
            return false;
        }
        res.json({
            authenticated: true,
            user: {
                id: parked.user.id,
                displayName: row?.displayName || parked.user.displayName || parked.user.id,
                email: row?.email || null,
                role: 'user',
                isAdmin: false,
                provider: 'local',
            },
            isOAuthConfigured: await deps.oauthConfigured(),
            mfaSetupRequired: true,
        });
        return true;
    };
}

export const answerParkedSignIn = parkedSignInAnswerer({
    getUser: (id) => nodeRequire('../../stores/userStore').getUser(id),
    oauthConfigured: async () => {
        const config = await nodeRequire('../permissions').loadConfig();
        return !!(config?.oauth?.clientId && config?.oauth?.clientSecret);
    },
});
