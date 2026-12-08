/**
 * Scope keys, the reading half (./scopeKeys.mts is the service and re-exports this): what a scope and a key id are,
 * what a caller needs in order to get a key, a member's own key pair, and how a stored key is opened.
 *
 * A SCOPE is something several people, or the server on a person's behalf, read and write together:
 *
 *   ud  a person's data scope   their own datatables, automation runs and files
 *   p   a project               its chats, tasks, comments, co-edited and project documents, memory
 *   a   a Studio app            its sensitive columns, files and run logs
 *   o   an organisation         its datatables, transcripts, meeting audio, knowledge base originals
 *
 * (`u`, a person's own content key, is named in key ids only; it is not stored here.)
 *
 * Each scope has ONE random 32-byte key per version, stored only wrapped: to each member's public key (a grant), and,
 * when the scope allows the server to open it, under the organisation's root key (escrow). The key id is
 * `<type>:<id>:<version>`.
 *
 * HOW A KEY IS REACHED, in this order:
 *   1. a copy unwrapped moments ago, for the same way in (./scopeKeyCache.mts);
 *   2. the caller's own grant, opened with their private key, which needs their key from the session;
 *   3. the escrow wrap, opened with the organisation's root key;
 *   otherwise ScopeKeyUnavailable (423 `scope_key_unavailable`). There is no fourth way, and never plaintext.
 *
 * A caller without a session (an automation at night) has only the third. Whether a caller MAY read a scope is the
 * caller's question, answered before it asks for a key: this file opens keys, it does not decide access.
 */

import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { seal, openSync, EnvelopeError } from './envelope.mts';
import { kidPart, openEscrow } from './scopeEscrow.mts';
import { generateKemKeyPair, unwrapForMember } from './scopeKeyKem.mts';
import type { KeyCache } from './scopeKeyCache.mts';
import type { ScopeKeyStore, ScopeKeyRow, KemKeyRow } from '../stores/scopeKeyStore.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../shared/httpErrors.js') as {
    HttpError: new (status: number, code: string, message?: string, details?: unknown) => Error & { status: number; code: string; details?: unknown };
};

export const SCOPE_TYPES = ['ud', 'p', 'a', 'o'] as const;
export type ScopeType = typeof SCOPE_TYPES[number];
export interface ScopeRef { type: ScopeType; id: string }

/** Who is asking: the member, and the key their session holds (a 32-byte Buffer or its base64), if any. */
export interface ScopeSession { userId: string; encryptionKey?: Buffer | string | null }

export interface AuditEntry { action: string; scope: ScopeRef; kid: string; orgId: string; userId: string | null; before: unknown; after: unknown }

export interface ScopeKeyDeps {
    store: ScopeKeyStore;
    cache: KeyCache;
    /** The organisation's root key. Answers the CALLER'S OWN COPY every time: this code clears it after use. */
    rootKey: (orgId: string) => Promise<Buffer>;
    /** The organisation's encryption tier: `none`, `managed` or `zk`. */
    tierOf: (orgId: string) => Promise<string>;
    /** The one sentinel every org-less id is read as (stores/integrationConnectionStore.js resolveOrgId). */
    resolveOrgId: (orgId: string | null | undefined) => string;
    /** The key a project's content was sealed under before keys were stored (auth/projectEscrow.js deriveProjectKey). */
    deriveProjectKey: (rootKey: Buffer, orgId: string, projectId: string) => Buffer;
    audit: (entry: AuditEntry) => Promise<void> | void;
    log: { warn: (message: string) => void };
}

/** The key of a scope cannot be reached by this caller: no grant that opens, and the server may not open it. */
export class ScopeKeyUnavailable extends HttpError {
    constructor(scope: ScopeRef, { kid = null, purpose = 'read' }: { kid?: string | null; purpose?: string } = {}) {
        super(423, 'scope_key_unavailable', 'The key of this content is not available right now.', { scope: { type: scope.type, id: scope.id }, kid, purpose });
        this.name = 'ScopeKeyUnavailable';
    }
}

/** A scope key error the caller can act on: `scope_not_found` (404), `scope_key_no_holder` or `scope_escrow_required` (409). */
export function scopeError(status: number, code: string, message: string, scope: ScopeRef): Error {
    return new HttpError(status, code, message, { scope: { type: scope.type, id: scope.id } });
}

export function isScopeType(type: unknown): type is ScopeType {
    return (SCOPE_TYPES as readonly unknown[]).includes(type);
}

export function assertScope(scope: { type: unknown; id: unknown }): asserts scope is ScopeRef {
    if (!isScopeType(scope.type)) throw new TypeError(`scope keys: unknown scope type ${String(scope.type)}`);
    if (typeof scope.id !== 'string' || !scope.id) throw new TypeError('scope keys: a scope needs an id');
}

/** The key id of one version of a scope's key. */
export function scopeKid(type: ScopeType, id: string, version: number): string {
    return `${type}:${kidPart(id)}:${version}`;
}

/** The key id of a person's own content key, as the envelope of their private key names it. */
export function userKid(userId: string): string {
    return `u:${kidPart(userId)}:1`;
}

/** Read `<type>:<id>:<version>` back, or null. The id is the one in the key id, which is a digest for an unusual id. */
export function parseScopeKid(kid: string): { type: ScopeType; id: string; version: number } | null {
    const parts = typeof kid === 'string' ? kid.split(':') : [];
    if (parts.length !== 3) return null;
    const [type, id, v] = parts as [string, string, string];
    const version = Number(v);
    if (!isScopeType(type) || !id || !/^[1-9][0-9]{0,8}$/.test(v)) return null;
    return { type, id, version };
}

/** A 32-byte key from a Buffer or its base64, or null. */
export function keyBuffer(value: Buffer | string | null | undefined): Buffer | null {
    if (!value) return null;
    const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'base64');
    return buf.length === 32 ? buf : null;
}

/** The asker of a request, from its express session (`user.id` and `encryptionKey`), or null without a signed-in user. */
export function sessionOf(session: { user?: { id?: unknown } | null; encryptionKey?: Buffer | string | null } | null | undefined): ScopeSession | null {
    const userId = session?.user?.id;
    return typeof userId === 'string' && userId ? { userId, encryptionKey: session?.encryptionKey ?? null } : null;
}

const PRIVATE_PURPOSE = 'user.kem.private';

export interface UserKemKey { kid: string; publicKey: string; created: boolean; usable: boolean }

function sealPrivate(userId: string, kemKid: string, secretKey: Buffer, dek: Buffer): string {
    return seal({ key: dek, kid: userKid(userId), purpose: PRIVATE_PURPOSE, bindings: [userId, kemKid], plaintext: secretKey, as: 'string' });
}

/** A member's private key, opened with their own key; null when it does not open with this one. */
function openPrivate(row: KemKeyRow, dek: Buffer): Buffer | null {
    try {
        return openSync({ resolveKey: (kid) => (kid === userKid(row.userId) ? dek : null), purpose: PRIVATE_PURPOSE, bindings: [row.userId, row.kid], value: row.privateWrap, output: 'buffer' });
    } catch (err) {
        if (err instanceof EnvelopeError) return null;
        throw err;
    }
}

/** Does this key open the stored pair? */
function opensWith(row: KemKeyRow, dek: Buffer): boolean {
    const secret = openPrivate(row, dek);
    secret?.fill(0);
    return secret !== null;
}

/**
 * Make sure a member has a key pair, its private half wrapped under `userDek`. Call it at sign-in or unlock, when
 * the member's key is in the session; calling it again changes nothing.
 *
 * A stored pair whose private half does not open with this key is LEFT AS IT IS and reported `usable: false`: the
 * member may have signed in along a path that holds another key, and replacing the pair would cut them off from
 * every scope key wrapped to it. Only a caller that knows the old key is gone for good (the member's content key was
 * replaced) passes `replaceUnopenable`: the pair is retired, a new one made, and the member's grants go back to
 * waiting until someone who holds those keys signs in.
 */
export async function ensureUserKemKey(deps: ScopeKeyDeps, userId: string, userDek: Buffer | string, { replaceUnopenable = false }: { replaceUnopenable?: boolean } = {}): Promise<UserKemKey> {
    const dek = keyBuffer(userDek);
    if (typeof userId !== 'string' || !userId || !dek) throw new TypeError('scope keys: a member key pair needs a user id and a 32-byte key');
    const existing = await deps.store.activeKemKey(userId);
    if (existing) {
        const usable = opensWith(existing, dek);
        if (usable || !replaceUnopenable) {
            if (!usable) deps.log.warn(`[ScopeKeys] the key pair ${existing.kid} of a member does not open with the key of this session; left as it is`);
            return { kid: existing.kid, publicKey: existing.publicKey, created: false, usable };
        }
    }
    const pair = generateKemKeyPair();
    const fresh = { userId, kid: pair.kid, publicKey: pair.publicKey.toString('base64url'), privateWrap: sealPrivate(userId, pair.kid, pair.secretKey, dek) };
    pair.secretKey.fill(0);
    const inserted = await deps.store.tx(async (ops) => {
        if (existing) {
            await ops.retireKemKey(userId, existing.kid);
            await ops.resetGrantsOfUser(userId);
        }
        return ops.insertKemKey(fresh);
    });
    if (inserted) return { kid: fresh.kid, publicKey: fresh.publicKey, created: true, usable: true };
    // Another request made the pair in the same moment: that one is the member's pair.
    const winner = await deps.store.activeKemKey(userId);
    if (!winner) throw new Error('[ScopeKeys] a member key pair could not be stored');
    return { kid: winner.kid, publicKey: winner.publicKey, created: false, usable: opensWith(winner, dek) };
}

/** Wrap a member's private key under a new key of theirs (their content key changed, its old value is known). */
export async function rewrapUserKemKey(deps: ScopeKeyDeps, { userId, oldDek, newDek }: { userId: string; oldDek: Buffer | string; newDek: Buffer | string }): Promise<boolean> {
    const from = keyBuffer(oldDek);
    const to = keyBuffer(newDek);
    if (!from || !to) throw new TypeError('scope keys: re-wrapping a member key pair needs two 32-byte keys');
    const row = await deps.store.activeKemKey(userId);
    const secret = row ? openPrivate(row, from) : null;
    if (!row || !secret) return false;
    await deps.store.setKemPrivateWrap(userId, row.kid, sealPrivate(userId, row.kid, secret, to));
    secret.fill(0);
    return true;
}

/** The scope key through the asker's own grant, or null. */
async function throughGrant(deps: ScopeKeyDeps, row: ScopeKeyRow, session: ScopeSession): Promise<Buffer | null> {
    const dek = keyBuffer(session.encryptionKey);
    if (!dek) return null;
    const grant = await deps.store.grantOf(row.kid, session.userId);
    if (!grant || grant.status !== 'active' || !grant.wrap || !grant.userKemKid) return null;
    const pair = await deps.store.kemKey(session.userId, grant.userKemKid);
    const secret = pair ? openPrivate(pair, dek) : null;
    if (!secret) return null;
    const key = unwrapForMember({ wrap: grant.wrap, secretKey: secret, kid: row.kid, userId: session.userId });
    secret.fill(0);
    return key;
}

/** The scope key through the organisation's root key. Throws when the wrap is there and does not open. */
async function throughEscrow(deps: ScopeKeyDeps, row: ScopeKeyRow, escrowWrap: string): Promise<Buffer> {
    const rootKey = await deps.rootKey(row.orgId);
    try {
        return openEscrow({ rootKey, orgId: row.orgId, kid: row.kid, wrap: escrowWrap });
    } finally {
        rootKey.fill(0);
    }
}

export interface OpenedKey { key: Buffer; via: 'grant' | 'escrow' }

/** What the cache holds for this key id and this asker, or null. Asks the database nothing. */
/**
 * Where a key a member opened is remembered: per member AND per key they opened it with, so another session of the
 * same account that does not hold that key gets nothing from it. Null for an asker without a usable key.
 */
export function memberCacheId(kid: string, session: ScopeSession | null | undefined): string | null {
    const dek = session?.userId ? keyBuffer(session.encryptionKey) : null;
    if (!session || !dek) return null;
    return `${memberCachePrefix(kid, session.userId)}${createHash('sha256').update(dek).digest('base64url').slice(0, 16)}`;
}
export function memberCachePrefix(kid: string, userId: string): string {
    return `${kid}|u:${userId}|`;
}

export function cachedKey(deps: ScopeKeyDeps, kid: string, session: ScopeSession | null | undefined): OpenedKey | null {
    const ownId = memberCacheId(kid, session);
    const own = ownId ? deps.cache.get(ownId) : null;
    if (own) return { key: own, via: 'grant' };
    const escrowed = deps.cache.get(`${kid}|e`);
    return escrowed ? { key: escrowed, via: 'escrow' } : null;
}

/** Open one stored version for this asker, in the order of this file's header. The caller owns the returned key. */
export async function keyOfRow(deps: ScopeKeyDeps, row: ScopeKeyRow, session: ScopeSession | null | undefined, purpose = 'read'): Promise<OpenedKey> {
    const hit = cachedKey(deps, row.kid, session);
    // A key cached through escrow is not served once the scope's escrow has been switched off.
    if (hit && (hit.via === 'grant' || row.escrowWrap)) return hit;
    if (session?.userId) {
        const key = await throughGrant(deps, row, session);
        if (key) {
            const ownId = memberCacheId(row.kid, session);
            if (ownId) deps.cache.set(ownId, key);
            return { key, via: 'grant' };
        }
    }
    if (row.escrowWrap) {
        const key = await throughEscrow(deps, row, row.escrowWrap);
        deps.cache.set(`${row.kid}|e`, key);
        return { key, via: 'escrow' };
    }
    throw new ScopeKeyUnavailable({ type: row.scopeType as ScopeType, id: row.scopeId }, { kid: row.kid, purpose });
}
