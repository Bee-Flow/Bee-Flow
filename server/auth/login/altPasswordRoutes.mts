/**
 * A password next to the work account: an account an identity provider
 * created (Microsoft, Google, ...) can also sign in with its e-mail address,
 * a password and a second factor, from a computer where that provider is not
 * available. Mounted at /auth by auth/loginRoutes.js.
 *
 *   GET    /password-signin   what the Security page shows
 *   PUT    /password-signin   choose (or replace) the password
 *   DELETE /password-signin   remove it
 *
 * The rules (auth/secondFactorDuty.mts, auth/admin/passwordSignInAccess.mts):
 *   - only when the administrator allowed it for this person;
 *   - the password is chosen only in a session signed in with the identity
 *     provider, only once a second factor is enrolled, and with a fresh proof
 *     (a code, or a sign-in in the last few minutes);
 *   - it is stored as a sign-in credential only: the encryption key stays
 *     wrapped as the provider's sign-in keeps it, so both ways in open the
 *     same data;
 *   - every change is audited and ends the person's other sessions.
 */

import { createRequire } from 'node:module';
import { isSsoAccount, isIdpSession, passwordSignInAllowed } from '../secondFactorDuty.mts';
import type { AccountRow } from '../secondFactorDuty.mts';
import { pqSeal } from '../pqSeal/middleware.mts';

const nodeRequire = createRequire(import.meta.url);

interface AltRequest {
    body: { password?: string; code?: string };
    headers: Record<string, unknown>;
    session: Record<string, unknown> & { user?: { id: string }; connectorOrgId?: unknown };
    sessionID: string;
}
interface AltResponse {
    status(code: number): AltResponse;
    json(body: unknown): unknown;
}
type Handler = (req: never, res: never, next: (err?: unknown) => void) => unknown;

interface Row extends AccountRow {
    id: string;
    username?: string | null;
    email?: string | null;
    orgRole?: string | null;
    mfa_secret?: string | null;
    password_changed_at?: unknown;
}

export interface AltPasswordDeps {
    requireAuth: Handler;
    validateBody: Handler;
    getUser: (id: string) => Promise<Row | null>;
    updateUser: (id: string, updates: Record<string, unknown>) => Promise<unknown>;
    hashPassword: (password: string) => Promise<string>;
    validatePassword: (password: string, opts: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; code?: string }>;
    verifyProof: (session: Record<string, unknown>, row: Row, body: { code: string }) => Promise<{ ok: boolean; code?: string; recoveryCodes?: unknown }>;
    hasRecentAuth: (session: Record<string, unknown>) => boolean;
    endOtherSessions: (req: AltRequest, userId: string) => Promise<void>;
    audit: (action: string, userId: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null, orgId: string | null) => Promise<unknown>;
    log: { info: (...args: unknown[]) => void };
}

type Refusal = { status: number; code: string; error: string };
const refusal = (status: number, code: string, error: string): Refusal => ({ status, code, error });

/** Why this session may not choose the password, or null. */
export function setRefusal(row: Row | null, req: AltRequest): Refusal | null {
    if (!row || !isSsoAccount(row)) return refusal(409, 'not_sso_account', 'This account already signs in with a password.');
    if (!passwordSignInAllowed(row)) return refusal(403, 'password_signin_not_allowed', 'Your administrator has not allowed password sign-in for you.');
    if (req.session.connectorOrgId || req.headers['x-session-token']) return refusal(403, 'interactive_session_required', 'Open Bee Flow directly to do this.');
    if (!isIdpSession(req.session)) return refusal(403, 'sso_session_required', 'Sign in with Microsoft or Google to do this.');
    if (!row.mfa_enabled) return refusal(409, 'second_factor_required', 'Set up two-step verification first.');
    return null;
}

/** What the Security page shows about the password sign-in of this account. */
export function statusOf(row: Row | null, session: Record<string, unknown>, hasRecentAuth: (s: Record<string, unknown>) => boolean) {
    const r: Partial<Row> = row ?? {};
    const passwordSet = !!r.passwordHash;
    return {
        applies: isSsoAccount(row),
        allowed: passwordSignInAllowed(row),
        passwordSet,
        setAt: passwordSet ? r.password_changed_at ?? null : null,
        secondFactor: !!r.mfa_enabled,
        authenticatorApp: !!(r.mfa_enabled && r.mfa_secret),
        ssoSession: isIdpSession(session),
        recentSignIn: hasRecentAuth(session),
        signInName: signInNameOf(r),
    };
}

/** The name to type on the sign-in page: the e-mail address, as a rule. */
function signInNameOf(row: Partial<Row>): string | null {
    return row.email || row.username || row.id || null;
}

/**
 * A fresh proof: a code from the second factor, or a sign-in in the last few
 * minutes. Null when it holds; a spent recovery code is replaced as /disable does.
 */
async function proofRefusal(deps: AltPasswordDeps, req: AltRequest, row: Row): Promise<Refusal | null> {
    const code = req.body.code;
    if (!code) return deps.hasRecentAuth(req.session) ? null : refusal(403, 'reauth_required', 'Sign in again before changing this.');
    const proven = await deps.verifyProof(req.session, row, { code });
    if (!proven.ok) return refusal(400, proven.code || 'invalid_code', 'That code is not right. Try a new code from your app.');
    if (proven.recoveryCodes) await deps.updateUser(row.id, { mfaRecoveryCodes: JSON.stringify(proven.recoveryCodes) });
    return null;
}

/** The password policy, with the account's own name and reach. */
async function policyRefusal(deps: AltPasswordDeps, password: string, row: Row): Promise<Refusal | null> {
    const policy = await deps.validatePassword(password, {
        username: row.username || row.id, email: row.email, role: row.role, orgRole: row.orgRole,
    });
    return policy.ok ? null : refusal(400, policy.code || 'weak_password', policy.error || 'Choose a stronger password.');
}

export function createAltPasswordRouter(deps: AltPasswordDeps) {
    const express = nodeRequire('express');
    const router = express.Router();
    const send = (res: AltResponse, r: Refusal) => res.status(r.status).json({ error: r.error, code: r.code });

    router.get('/password-signin', deps.requireAuth, async (req: AltRequest, res: AltResponse) => {
        const row = await deps.getUser(String(req.session.user?.id));
        res.json(statusOf(row, req.session, deps.hasRecentAuth));
    });

    router.put('/password-signin', deps.requireAuth, pqSeal('auth.password-signin'), deps.validateBody, async (req: AltRequest, res: AltResponse) => {
        const userId = String(req.session.user?.id);
        const row = await deps.getUser(userId);
        const refused = setRefusal(row, req);
        if (refused || !row) return send(res, refused ?? refusal(404, 'not_found', 'User not found'));
        const password = String(req.body.password ?? '');
        const stopped = await proofRefusal(deps, req, row) || await policyRefusal(deps, password, row);
        if (stopped) return send(res, stopped);

        // The credential only: wrappedDEK, kekSalt and the recovery wrapping
        // stay as the provider's sign-in keeps them.
        const replaced = !!row.passwordHash;
        await deps.updateUser(userId, { passwordHash: await deps.hashPassword(password) });
        await deps.audit('user.alt_signin_set', userId, { passwordSet: replaced }, { passwordSet: true }, row.organizationId || null);
        await deps.endOtherSessions(req, userId);
        deps.log.info(`[Auth] password sign-in ${replaced ? 'replaced' : 'set'} for user ${userId}`);
        res.json({ success: true, signInName: signInNameOf(row) });
    });

    router.delete('/password-signin', deps.requireAuth, async (req: AltRequest, res: AltResponse) => {
        const userId = String(req.session.user?.id);
        const row = await deps.getUser(userId);
        if (!row || !isSsoAccount(row)) return send(res, refusal(409, 'not_sso_account', 'This account signs in with a password.'));
        if (req.session.connectorOrgId || req.headers['x-session-token']) return send(res, refusal(403, 'interactive_session_required', 'Open Bee Flow directly to do this.'));
        if (row.passwordHash) {
            await deps.updateUser(userId, { passwordHash: null });
            await deps.audit('user.alt_signin_removed', userId, { passwordSet: true }, { passwordSet: false }, row.organizationId || null);
            await deps.endOtherSessions(req, userId);
        }
        res.json({ success: true });
    });

    return router;
}
