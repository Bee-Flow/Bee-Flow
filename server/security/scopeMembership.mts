/**
 * Who holds the key of a shared scope (./scopeKeys.mts), kept in step with who may see it.
 *
 *   p   a project: its owner, the people it is shared with, and the members of the groups it is shared with
 *   a   a Studio app: its owner and its members (studio_app_members)
 *   ud  a person's own data: that person
 *
 * `syncScopeMembers` gives every member a grant (active when their key pair exists and the key can be opened, through
 * the asker's grant or escrow; pending otherwise, fulfilled at their next sign-in) and takes it from whoever is no
 * longer a member, which rotates the key (a new version for new content; older content is sealed again lazily).
 *
 * ESCROW BY DEFAULT ("allow automations"). On every tier but zero-knowledge it is always on. On zero-knowledge:
 *   - a NEW project or app (created from now on) starts with it off, held by its creator only;
 *   - an EXISTING one keeps it on, as its content was server-readable already (the settings show it as kept on);
 *   - a person's own data scope: on for an account that existed before the transition started, off for a new one.
 * Without a holder (a zero-knowledge creator whose session holds no key) a new scope falls back to escrow on rather
 * than to content nobody can open, and says so in the log.
 */

import { createRequire } from 'node:module';
import { currentScopeSession } from './scopeSession.mts';
import { scopeKeys, ScopeKeyUnavailable, type ScopeRef, type ScopeSession, type ScopeType } from './scopeKeys.mts';
import { ScopeAutomationsOff } from './scopeKeyRing.mts';
import { keyBuffer } from './scopeKeyCore.mts';
import { scopeKeyStore, type ScopeKeyRow } from '../stores/scopeKeyStore.mts';

const nodeRequire = createRequire(import.meta.url);
type Row = Record<string, unknown>;
interface Db { getAll: (sql: string, params?: unknown[]) => Promise<Row[]>; getOne: (sql: string, params?: unknown[]) => Promise<Row | null> }
const db = (): Db => nodeRequire('../db.js') as Db;
const log = (): { warn: (m: string) => void; error: (m: string) => void } => nodeRequire('../telemetry/log.js');

/** `escrow_enabled_by` of a scope whose escrow was kept on because its content existed before the switch. */
export const KEPT_ON_MARK = 'system:existing';

async function tierOf(orgId: string | null): Promise<string> {
    const { resolvePolicy } = nodeRequire('../stores/encryptionPolicy.js') as { resolvePolicy: (orgId: string | null, o: { strict: boolean }) => Promise<{ tier: string }> };
    return (await resolvePolicy(orgId, { strict: true })).tier;
}

function groupsOf(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(String);
    if (typeof value !== 'string' || !value.startsWith('[')) return [];
    try {
        const parsed = JSON.parse(value) as unknown;
        return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch (err) {
        return (nodeRequire('../utils/bestEffort.js') as { fallback: <T>(l: string, e: unknown, v: T) => T }).fallback('security/scopeMembership:groups', err, []);
    }
}

/** Everyone who may see a project: owner, user shares, members of group shares. Empty for an unknown project. */
export async function projectMemberIds(projectId: string): Promise<string[]> {
    const project = await db().getOne('SELECT owner_id FROM projects WHERE id = $1', [projectId]);
    if (!project) return [];
    const ids = new Set<string>(project.owner_id ? [String(project.owner_id)] : []);
    const shares = await db().getAll('SELECT shared_with_type, shared_with_id FROM project_shares WHERE project_id = $1', [projectId]);
    const groupIds = new Set<string>();
    for (const s of shares) {
        if (s.shared_with_type === 'user') ids.add(String(s.shared_with_id));
        else if (s.shared_with_type === 'group') groupIds.add(String(s.shared_with_id));
    }
    if (groupIds.size > 0) {
        const candidates = await db().getAll(`SELECT id, groups FROM users WHERE groups IS NOT NULL AND groups <> '[]'`);
        for (const u of candidates) if (groupsOf(u.groups).some((g) => groupIds.has(g))) ids.add(String(u.id));
    }
    return [...ids];
}

/** Everyone who may use a Studio app: its owner and its members. Empty for an unknown app. */
export async function appMemberIds(appId: string): Promise<string[]> {
    const app = await db().getOne('SELECT user_id FROM studio_apps WHERE id = $1', [appId]);
    if (!app) return [];
    const ids = new Set<string>(app.user_id ? [String(app.user_id)] : []);
    const present = await db().getOne("SELECT to_regclass('studio_app_members') IS NOT NULL AS present");
    if (present?.present === true) {
        for (const m of await db().getAll('SELECT user_id FROM studio_app_members WHERE app_id = $1', [appId])) ids.add(String(m.user_id));
    }
    return [...ids];
}

/** Did this content exist before the transition started (or is the start unknown)? */
async function existedBefore(createdAt: unknown): Promise<boolean> {
    const { startedAt } = await import('./cryptoTransition.mts');
    const start = startedAt();
    if (!start || createdAt === null || createdAt === undefined) return true;
    const at = createdAt instanceof Date ? createdAt.getTime() : Date.parse(String(createdAt));
    return !Number.isFinite(at) || at < start.getTime();
}

/** The member's own session when it holds a usable key, for creating a scope only they hold. */
function holderSession(userId: string): ScopeSession | null {
    const session = currentScopeSession();
    return session?.userId === userId && keyBuffer(session.encryptionKey) ? session : null;
}

/**
 * Create the key of a NEW project or app, held by its owner, escrow as the tier says (zk: off). Idempotent; best
 * effort: a failure is logged and the scope gets its key on first use.
 */
export async function createScopeFor({ type, id, orgId, ownerId }: ScopeRef & { orgId: string | null; ownerId: string }): Promise<{ kid: string; escrow: boolean } | null> {
    try {
        const keys = scopeKeys();
        if ((await tierOf(orgId)) !== 'zk') return await keys.createScope({ type, id, orgId, members: [ownerId] });
        const session = holderSession(ownerId);
        if (session) {
            await keys.ensureUserKemKey(ownerId, session.encryptionKey as Buffer | string);
            return await keys.createScope({ type, id, orgId, members: [ownerId], escrow: false, creatorSession: session });
        }
        log().warn(`[ScopeKeys] ${type}:${id} was created without a key in its creator's session; the server keeps access to it until a member turns that off`);
        return await keys.createScope({ type, id, orgId, members: [ownerId], escrow: true });
    } catch (err) {
        log().error(`[ScopeKeys] the key of ${type}:${id} could not be created: ${(err as Error).message}`);
        return null;
    }
}

/** The key row of an app, created on first use for an app made before app keys existed (escrow kept on). */
export async function ensureAppScope(appId: string): Promise<ScopeKeyRow | null> {
    const store = scopeKeyStore();
    const existing = await store.activeKey('a', appId);
    if (existing) return existing;
    const app = await db().getOne('SELECT user_id, organization_id, created_at FROM studio_apps WHERE id = $1', [appId]);
    if (!app) return null;
    const orgId = (app.organization_id as string | null) ?? null;
    if (await existedBefore(app.created_at)) {
        await scopeKeys().createScope({ type: 'a', id: appId, orgId, members: [String(app.user_id)], escrow: true, escrowMark: KEPT_ON_MARK });
    } else {
        await createScopeFor({ type: 'a', id: appId, orgId, ownerId: String(app.user_id) });
    }
    return store.activeKey('a', appId);
}

/**
 * The key row of a person's own data scope, created when it can be: always on a tier with escrow, on zero-knowledge
 * with escrow for an account from before the transition, and for a new account only from their own session. Null
 * when it cannot be created yet (a new zero-knowledge account, asked by background work).
 */
export async function ensureUserDataScope(userId: string, orgIdHint?: string | null): Promise<ScopeKeyRow | null> {
    const store = scopeKeyStore();
    const existing = await store.activeKey('ud', userId);
    if (existing) return existing;
    const user = await db().getOne('SELECT "createdAt" AS created_at FROM users WHERE id = $1', [userId]);
    if (!user) return null;
    const orgId = orgIdHint !== undefined ? orgIdHint : await (nodeRequire('../stores/agent/messageCrypto.js') as { effectiveOrgId: (u: string) => Promise<string | null> }).effectiveOrgId(userId);
    const keys = scopeKeys();
    if ((await tierOf(orgId)) !== 'zk') {
        await keys.createScope({ type: 'ud', id: userId, orgId, members: [userId] });
    } else if (await existedBefore(user.created_at)) {
        await keys.createScope({ type: 'ud', id: userId, orgId, members: [userId], escrow: true, escrowMark: KEPT_ON_MARK });
    } else {
        const session = holderSession(userId);
        if (!session) return null;
        await keys.ensureUserKemKey(userId, session.encryptionKey as Buffer | string);
        await keys.createScope({ type: 'ud', id: userId, orgId, members: [userId], escrow: false, creatorSession: session });
    }
    return store.activeKey('ud', userId);
}

/** The active key row of any scope, created on first use where that is the rule. */
export async function ensureScope(scope: ScopeRef & { orgId?: string | null }): Promise<ScopeKeyRow | null> {
    if (scope.type === 'p') return scopeKeys().ensureProjectScopeKey(scope.id);
    if (scope.type === 'a') return ensureAppScope(scope.id);
    if (scope.type === 'ud') return ensureUserDataScope(scope.id, scope.orgId);
    const store = scopeKeyStore();
    const row = await store.activeKey('o', scope.id);
    if (row) return row;
    await scopeKeys().createScope({ type: 'o', id: scope.id, orgId: scope.orgId ?? scope.id });
    return store.activeKey('o', scope.id);
}

export interface SyncResult { added: number; pending: number; removed: number; failed: number }

/** Give every member a grant and take it from whoever is no longer one (rotating the key). */
export async function syncScopeMembers(scope: ScopeRef, memberIds: string[]): Promise<SyncResult> {
    const out: SyncResult = { added: 0, pending: 0, removed: 0, failed: 0 };
    const active = await ensureScope(scope);
    if (!active) return out;
    const keys = scopeKeys();
    const store = scopeKeyStore();
    const members = new Set(memberIds);
    const grants = await store.grantsOf(active.kid);
    const holders = new Set(grants.map((g) => g.userId));
    // A waiting grant is tried again: this actor may be able to open the key where the last one could not.
    const served = new Set(grants.filter((g) => g.status === 'active').map((g) => g.userId));
    const actorSession = currentScopeSession();
    for (const userId of members) {
        if (served.has(userId)) continue;
        try {
            const { status } = await keys.addMember({ ...scope, userId, actorSession });
            if (status === 'active') out.added += 1;
            else out.pending += 1;
        } catch (err) {
            out.failed += 1;
            log().warn(`[ScopeKeys] a member of ${scope.type}:${scope.id} could not be given its key: ${(err as Error).message}`);
        }
    }
    for (const userId of holders) {
        if (members.has(userId)) continue;
        try {
            await keys.removeMember({ ...scope, userId });
            out.removed += 1;
        } catch (err) {
            out.failed += 1;
            log().error(`[ScopeKeys] a former member of ${scope.type}:${scope.id} still holds its key: ${(err as Error).message}`);
        }
    }
    return out;
}

/** Bring a project's grants in step with its members. Best effort: never fails the change that called it. */
export async function syncProjectScope(projectId: string): Promise<SyncResult | null> {
    try {
        return await syncScopeMembers({ type: 'p', id: projectId }, await projectMemberIds(projectId));
    } catch (err) {
        log().error(`[ScopeKeys] the members of project ${projectId} could not be brought in step: ${(err as Error).message}`);
        return null;
    }
}

/** Bring an app's grants in step with its members. Best effort, like syncProjectScope. */
export async function syncAppScope(appId: string): Promise<SyncResult | null> {
    try {
        return await syncScopeMembers({ type: 'a', id: appId }, await appMemberIds(appId));
    } catch (err) {
        log().error(`[ScopeKeys] the members of app ${appId} could not be brought in step: ${(err as Error).message}`);
        return null;
    }
}

/**
 * Background work is about to touch data of this scope: may it? Inside a request the member's own grant counts;
 * outside one only escrow does. Throws ScopeAutomationsOff ("Automations are off for ...") when escrow is off and no
 * member is asking; nothing is read or written.
 */
export async function assertScopeReachable(scope: ScopeRef & { orgId?: string | null }): Promise<void> {
    const session = currentScopeSession();
    const row = await ensureScope(scope);
    if (!row) {
        if (!session) throw new ScopeAutomationsOff(scope);
        return;
    }
    try {
        const { key } = await scopeKeys().getScopeKey({ type: scope.type as ScopeType, id: scope.id, session });
        key.fill(0);
    } catch (err) {
        if (err instanceof ScopeKeyUnavailable && !session) throw new ScopeAutomationsOff(scope);
        throw err;
    }
}
