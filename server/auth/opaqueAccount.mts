/**
 * OPAQUE v2 account state: which accounts sign in with OPAQUE, how long their password-wrapped
 * (legacy) material is kept, what moves an account over, and what a key in the session sets off.
 *
 * An account is on OPAQUE when `kdfMode` is `opaque_v2`. It gets there at its next sign-in after
 * this version (auth/login/finalizeLogin.js offers the move; the client registers in the same
 * session, auth/opaqueRoutes.js). The legacy material (`passwordHash`, the password-wrapped
 * `wrappedDEK` and its `kekSalt`) stays CRYPTO_FALLBACK_DAYS after `legacyRetiredAt`, so a client
 * that cannot do OPAQUE yet still signs in; then the daily wipe takes it (auth/opaqueLegacyWipe.mts)
 * and a password change takes it at once. The recovery wrap is not legacy material: the person's
 * recovery key keeps working.
 */

import { createRequire } from 'node:module';
import type { Request } from 'express';

const nodeRequire = createRequire(import.meta.url);

export const OPAQUE_V2 = 'opaque_v2';
export const LEGACY_KDF = 'legacy_argon2';
const DAY_MS = 24 * 60 * 60 * 1000;

export interface OpaqueAccountRow {
    id?: string;
    kdfMode?: string | null;
    passwordHash?: string | null;
    opaqueRecord?: string | null;
    opaquePinRecord?: string | null;
    opaqueWrappedDEK?: unknown;
    wrappedDEK?: unknown;
    legacyRetiredAt?: string | Date | null;
    provider?: string | null;
    [key: string]: unknown;
}

/** Signs in (password) or unlocks (PIN) with OPAQUE v2. */
export function isOpaqueAccount(user: OpaqueAccountRow | null | undefined): boolean {
    return !!user && user.kdfMode === OPAQUE_V2;
}

function fallbackDays(): number {
    return (nodeRequire('../security/cryptoTransition.mts') as { fallbackDays: () => number }).fallbackDays();
}

/**
 * Is the legacy material of this account still accepted? Always for an account that is not on
 * OPAQUE (it is its only credential); for an OPAQUE account until CRYPTO_FALLBACK_DAYS after it
 * moved (0: always).
 */
export function legacyRetentionOpen(user: OpaqueAccountRow | null | undefined, now: number = Date.now(), days: number = fallbackDays()): boolean {
    if (!user || !isOpaqueAccount(user)) return true;
    if (days === 0) return true;
    const retired = user.legacyRetiredAt ? new Date(user.legacyRetiredAt).getTime() : NaN;
    if (!Number.isFinite(retired)) return false;
    return now < retired + days * DAY_MS;
}

/** The columns a wipe clears: what the old password opened, and the old password's hash. */
export const LEGACY_WIPE = Object.freeze({ passwordHash: null, wrappedDEK: null, kekSalt: null });

/**
 * The columns that take an account back off OPAQUE. Written whenever a legacy path sets a new
 * password (an e-mailed reset, an administrator, the old change-password route): the new password
 * has no OPAQUE record, so the record of the old one must not outlive it. The next sign-in moves
 * the account again.
 */
export const BACK_TO_LEGACY = Object.freeze({
    kdfMode: LEGACY_KDF, opaqueRecord: null, opaqueWrappedDEK: null, opaqueSuite: null, legacyRetiredAt: null,
});

/** What a new password writes besides its hash: an account on OPAQUE goes back to the old scheme. */
export function legacyResetFor(user: OpaqueAccountRow | null | undefined): Partial<typeof BACK_TO_LEGACY> {
    return isOpaqueAccount(user) ? BACK_TO_LEGACY : {};
}

/**
 * True for an account on OPAQUE whose old password wrap is gone: this server cannot rewrap its key
 * under a new password, so its own client changes it (auth/opaqueRoutes.js /v2/register).
 */
export function needsOpaquePasswordClient(user: OpaqueAccountRow | null | undefined): boolean {
    return isOpaqueAccount(user) && !(user?.passwordHash && user?.wrappedDEK);
}

interface OfferDeps {
    isSealed: (req: Request) => boolean;
    setupUsable: () => boolean;
    isSso: (user: OpaqueAccountRow) => boolean;
    isOperator: (user: { id: string }) => boolean;
}

const realOfferDeps = (): OfferDeps => ({
    isSealed: (req) => (nodeRequire('./pqSeal/middleware.mts') as { isPqSealed: (r: Request) => boolean }).isPqSealed(req),
    setupUsable: () => (nodeRequire('./opaqueSetup') as { isServerSetupUsable: () => boolean }).isServerSetupUsable(),
    isSso: (user) => (nodeRequire('./secondFactorDuty.mts') as { isSsoAccount: (u: unknown) => boolean }).isSsoAccount(user),
    isOperator: (user) => (nodeRequire('./platformOperator') as { isPlatformOperator: (u: unknown) => boolean }).isPlatformOperator(user),
});

/**
 * The move to OPAQUE a legacy password sign-in offers its client, or null. Offered only inside
 * the transport seal (the answer carries the DEK, which the client wraps under its export key),
 * never to an account an identity provider made (its password never wraps the key) and never to
 * the built-in operator (its password lives in the server's own config, the way back in when
 * everything else is down).
 */
export function migrationOffer(
    req: Request,
    user: OpaqueAccountRow | null | undefined,
    dek: string | null,
    deps: OfferDeps = realOfferDeps(),
): { dek: string | null } | null {
    if (!user?.id || isOpaqueAccount(user) || !user.passwordHash) return null;
    if (!deps.isSealed(req) || !deps.setupUsable() || deps.isSso(user) || deps.isOperator({ ...user, id: user.id })) return null;
    return { dek };
}

/** Counts a sign-in that still used the old scheme (security/cryptoTransition.mts). */
export function noteLegacyLogin(detail: string): void {
    try {
        (nodeRequire('../security/cryptoTransition.mts') as { noteLegacyUse: (kind: string, detail?: string) => void }).noteLegacyUse('legacy_password_login', detail);
    } catch { /* counting never fails a sign-in */ }
}

interface KeySession {
    user?: { id?: unknown } | null;
    encryptionKey?: string | null;
}

/**
 * What a key in the session sets off, best effort: the user's own KEM key pair (made on first
 * use, security/scopeKeys.mts), the shared-scope grants that waited for it, and (not awaited)
 * the conversion of their private messages to the key of their tier. A sign-in never fails on
 * any of them; the next one tries again.
 *
 * `freshKey`: the session's key was made just now, for an account whose earlier key is gone for
 * good (the first sign-in after an administrator's reset, a first PIN). A key pair wrapped under
 * that earlier key can never open again, so it is replaced and the member's grants wait for the
 * escrow or a member who holds them. Every other path keeps the account's key (a password or PIN
 * change, a recovery-key reset, the move to OPAQUE, a tier switch) and leaves the pair as it is:
 * auth/dekChange.scopeKeys.pg.test.js.
 */
export async function afterKeyInSession(session: KeySession | null | undefined, { freshKey = false }: { freshKey?: boolean } = {}): Promise<void> {
    const userId = session?.user?.id;
    const dek = session?.encryptionKey;
    if (typeof userId !== 'string' || !userId || typeof dek !== 'string' || !dek) return;
    try {
        const scopeKeys = nodeRequire('../security/scopeKeys.mts') as {
            ensureUserKemKey: (userId: string, dek: string, opts: { replaceUnopenable: boolean }) => Promise<unknown>;
            completePendingGrants: (session: { userId: string; encryptionKey: string }) => Promise<unknown>;
        };
        await scopeKeys.ensureUserKemKey(userId, dek, { replaceUnopenable: freshKey });
        await scopeKeys.completePendingGrants({ userId, encryptionKey: dek });
    } catch (err) {
        (nodeRequire('../utils/bestEffort') as { bestEffort: (tag: string, err: unknown) => void }).bestEffort('opaque:scope-keys-at-sign-in', err);
    }
    // Private messages still on an older key (in clear, the previous tier's, the connector's) move to the key of the
    // tier, in the background: the sign-in does not wait (stores/privateContentConversion.mts).
    try {
        void (nodeRequire('../stores/privateContentConversion.mts') as { convertAtSignIn: (s: KeySession) => Promise<unknown> }).convertAtSignIn({ user: { id: userId }, encryptionKey: dek });
    } catch (err) {
        (nodeRequire('../utils/bestEffort') as { bestEffort: (tag: string, err: unknown) => void }).bestEffort('opaque:conversion-at-sign-in', err);
    }
}

/** The columns that take a PIN account back off OPAQUE (a PIN set by the old routes, or recovered). */
export const PIN_BACK_TO_LEGACY = Object.freeze({
    kdfMode: LEGACY_KDF, opaquePinRecord: null, opaqueWrappedDEK: null, opaqueSuite: null, legacyRetiredAt: null, ssoRecoverySalt: null,
});

/**
 * The move to OPAQUE a legacy PIN unlock offers (the unlocked DEK, to wrap under the new export
 * key), or null: inside the seal only, and only for an account not on OPAQUE yet.
 */
export function pinMigrationOffer(
    req: Request,
    user: OpaqueAccountRow | null | undefined,
    dek: string | null,
    deps: Pick<OfferDeps, 'isSealed' | 'setupUsable'> = realOfferDeps(),
): { dek: string } | null {
    if (!user || isOpaqueAccount(user) || !dek) return null;
    if (!deps.isSealed(req) || !deps.setupUsable()) return null;
    return { dek };
}

/** An OPAQUE PIN account without legacy material left: the old PIN routes cannot serve it. */
export function needsOpaquePinClient(user: OpaqueAccountRow | null | undefined): boolean {
    return isOpaqueAccount(user) && !user?.wrappedDEK;
}

/** What the old PIN routes answer an account only a current client can unlock. */
export const CLIENT_UPDATE_REQUIRED = Object.freeze({
    status: 426,
    body: Object.freeze({ error: 'Update the app to unlock your encryption key.', code: 'client_update_required' }),
});
