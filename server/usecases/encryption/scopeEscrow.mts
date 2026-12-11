/**
 * "Allow automations" for one scope (a project, a Studio app, a person's own data): what the settings page shows and
 * the switch behind it. The switch is the scope's escrow (security/scopeKeys.mts `setEscrow`): on, the server can
 * open the scope's key for background work; off, only members' own sessions can, and background work stops with
 * "Automations are off for ...". The change is audited by setEscrow.
 *
 * Who may switch it is the route's question (a project's owner or an organisation admin, an app's owner, the person
 * for their own data); this module assumes it was answered.
 */

import { scopeKeys, sessionOf, type ScopeRef } from '../../security/scopeKeys.mts';
import { ensureScope, syncScopeMembers, projectMemberIds, appMemberIds, KEPT_ON_MARK } from '../../security/scopeMembership.mts';
import { DERIVED_KEY_MARK } from '../../security/projectScopeKeys.mts';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface EscrowView {
    /** The server can open this scope for background work. */
    allowAutomations: boolean;
    /** It cannot be switched off on this tier (managed, none). */
    fixed: boolean;
    tier: string;
    /** It is on because the content existed before this setting did (zero-knowledge only). */
    keptOn: boolean;
    /** The scope has no key yet (nothing is sealed under it). */
    pending: boolean;
}

async function tierOf(orgId: string | null): Promise<string> {
    const { resolvePolicy } = nodeRequire('../../stores/encryptionPolicy.js') as { resolvePolicy: (o: string | null, x: { strict: boolean }) => Promise<{ tier: string }> };
    return (await resolvePolicy(orgId, { strict: true })).tier;
}

/** What the setting looks like for this scope. `orgId` is the scope's own organisation. */
export async function escrowView(scope: ScopeRef & { orgId: string | null }): Promise<EscrowView> {
    const tier = await tierOf(scope.orgId);
    const row = await ensureScope(scope);
    if (!row) return { allowAutomations: false, fixed: false, tier, keptOn: false, pending: true };
    const on = !!row.escrowWrap;
    const by = row.escrowEnabledBy ?? '';
    return {
        allowAutomations: on,
        fixed: tier !== 'zk',
        tier,
        keptOn: on && tier === 'zk' && (by === KEPT_ON_MARK || by === DERIVED_KEY_MARK || by === 'system'),
        pending: false,
    };
}

async function membersOf(scope: ScopeRef): Promise<string[]> {
    if (scope.type === 'p') return projectMemberIds(scope.id);
    if (scope.type === 'a') return appMemberIds(scope.id);
    return [scope.id];
}

/**
 * Switch it. Turning it off first gives every member their own grant (through the escrow that is still there), so
 * the members keep their content; the key is then rotated without escrow. Turning it on needs the asker to hold the
 * key. Answers the new view.
 */
export async function switchEscrow(scope: ScopeRef & { orgId: string | null }, enabled: boolean, reqSession: Parameters<typeof sessionOf>[0]): Promise<EscrowView> {
    const actorSession = sessionOf(reqSession);
    if (!enabled) await syncScopeMembers(scope, await membersOf(scope));
    await scopeKeys().setEscrow({ type: scope.type, id: scope.id, enabled, actorSession });
    return escrowView(scope);
}
