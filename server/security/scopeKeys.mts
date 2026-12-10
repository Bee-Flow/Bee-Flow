/**
 * Scope keys: the stored key of everything people share (./scopeKeyCore.mts says what a scope is and how a key is
 * reached; stores/scopeKeyStore.mts keeps the rows).
 *
 *   const { key, kid } = await getScopeKey({ type: 'p', id: projectId, session: sessionOf(req.session), purpose: 'write' });
 *   const value = seal({ key, kid, purpose: 'project.chat.message', bindings: [orgId, 'project_chat_messages', rowId, 'body'], plaintext });
 *   ...
 *   const text = await open({ resolveKey: (named) => resolveKid(named, { session }), purpose, bindings, value });
 *
 * ESCROW, per scope: whether the organisation's root key also holds the scope key, so the server can open it for
 * background work. On the managed tier, without encryption, and for an organisation's own content (`o`) it is always
 * on. On the zero-knowledge tier it is a switch per scope, off for a new one; a project that existed before keys were
 * stored keeps it on (./projectScopeKeys.mts). Without escrow only a member's session opens the key, and a caller
 * without one gets `scope_key_unavailable`, never plaintext.
 *
 * MEMBERS. Adding one needs their public key only. When the person adding them cannot open the key, or the member
 * has no key pair yet, the grant waits (`pending`) and `completePendingGrants` fulfils it in the next session that
 * can. Removing a member deletes their grants and rotates: a new version and key id for new content; older versions
 * stay readable for the members who hold them, until their content has been sealed again.
 *
 * `createScope` is for a scope that has no content yet. A project that already has content gets its key through
 * `getScopeKey` or `resolveKid`, which store the key its content was sealed under as version 1.
 */

import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { sealEscrow } from './scopeEscrow.mts';
import { makeKeyCache } from './scopeKeyCache.mts';
import { wrapToMember } from './scopeKeyKem.mts';
import { ensureProjectScopeKey as ensureProjectKey, migrateDerivedProjectKeys as migrateProjects, type ProjectKeyMigration } from './projectScopeKeys.mts';
import {
    assertScope, cachedKey, ensureUserKemKey as ensureKemKey, keyBuffer, keyOfRow, memberCachePrefix, parseScopeKid, rewrapUserKemKey as rewrapKemKey, scopeError, scopeKid,
    ScopeKeyUnavailable, type ScopeKeyDeps, type ScopeRef, type ScopeSession, type ScopeType, type UserKemKey,
} from './scopeKeyCore.mts';
import { scopeKeyStore, type NewGrant, type ScopeKeyOps, type ScopeKeyRow } from '../stores/scopeKeyStore.mts';

export { ScopeKeyUnavailable, sessionOf, scopeKid, userKid, parseScopeKid, SCOPE_TYPES } from './scopeKeyCore.mts';
export type { ScopeRef, ScopeSession, ScopeType, UserKemKey, ScopeKeyDeps } from './scopeKeyCore.mts';

const nodeRequire = createRequire(import.meta.url);

type Ctx = ScopeKeyDeps & { rootKeyConfigPrefix: string };
type MemberOps = Pick<ScopeKeyOps, 'activeKemKey'>;

export interface GetScopeKeyInput extends ScopeRef {
    /** The asker's organisation. A stored key carries its own; this one is used when a scope is created. */
    orgId?: string | null;
    session?: ScopeSession | null;
    purpose?: 'read' | 'write';
}
export interface CreateScopeInput extends ScopeRef {
    orgId: string | null;
    members?: string[];
    /** Zero-knowledge tier only: let the server open this scope. Left out: off. Every other tier: always on. */
    escrow?: boolean;
    creatorSession?: ScopeSession | null;
    /** Who the escrow is recorded as switched on by, when it is not a person (default: the creator, else `system`). */
    escrowMark?: string;
}

const notFound = (scope: ScopeRef): Error => scopeError(404, 'scope_not_found', 'This content has no key yet.', scope);
const noHolder = (scope: ScopeRef): Error => scopeError(409, 'scope_key_no_holder', 'Nobody could open this key: a member has to sign in first, or the server has to be allowed to open it.', scope);

/** The key wrapped to each of these members: a wrap for who has a key pair, a waiting grant for who has none yet. */
async function grantsFor(ops: MemberOps, kid: string, scopeKey: Buffer, userIds: Iterable<string>): Promise<NewGrant[]> {
    const grants: NewGrant[] = [];
    for (const userId of new Set(userIds)) {
        const pair = await ops.activeKemKey(userId);
        grants.push(pair
            ? { kid, userId, wrap: wrapToMember({ scopeKey, publicKey: Buffer.from(pair.publicKey, 'base64url'), kid, userId }), userKemKid: pair.kid }
            : { kid, userId, wrap: null, userKemKid: null });
    }
    return grants;
}

async function sealUnderRoot(ctx: Ctx, orgId: string, kid: string, scopeKey: Buffer): Promise<string> {
    const rootKey = await ctx.rootKey(orgId);
    try {
        return sealEscrow({ rootKey, orgId, kid, scopeKey });
    } finally {
        rootKey.fill(0);
    }
}

/** Is escrow not a choice here? An organisation's own content, and every tier but zero-knowledge. */
const escrowIsFixed = async (ctx: Ctx, type: ScopeType, orgId: string): Promise<boolean> => type === 'o' || (await ctx.tierOf(orgId)) !== 'zk';

/** The version new content is written under. A project without a stored key gets the one its content was sealed under. */
async function activeRow(ctx: Ctx, scope: ScopeRef): Promise<ScopeKeyRow | null> {
    const row = await ctx.store.activeKey(scope.type, scope.id);
    if (row || scope.type !== 'p') return row;
    return ensureProjectKey(ctx, scope.id);
}

async function keyOrNull(ctx: Ctx, row: ScopeKeyRow, session: ScopeSession | null | undefined): Promise<Buffer | null> {
    try {
        return (await keyOfRow(ctx, row, session)).key;
    } catch (err) {
        if (err instanceof ScopeKeyUnavailable) return null;
        throw err;
    }
}

async function getScopeKeyIn(ctx: Ctx, input: GetScopeKeyInput): Promise<{ key: Buffer; kid: string; via: 'grant' | 'escrow' }> {
    assertScope(input);
    const purpose = input.purpose ?? 'read';
    const row = await activeRow(ctx, input);
    if (!row) throw new ScopeKeyUnavailable(input, { purpose });
    const { key, via } = await keyOfRow(ctx, row, input.session, purpose);
    return { key, kid: row.kid, via };
}

/** The key a key id names, for `open` of ./envelope.mts. Null for a key id nobody stored; throws ScopeKeyUnavailable for one this asker cannot open. */
async function resolveKidIn(ctx: Ctx, kid: string, { session = null }: { session?: ScopeSession | null } = {}): Promise<Buffer | null> {
    const hit = cachedKey(ctx, kid, session);
    if (hit) return hit.key;
    let row = await ctx.store.keyByKid(kid);
    const named = row ? null : parseScopeKid(kid);
    if (named?.type === 'p' && named.version === 1) {
        await ensureProjectKey(ctx, named.id);
        row = await ctx.store.keyByKid(kid);
    }
    return row ? (await keyOfRow(ctx, row, session)).key : null;
}

async function createScopeIn(ctx: Ctx, input: CreateScopeInput): Promise<{ kid: string; version: number; created: boolean; escrow: boolean }> {
    assertScope(input);
    const { type, id, creatorSession } = input;
    const existing = await ctx.store.activeKey(type, id);
    if (existing) return { kid: existing.kid, version: existing.version, created: false, escrow: !!existing.escrowWrap };
    const orgId = ctx.resolveOrgId(input.orgId);
    const escrow = (await escrowIsFixed(ctx, type, orgId)) || input.escrow === true;
    const members = input.members ?? [];
    const creatorKey = keyBuffer(creatorSession?.encryptionKey);
    if (creatorSession?.userId && creatorKey && members.includes(creatorSession.userId)) await ensureKemKey(ctx, creatorSession.userId, creatorKey);

    const kid = scopeKid(type, id, 1);
    const scopeKey = randomBytes(32);
    const grants = await grantsFor(ctx.store, kid, scopeKey, members);
    if (!escrow && !grants.some((g) => g.wrap)) throw noHolder(input);
    const escrowWrap = escrow ? await sealUnderRoot(ctx, orgId, kid, scopeKey) : null;
    scopeKey.fill(0);
    const created = await ctx.store.tx(async (ops) => {
        const inserted = await ops.insertKey({ kid, scopeType: type, scopeId: id, version: 1, orgId, escrowWrap, escrowEnabledBy: escrow ? (input.escrowMark ?? creatorSession?.userId ?? 'system') : null });
        if (inserted) for (const grant of grants) await ops.putGrant(grant);
        return inserted;
    });
    if (created) return { kid, version: 1, created: true, escrow };
    // Another request created the scope in the same moment: that key is the scope's key.
    const winner = await ctx.store.activeKey(type, id);
    if (!winner) throw notFound(input);
    return { kid: winner.kid, version: winner.version, created: false, escrow: !!winner.escrowWrap };
}

/** Give a member the key of every version the actor can open; what the actor cannot open waits for someone who can. */
async function addMemberIn(ctx: Ctx, { type, id, userId, actorSession = null }: ScopeRef & { userId: string; actorSession?: ScopeSession | null }): Promise<{ status: 'active' | 'pending'; kid: string }> {
    assertScope({ type, id });
    const active = await activeRow(ctx, { type, id });
    if (!active) throw notFound({ type, id });
    let status: 'active' | 'pending' = 'pending';
    for (const row of await ctx.store.versionsOf(type, id)) {
        let held = (await ctx.store.grantOf(row.kid, userId))?.status === 'active';
        if (!held) {
            const scopeKey = await keyOrNull(ctx, row, actorSession);
            const [grant] = scopeKey ? await grantsFor(ctx.store, row.kid, scopeKey, [userId]) : [{ kid: row.kid, userId, wrap: null, userKemKid: null }];
            scopeKey?.fill(0);
            await ctx.store.putGrant(grant as NewGrant);
            held = !!grant?.wrap;
        }
        if (row.kid === active.kid && held) status = 'active';
    }
    return { status, kid: active.kid };
}

/** Run at sign-in or unlock: fulfil the grants that wait and that this session can open (the member's own through escrow, other members' through this member's key). */
async function completePendingGrantsIn(ctx: Ctx, session: ScopeSession | null | undefined, { limit = 200 }: { limit?: number } = {}): Promise<{ completed: number; waiting: number }> {
    if (!session?.userId) return { completed: 0, waiting: 0 };
    const pending = await ctx.store.pendingGrantsFor(session.userId, limit);
    let completed = 0;
    for (const { kid, userId } of pending) {
        const row = await ctx.store.keyByKid(kid);
        const scopeKey = row && (await ctx.store.activeKemKey(userId)) ? await keyOrNull(ctx, row, session) : null;
        if (!scopeKey) continue;
        const [grant] = await grantsFor(ctx.store, kid, scopeKey, [userId]);
        scopeKey.fill(0);
        if (grant?.wrap && grant.userKemKid && await ctx.store.fulfilGrant({ ...grant, wrap: grant.wrap, userKemKid: grant.userKemKid })) completed += 1;
    }
    return { completed, waiting: pending.length - completed };
}

/** Inside a transaction that holds `current`: a new version for the members of the current one. Null when nobody could hold the new key. */
async function nextVersion(ops: ScopeKeyOps, current: ScopeKeyRow, rootKey: Buffer | null): Promise<ScopeKeyRow | null> {
    const version = current.version + 1;
    const kid = scopeKid(current.scopeType as ScopeType, current.scopeId, version);
    const scopeKey = randomBytes(32);
    const grants = await grantsFor(ops, kid, scopeKey, (await ops.grantsOf(current.kid)).map((g) => g.userId));
    const escrowWrap = rootKey ? sealEscrow({ rootKey, orgId: current.orgId, kid, scopeKey }) : null;
    scopeKey.fill(0);
    if (!escrowWrap && !grants.some((g) => g.wrap)) return null;
    const escrowEnabledBy = escrowWrap ? (current.escrowEnabledBy ?? 'system') : null;
    await ops.retireKey(current.kid);
    await ops.insertKey({ kid, scopeType: current.scopeType, scopeId: current.scopeId, version, orgId: current.orgId, escrowWrap, escrowEnabledBy });
    for (const grant of grants) await ops.putGrant(grant);
    return { ...current, kid, version, status: 'active', escrowWrap, escrowEnabledBy };
}

interface RotateOptions {
    /** Runs first, in the same transaction. Answering false leaves the key as it is. */
    prepare?: (ops: ScopeKeyOps) => Promise<boolean>;
    /** Carry the escrow of the current version over to the new one (default), or drop it. */
    keepEscrow?: boolean;
    /** Fail, and undo `prepare`, when nobody could hold the new key. */
    mustRotate?: boolean;
}

/** One transaction: lock the scope's active version, run `prepare`, then make the next version. */
async function rotateScope(ctx: Ctx, scope: ScopeRef, { prepare, keepEscrow = true, mustRotate = false }: RotateOptions = {}): Promise<{ row: ScopeKeyRow | null; rotated: boolean }> {
    const peek = await activeRow(ctx, scope);
    if (!peek) throw notFound(scope);
    const rootKey = keepEscrow && peek.escrowWrap ? await ctx.rootKey(peek.orgId) : null;
    try {
        return await ctx.store.tx(async (ops) => {
            const current = await ops.activeKey(scope.type, scope.id, { lock: true });
            if (!current || (keepEscrow && !!current.escrowWrap !== !!rootKey)) throw scopeError(409, 'scope_key_changed', 'This key changed in the meantime. Try again.', scope);
            if (prepare && !(await prepare(ops))) return { row: current, rotated: false };
            const next = await nextVersion(ops, current, rootKey);
            if (!next && mustRotate) throw noHolder(scope);
            return { row: next, rotated: !!next };
        });
    } finally {
        rootKey?.fill(0);
    }
}

async function rotateIn(ctx: Ctx, scope: ScopeRef): Promise<{ kid: string; version: number }> {
    assertScope(scope);
    const { row } = await rotateScope(ctx, scope, { mustRotate: true });
    return { kid: (row as ScopeKeyRow).kid, version: (row as ScopeKeyRow).version };
}

/**
 * Delete a member's grants on every version, then rotate: new content gets a key the member never held.
 *
 * When the member is the last one who holds the key and the server may not open it, removing them would leave the
 * scope's content closed for good, so this refuses (`scope_key_no_holder`) and changes nothing. `allowOrphan` is for
 * a caller that deletes the content anyway: the grants go, nothing is rotated, and `kid` is null.
 */
async function removeMemberIn(ctx: Ctx, { type, id, userId, allowOrphan = false }: ScopeRef & { userId: string; allowOrphan?: boolean }): Promise<{ removed: number; rotated: boolean; kid: string | null }> {
    assertScope({ type, id });
    let removed = 0;
    const { row, rotated } = await rotateScope(ctx, { type, id }, {
        mustRotate: !allowOrphan,
        prepare: async (ops) => {
            removed = await ops.deleteGrantsOfMember(type, id, userId);
            return removed > 0;
        },
    });
    for (const version of await ctx.store.versionsOf(type, id)) ctx.cache.drop(memberCachePrefix(version.kid, userId));
    return { removed, rotated, kid: row?.kid ?? null };
}

/** Wrap every version the actor can open under the organisation's root key; the active one must open. */
async function enableEscrow(ctx: Ctx, scope: ScopeRef, actorSession: ScopeSession | null | undefined): Promise<void> {
    const wraps: Array<{ kid: string; wrap: string }> = [];
    for (const row of await ctx.store.versionsOf(scope.type, scope.id)) {
        if (row.escrowWrap) continue;
        const scopeKey = row.status === 'active' ? (await keyOfRow(ctx, row, actorSession)).key : await keyOrNull(ctx, row, actorSession);
        if (!scopeKey) continue;
        wraps.push({ kid: row.kid, wrap: await sealUnderRoot(ctx, row.orgId, row.kid, scopeKey) });
        scopeKey.fill(0);
    }
    const by = actorSession?.userId ?? 'system';
    await ctx.store.tx(async (ops) => {
        for (const { kid, wrap } of wraps) await ops.setEscrowWrap(kid, wrap, by);
    });
}

/** Switch a scope's escrow (zero-knowledge tier only; elsewhere it is always on). Off deletes every wrap and rotates. Audited. */
async function setEscrowIn(ctx: Ctx, { type, id, enabled, actorSession = null }: ScopeRef & { enabled: boolean; actorSession?: ScopeSession | null }): Promise<{ escrow: boolean; kid: string; changed: boolean }> {
    assertScope({ type, id });
    const scope = { type, id };
    const active = await activeRow(ctx, scope);
    if (!active) throw notFound(scope);
    if (!enabled && await escrowIsFixed(ctx, type, active.orgId)) throw scopeError(409, 'scope_escrow_required', 'On this encryption tier the server always keeps access to this content.', scope);
    const before = !!active.escrowWrap;
    if (before === enabled) return { escrow: before, kid: active.kid, changed: false };
    let kid = active.kid;
    if (enabled) {
        await enableEscrow(ctx, scope, actorSession);
    } else {
        const versions = await ctx.store.versionsOf(type, id);
        const { row } = await rotateScope(ctx, scope, {
            keepEscrow: false, mustRotate: true,
            prepare: async (ops) => {
                for (const version of versions) await ops.setEscrowWrap(version.kid, null);
                return true;
            },
        });
        for (const version of versions) ctx.cache.drop(`${version.kid}|e`);
        kid = (row as ScopeKeyRow).kid;
    }
    await ctx.audit({ action: enabled ? 'scope_escrow_enabled' : 'scope_escrow_disabled', scope, kid, orgId: active.orgId, userId: actorSession?.userId ?? null, before: { escrow: before }, after: { escrow: enabled } });
    return { escrow: enabled, kid, changed: true };
}

function defaultDeps(): Ctx {
    const orgEscrow = nodeRequire('../auth/orgEscrow.js') as { getOrgRootKey: (orgId: string) => Promise<Buffer>; ORG_ROOT_KEY_CONFIG_PREFIX: string };
    const { resolveOrgId } = nodeRequire('../stores/integrationConnectionStore.js') as { resolveOrgId: (orgId: string | null | undefined) => string };
    return {
        store: scopeKeyStore(),
        cache: makeKeyCache(),
        rootKey: (orgId) => orgEscrow.getOrgRootKey(orgId),
        tierOf: async (orgId) => (await (nodeRequire('../stores/encryptionPolicy.js') as { resolvePolicy: (orgId: string, opts: { strict: boolean }) => Promise<{ tier: string }> }).resolvePolicy(orgId, { strict: true })).tier,
        resolveOrgId,
        deriveProjectKey: (nodeRequire('../auth/projectEscrow.js') as { deriveProjectKey: ScopeKeyDeps['deriveProjectKey'] }).deriveProjectKey,
        audit: async (e) => {
            const { logAccessAudit } = nodeRequire('../stores/userStore.js') as { logAccessAudit: (...args: unknown[]) => Promise<void> };
            await logAccessAudit(e.action, 'scope_key', `${e.scope.type}:${e.scope.id}`, e.userId, e.before, { ...(e.after as object), kid: e.kid }, e.orgId === resolveOrgId(null) ? null : e.orgId);
        },
        log: nodeRequire('../telemetry/log.js') as { warn: (message: string) => void },
        rootKeyConfigPrefix: orgEscrow.ORG_ROOT_KEY_CONFIG_PREFIX,
    };
}

/** The service on its dependencies (a test hands in its own; the server uses `scopeKeys()`). */
export function makeScopeKeys(overrides: Partial<Ctx> = {}) {
    const ctx: Ctx = { ...defaultDeps(), ...overrides };
    return {
        ensureUserKemKey: (userId: string, userDek: Buffer | string, opts?: { replaceUnopenable?: boolean }): Promise<UserKemKey> => ensureKemKey(ctx, userId, userDek, opts),
        rewrapUserKemKey: (input: { userId: string; oldDek: Buffer | string; newDek: Buffer | string }) => rewrapKemKey(ctx, input),
        getScopeKey: (input: GetScopeKeyInput) => getScopeKeyIn(ctx, input),
        resolveKid: (kid: string, opts?: { session?: ScopeSession | null }) => resolveKidIn(ctx, kid, opts),
        createScope: (input: CreateScopeInput) => createScopeIn(ctx, input),
        addMember: (input: ScopeRef & { userId: string; actorSession?: ScopeSession | null }) => addMemberIn(ctx, input),
        completePendingGrants: (session: ScopeSession | null | undefined, opts?: { limit?: number }) => completePendingGrantsIn(ctx, session, opts),
        removeMember: (input: ScopeRef & { userId: string; allowOrphan?: boolean }) => removeMemberIn(ctx, input),
        setEscrow: (input: ScopeRef & { enabled: boolean; actorSession?: ScopeSession | null }) => setEscrowIn(ctx, input),
        rotate: (scope: ScopeRef) => rotateIn(ctx, scope),
        ensureProjectScopeKey: (projectId: string) => ensureProjectKey(ctx, projectId),
        migrateDerivedProjectKeys: (opts?: { batch?: number }): Promise<ProjectKeyMigration> => migrateProjects(ctx, opts),
        /** Forget every unwrapped key this process holds (after a root key rotation, and between tests). */
        forgetKeys: (): void => ctx.cache.drop(),
    };
}

export type ScopeKeys = ReturnType<typeof makeScopeKeys>;
let shared: ScopeKeys | null = null;

/** The service on the server's pool. */
export function scopeKeys(): ScopeKeys {
    if (!shared) shared = makeScopeKeys();
    return shared;
}

export const ensureUserKemKey: ScopeKeys['ensureUserKemKey'] = (...args) => scopeKeys().ensureUserKemKey(...args);
export const rewrapUserKemKey: ScopeKeys['rewrapUserKemKey'] = (...args) => scopeKeys().rewrapUserKemKey(...args);
export const getScopeKey: ScopeKeys['getScopeKey'] = (...args) => scopeKeys().getScopeKey(...args);
export const resolveKid: ScopeKeys['resolveKid'] = (...args) => scopeKeys().resolveKid(...args);
export const createScope: ScopeKeys['createScope'] = (...args) => scopeKeys().createScope(...args);
export const addMember: ScopeKeys['addMember'] = (...args) => scopeKeys().addMember(...args);
export const completePendingGrants: ScopeKeys['completePendingGrants'] = (...args) => scopeKeys().completePendingGrants(...args);
export const removeMember: ScopeKeys['removeMember'] = (...args) => scopeKeys().removeMember(...args);
export const setEscrow: ScopeKeys['setEscrow'] = (...args) => scopeKeys().setEscrow(...args);
export const rotate: ScopeKeys['rotate'] = (...args) => scopeKeys().rotate(...args);
export const ensureProjectScopeKey: ScopeKeys['ensureProjectScopeKey'] = (...args) => scopeKeys().ensureProjectScopeKey(...args);
export const migrateDerivedProjectKeys: ScopeKeys['migrateDerivedProjectKeys'] = (...args) => scopeKeys().migrateDerivedProjectKeys(...args);
