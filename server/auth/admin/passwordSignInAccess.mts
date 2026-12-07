/**
 * Who may sign in with a password on an account an identity provider created
 * (Microsoft, Google, ...): the administrator allows it per person on
 * PUT /auth/users/:id (`passwordSignInAllowed`, off unless set), and the
 * person then chooses the password themselves on their Security page, after
 * setting up two-step verification, while signed in with that provider
 * (auth/login/altPasswordRoutes.js). An administrator never types such a
 * password, and taking the permission away removes the password.
 */

import { isSsoAccount, passwordSignInAllowed } from '../secondFactorDuty.mts';
import type { AccountRow as Row } from '../secondFactorDuty.mts';

export { isSsoAccount };

export interface Refusal { error: string; code: string }

/** The field must be true or false when it is sent at all. */
export function passwordSignInFieldRefusal(body: Record<string, unknown>): Refusal | null {
    const v = body.passwordSignInAllowed;
    if (v === undefined || typeof v === 'boolean') return null;
    return { error: 'passwordSignInAllowed must be true or false.', code: 'invalid_password_signin' };
}

/** An administrator does not set the password of an account an identity provider created. */
export function ssoPasswordSetRefusal(prevUser: Row | null | undefined, password: unknown): Refusal | null {
    if (!password || !isSsoAccount(prevUser)) return null;
    return {
        error: 'This person signs in with Microsoft or Google. Allow password sign-in for them instead: they choose the password themselves, after setting up two-step verification.',
        code: 'sso_account_password',
    };
}

/**
 * What PUT /users/:id does with the field (and with a password on an account
 * an identity provider created): the refusal, or the column writes, whether
 * they take a password away (the sessions of that person then end) and the
 * audit row of a changed permission.
 */
export function passwordSignInPlan(body: Record<string, unknown>, prevUser: Row | null | undefined, password: unknown): {
    refusal: Refusal | null; updates: Record<string, unknown>; removesPassword: boolean;
    audit: { before: Record<string, unknown>; after: Record<string, unknown> } | null;
} {
    const refusal = ssoPasswordSetRefusal(prevUser, password);
    const { updates, removesPassword } = passwordSignInWrites(body, prevUser);
    const was = passwordSignInAllowed(prevUser);
    const changed = updates.passwordSignInAllowed !== undefined && !!updates.passwordSignInAllowed !== was;
    const audit = changed ? { before: { allowed: was }, after: { allowed: !was, passwordRemoved: removesPassword } } : null;
    return { refusal, updates, removesPassword, audit };
}

/**
 * The column writes of the field, and whether they take a password away (the
 * sessions of that person then end). Only taking the permission away does:
 * the admin form sends the field on every save, also when it is already off.
 */
export function passwordSignInWrites(body: Record<string, unknown>, prevUser: Row | null | undefined): { updates: Record<string, unknown>; removesPassword: boolean } {
    if (typeof body.passwordSignInAllowed !== 'boolean') return { updates: {}, removesPassword: false };
    const allowed = body.passwordSignInAllowed;
    const removesPassword = !allowed && passwordSignInAllowed(prevUser) && isSsoAccount(prevUser) && !!prevUser?.passwordHash;
    return {
        updates: { passwordSignInAllowed: allowed ? 1 : 0, ...(removesPassword ? { passwordHash: null } : {}) },
        removesPassword,
    };
}

/**
 * The writes that end password sign-in on an account an identity provider
 * created once its second factor is gone (an administrator's reset, or the
 * person turning it off): the password is only valid while a factor is
 * enrolled. Empty for any other account.
 */
export function passwordRemovalAfterFactorReset(row: Row | null | undefined): Record<string, unknown> {
    return isSsoAccount(row) && row?.passwordHash ? { passwordHash: null } : {};
}

/**
 * The access-audit values of a two-factor reset (POST /users/:id/mfa/reset), or null when it took nothing away: no
 * factor was enrolled and no security key or password went with it.
 */
export function factorResetAudit(wasEnabled: boolean, removedKeys: number, passwordRemoved: boolean): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
    if (!wasEnabled && !removedKeys && !passwordRemoved) return null;
    const password = (on: boolean) => (passwordRemoved ? { password_signin: on } : {});
    return { before: { mfa_enabled: wasEnabled, security_keys: removedKeys, ...password(true) }, after: { mfa_enabled: false, security_keys: 0, ...password(false) } };
}
