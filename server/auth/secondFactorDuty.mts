/**
 * When a sign-in needs a second factor, and what a session may do before it
 * has one. One answer for every password way in (the password route, OPAQUE,
 * signup) and for the request gate (auth/permissionsRequireAuth.js).
 *
 *   - The duty follows how THIS session was signed in, never how the account
 *     was first created: a session from an identity provider's callback leaves
 *     the second factor to that provider; every other sign-in with a password
 *     falls under the duty (the platform flag, default on, or the
 *     organisation's duty).
 *   - An account created through an identity provider (isSsoAccount:
 *     `users.provider` other than 'local', on a row that provider made) signs
 *     in with a password only when its administrator
 *     allowed that for this person AND a second factor is enrolled. Nothing
 *     switches that rule off.
 *   - A password sign-in of an account that must still enrol is parked in
 *     `mfaEnrolment` (parkForEnrolment): the session is not signed in, every
 *     route sees no user, and only the enrolment routes accept it
 *     (createEnrolmentGate) until a factor exists.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** The audit methods of a sign-in that used a password (auth/establishSession.js). */
export const PASSWORD_SIGN_IN_METHODS: ReadonlySet<string> = new Set(['password', 'opaque', 'signup']);

export interface AccountRow {
    id?: string;
    provider?: string | null;
    role?: string | null;
    organizationId?: string | null;
    passwordHash?: string | null;
    mfa_enabled?: boolean | number | null;
    password_signin_allowed?: boolean | number | null;
    auto_provisioned?: boolean | number | null;
    [key: string]: unknown;
}

export interface SessionLike {
    oauthProvider?: unknown;
    oauthTokenSource?: unknown;
    isAdmin?: unknown;
    [key: string]: unknown;
}

/**
 * An account an identity provider created (Microsoft, Google, Nextcloud, ...):
 * `users.provider` names it, and `auto_provisioned` says that provider made
 * the row. The connector also writes `provider` onto an existing local
 * account it links (connector/provisioning.js ensureOrgAdminUser), and that
 * account keeps its own password. Every stored row carries the column
 * (default false); a row object without it keeps the provider's word.
 */
export function isSsoAccount(row: AccountRow | null | undefined): boolean {
    const provider = row?.provider;
    if (typeof provider !== 'string' || provider === '' || provider === 'local') return false;
    if (!row || !('auto_provisioned' in row)) return true;
    return row.auto_provisioned === true || row.auto_provisioned === 1;
}

/** This session was signed in by an identity provider's callback (not hydrated from a stored connection). */
export function isIdpSession(session: SessionLike | null | undefined): boolean {
    return !!session?.oauthProvider && session.oauthTokenSource !== 'connector';
}

/** The administrator allowed password sign-in for this person. */
export function passwordSignInAllowed(row: AccountRow | null | undefined): boolean {
    const v = row?.password_signin_allowed;
    return v === true || v === 1;
}

/**
 * Why a verified password may not open a session for this account, or null
 * when it may. Only accounts an identity provider created are limited here.
 */
export function ssoPasswordSignInRefusal(row: AccountRow | null | undefined): 'password_signin_not_allowed' | 'second_factor_missing' | null {
    if (!isSsoAccount(row)) return null;
    if (!passwordSignInAllowed(row)) return 'password_signin_not_allowed';
    if (!row?.mfa_enabled) return 'second_factor_missing';
    return null;
}

/** What the password route answers for such a refusal: the credential was right, so say what to do. */
export const SSO_PASSWORD_REFUSAL = Object.freeze({
    status: 403,
    body: Object.freeze({
        error: 'Sign in with your work account (Microsoft or Google) on this account.',
        code: 'sso_sign_in_required',
    }),
});

export interface DutyFlags {
    platformRequired: boolean;
    orgRequired: boolean;
}

/**
 * Must this password session enrol a second factor before it can do anything
 * else? Pure: the flags are read by the caller.
 */
export function enrolmentRequired(row: AccountRow | null | undefined, { isAdmin }: { isAdmin: boolean }, flags: DutyFlags): boolean {
    if (row?.mfa_enabled) return false;
    // An identity-provider account with a password always has a factor
    // (ssoPasswordSignInRefusal); without one it must enrol, whatever the flags.
    if (isSsoAccount(row) && row?.passwordHash) return true;
    if (!flags.platformRequired && !flags.orgRequired) return false;
    if (isAdmin || row?.role === 'admin') return true;
    return !!row?.passwordHash;
}

/** The platform flag (default on) and the organisation's duty, read from their stores. */
export async function readDutyFlags(orgId: string | null | undefined): Promise<DutyFlags> {
    const configStore = nodeRequire('../stores/configStore');
    const { resolveOrgMfaRequired } = nodeRequire('../core/entitlements/orgMfaRequired');
    const platformRequired = ((await configStore.getConfig('require_mfa_for_password_accounts')) ?? true) !== false;
    const orgRequired = !!(await resolveOrgMfaRequired(orgId || null));
    return { platformRequired, orgRequired };
}

export interface DutyReaders {
    getUser: (id: string) => Promise<AccountRow | null>;
    readFlags: (orgId: string | null | undefined) => Promise<DutyFlags>;
}

const storeReaders: DutyReaders = {
    getUser: (id) => nodeRequire('../stores/userStore').getUser(id),
    readFlags: readDutyFlags,
};
let readers: DutyReaders = storeReaders;

/** The seam for tests: other readers of the account and the flags; `null` restores the stores. */
export function initSecondFactorDuty(next: Partial<DutyReaders> | null): void {
    readers = next ? { ...storeReaders, ...next } : storeReaders;
}

/**
 * The enrolment duty of a session a password sign-in just established. Fails
 * closed: when the account or the flags cannot be read, the session is held
 * at the enrolment screen, which the request gate releases the moment the
 * stored row shows a factor.
 */
export async function enrolmentDutyForSignIn(userId: string, { isAdmin }: { isAdmin: boolean }, deps: DutyReaders = readers): Promise<boolean> {
    try {
        const row = await deps.getUser(userId);
        if (row?.mfa_enabled) return false;
        return enrolmentRequired(row, { isAdmin }, await deps.readFlags(row?.organizationId));
    } catch {
        return true;
    }
}

/**
 * What a session that must still enrol may call besides who it is and the
 * sign-out: the enrolment itself (authenticator app or security key, with its
 * help). Every other route sees no signed-in user at all.
 */
export const ENROLMENT_ALLOWED_PATHS: ReadonlySet<string> = new Set([
    '/auth/mfa/status',
    '/auth/mfa/setup',
    '/auth/mfa/enable',
    '/auth/mfa/assist',
    '/auth/mfa/security-keys',
    '/auth/mfa/security-keys/registration/options',
    '/auth/mfa/security-keys/registration/verify',
]);

export function allowedWhileEnrolling(req: { originalUrl?: string; url?: string }): boolean {
    const path = String(req.originalUrl || req.url || '').split('?')[0];
    return ENROLMENT_ALLOWED_PATHS.has(path);
}

/** How long a parked sign-in waits for its enrolment before it has to sign in again. */
export const ENROLMENT_TTL_MS = 30 * 60 * 1000;

export interface ParkedUser { id: string; displayName?: string; role?: string; [key: string]: unknown }
export interface EnrolmentBlob { user: ParkedUser; isAdmin: boolean; parkedAt: number }

export interface EnrolmentSession extends SessionLike {
    isAuthenticated?: boolean;
    user?: ParkedUser;
    mfaEnrolment?: EnrolmentBlob;
    mfaVerifiedAt?: number;
}

/**
 * Hold a just-established password session at the enrolment step: the user
 * moves into `mfaEnrolment` and the session is not signed in until a second
 * factor exists (promoteEnrolledSession).
 */
export function parkForEnrolment(session: EnrolmentSession, now = Date.now()): void {
    const user = session.user;
    if (!user?.id) return;
    session.mfaEnrolment = { user, isAdmin: !!session.isAdmin, parkedAt: now };
    session.isAuthenticated = false;
    session.isAdmin = false;
    delete session.user;
}

/** The parked sign-in of this session, or null (none, or waited too long). */
export function parkedEnrolment(session: EnrolmentSession | null | undefined, now = Date.now()): EnrolmentBlob | null {
    const blob = session?.mfaEnrolment;
    if (!blob?.user?.id || session?.isAuthenticated) return null;
    if (typeof blob.parkedAt !== 'number' || now - blob.parkedAt > ENROLMENT_TTL_MS) return null;
    return blob;
}

/**
 * What a sign-in answer adds for a parked session: the client opens the
 * enrolment screen at once (the web app also learns it from /auth/user).
 */
export function enrolmentAnswer(session: EnrolmentSession | null | undefined): { mfaSetupRequired?: true } {
    return session?.mfaEnrolment ? { mfaSetupRequired: true } : {};
}

/** A factor is enrolled now: the parked sign-in becomes the signed-in session. */
export function promoteEnrolledSession(session: EnrolmentSession, now = Date.now()): boolean {
    const blob = session.mfaEnrolment;
    if (!blob?.user?.id) return false;
    session.isAuthenticated = true;
    session.user = blob.user;
    session.isAdmin = !!blob.isAdmin;
    session.mfaVerifiedAt = now;
    delete session.mfaEnrolment;
    return true;
}

interface GateRequest { session?: EnrolmentSession & { destroy?: (cb: (err?: unknown) => void) => unknown }; originalUrl?: string; url?: string }
interface GateResponse { status(code: number): { json(body: unknown): unknown } }
type Next = (err?: unknown) => void;
type Handler = (req: never, res: never, next: Next) => unknown;

/**
 * The gate of the enrolment routes: a signed-in session goes through the
 * normal `requireAuth`; a parked sign-in reaches only ENROLMENT_ALLOWED_PATHS,
 * as its parked user (`actAs`, request-scoped, never written to the session).
 * Only the enrolment this sign-in completes promotes it (/enable, the first
 * security key). When the stored account has a factor this sign-in did not
 * enrol, it proved none: it is dropped and the person signs in again, with
 * that factor.
 */
export function createEnrolmentGate({ requireAuth, getUser, actAs, isBlocked }: {
    requireAuth: Handler;
    getUser: (id: string) => Promise<AccountRow | null>;
    actAs: (req: GateRequest, user: ParkedUser) => void;
    isBlocked: (row: AccountRow | null) => boolean;
}) {
    const signedIn = requireAuth as unknown as (req: GateRequest, res: GateResponse, next: Next) => unknown;
    return async function requireAuthOrEnrolment(req: GateRequest, res: GateResponse, next: Next) {
        const session = req.session;
        const blob = parkedEnrolment(session);
        if (!session || !blob) {
            if (session?.mfaEnrolment && !session.isAuthenticated) delete session.mfaEnrolment;
            return signedIn(req, res, next);
        }
        if (!allowedWhileEnrolling(req)) return res.status(401).json({ error: 'Not authenticated' });
        const row = await getUser(blob.user.id);
        if (isBlocked(row) || row?.mfa_enabled) {
            delete session.mfaEnrolment;
            return res.status(401).json({ error: 'Not authenticated' });
        }
        actAs(req, blob.user);
        return next();
    };
}
