/**
 * The gate of the second-factor enrolment routes (/auth/mfa/status, setup,
 * enable, assist and the security-key registration): a signed-in session goes
 * through requireAuth; a password sign-in parked until its first second
 * factor exists reaches only those routes (auth/secondFactorDuty.mts). Every
 * other route sees no user for such a session.
 */

import { createRequire } from 'node:module';
import { createEnrolmentGate } from './secondFactorDuty.mts';
import type { AccountRow, ParkedUser } from './secondFactorDuty.mts';

const nodeRequire = createRequire(import.meta.url);
const { isLoginBlockedAccount } = nodeRequire('./accountStatusGate') as { isLoginBlockedAccount: (row: unknown) => boolean };
const { tagGate } = nodeRequire('./gateMeta') as { tagGate: <F>(fn: F, meta: Record<string, unknown>) => F };

/**
 * The caller's own requireAuth and user read (its tests replace both), and
 * how a request acts as the parked user (core/http/sessionUser.js
 * actAsEnrollingUser, which the routes read through sessionUser).
 */
export function enrolmentGateFor({ requireAuth, getUser, actAs }: {
    requireAuth: (req: never, res: never, next: (err?: unknown) => void) => unknown;
    getUser: (id: string) => Promise<AccountRow | null>;
    actAs: (req: object, user: ParkedUser) => void;
}) {
    return tagGate(createEnrolmentGate({
        requireAuth,
        getUser,
        actAs,
        isBlocked: isLoginBlockedAccount,
    }), { axis: 'auth' });
}
