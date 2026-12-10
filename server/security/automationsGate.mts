/**
 * May background work (nobody signed in) touch the data of this scope? The one question every unattended runner asks
 * before it reads or writes: Studio triggers (schedules, record triggers, webhooks), mailbox syncs and their hooks,
 * automations on a personal datatable, Cowork runs, knowledge-base syncs, inbound automation webhooks and calls made
 * with an MCP token. The helpers below name the scope for each kind of owner (a person, a project, an app).
 *
 * On every tier but zero-knowledge the server keeps access, so the answer is yes without a key being opened. On
 * zero-knowledge the scope's escrow decides ("allow automations", security/scopeMembership.mts): off, the answer is
 * the ScopeAutomationsOff refusal ("Automations are off for ..."), and the caller stops before anything happens.
 *
 * By default the question is asked as background work even inside a request: an unattended run acts as the owner,
 * not as whoever's request happened to set it off. `memberMayAsk` lets the signed-in member of the current request
 * count instead (a run the owner started by hand).
 */

import { createRequire } from 'node:module';
import type { ScopeRef } from './scopeKeys.mts';
import { AUTOMATIONS_OFF, type ScopeAutomationsOff } from './scopeKeyRing.mts';
import { assertScopeReachable } from './scopeMembership.mts';
import { runWithoutScopeSession } from './scopeSession.mts';

const nodeRequire = createRequire(import.meta.url);

/** Null when background work may go on; the refusal (not thrown) when automations are off for this scope. */
export async function automationsOffFor(scope: ScopeRef & { orgId: string | null }, { memberMayAsk = false }: { memberMayAsk?: boolean } = {}): Promise<ScopeAutomationsOff | null> {
    const { resolvePolicy } = nodeRequire('../stores/encryptionPolicy.js') as { resolvePolicy: (o: string | null) => Promise<{ tier: string }> };
    if ((await resolvePolicy(scope.orgId)).tier !== 'zk') return null;
    try {
        await (memberMayAsk ? assertScopeReachable(scope) : runWithoutScopeSession(() => assertScopeReachable(scope)));
        return null;
    } catch (err) {
        if ((err as { code?: unknown } | null)?.code === AUTOMATIONS_OFF) return err as ScopeAutomationsOff;
        throw err;
    }
}

type GateOpts = { memberMayAsk?: boolean };
interface Db { getOne: (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null> }
const db = (): Db => nodeRequire('../db.js') as Db;

/**
 * The organisation a person acts in: the org on the account, else the first one a group grants (auth/orgScope.js).
 * Read like the policy in automationsOffFor: an unreadable account counts as none. Nothing is lost by that: a job that
 * goes on still needs the scope's key, which background work only gets through escrow, and a write without its key
 * is refused (stores/agent/messageCrypto.js).
 */
async function orgOfUser(userId: string): Promise<string | null> {
    const { effectiveOrgId } = nodeRequire('../stores/agent/messageCrypto.js') as { effectiveOrgId: (u: string) => Promise<string | null> };
    return effectiveOrgId(userId);
}

/** Background work on a person's own data (their chats, documents, personal knowledge bases and tables). */
export async function userAutomationsOff(userId: string, opts: GateOpts = {}): Promise<ScopeAutomationsOff | null> {
    return automationsOffFor({ type: 'ud', id: userId, orgId: await orgOfUser(userId) }, opts);
}

/** Background work on a project's content; the organisation is the project's own. */
export async function projectAutomationsOff(projectId: string, opts: GateOpts = {}): Promise<ScopeAutomationsOff | null> {
    const row = await db().getOne('SELECT organization_id FROM projects WHERE id = $1', [projectId]);
    return automationsOffFor({ type: 'p', id: projectId, orgId: (row?.organization_id as string | null | undefined) || null }, opts);
}

/** Background work on a Studio app's data; the organisation is the app's own. */
export async function appAutomationsOff(appId: string, opts: GateOpts = {}): Promise<ScopeAutomationsOff | null> {
    const row = await db().getOne('SELECT organization_id FROM studio_apps WHERE id = $1', [appId]);
    return automationsOffFor({ type: 'a', id: appId, orgId: (row?.organization_id as string | null | undefined) || null }, opts);
}

/** Work an owner set up to run without them (an automation, a Cowork item): a project's when it has one, else their own. */
export async function ownerAutomationsOff({ userId, projectId = null }: { userId: string; projectId?: string | null }, opts: GateOpts = {}): Promise<ScopeAutomationsOff | null> {
    if (projectId) {
        const off = await projectAutomationsOff(projectId, opts);
        if (off) return off;
    }
    return userAutomationsOff(userId, opts);
}
