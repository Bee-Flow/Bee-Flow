/**
 * ownerGate.mts: may this automation's owner still have it run?
 *
 * A run acts with its owner's standing (connections, datatables, organisation),
 * so it needs an owner whose account is plainly active
 * (auth/accountStatusGate.isActiveAccount) and whose organisation still has
 * the `automations` capability: the rule the scheduler applies before a tick
 * (scheduler/ticks.js ownerMayRun), asked here by executeAutomation for every
 * trigger kind (webhook, app event, form, manual, agent call, ...).
 *
 * Never start on a missing account or a failed lookup. An automation
 * stamped with an organisation must still belong to a member of it. Group
 * membership counts, including for accounts with no direct organisation.
 * Propagate a failed lookup so a caller can distinguish it from a refusal.
 */

import { createRequire } from 'node:module';
import { isStagePrincipal, type StageRights } from '../../shared/stagePrincipal.mts';
import { principalIssue } from '../automationModel/principalAccess.mts';

const nodeRequire = createRequire(import.meta.url);

export interface OwnerRef {
    id?: string;
    projectId?: string | null;
    definition?: unknown;
    liveDefinition?: unknown;
    userId: string;
    organizationId?: string | null;
}

interface OwnerRow {
    organizationId?: string | null;
    status?: string | null;
}

export interface OwnerGateDeps {
    grantFor: (a: OwnerRef) => Promise<StageRights | null>;
    organizationEntitled: (orgId: string) => Promise<boolean>;
    getUser: (userId: string) => Promise<OwnerRow | null>;
    isActiveAccount: (row: OwnerRow | null) => boolean;
    isMember: (userId: string, orgId: string) => Promise<boolean>;
    hasCapability: (capId: string, ctx: { userId: string; orgId: string | null }) => Promise<boolean>;
}

function defaultDeps(): OwnerGateDeps {
    return {
        grantFor: a => nodeRequire('../../stores/solutionStageStore.js').principalGrantFor(a),
        organizationEntitled: orgId => nodeRequire('../entitlements/entitlements.js').hasCapability('automations', { orgId }),
        getUser: (userId) => nodeRequire('../../stores/userStore.js').getUser(userId),
        isActiveAccount: (row) => nodeRequire('../../auth/accountStatusGate.js').isActiveAccount(row),
        isMember: async (id, orgId) => {
            const { orgScope } = nodeRequire('../../auth/orgScope.js') as typeof import('../../auth/orgScope.js');
            const scope = await orgScope({ session: { user: { id } } }, { strict: true });
            return scope.memberOrgIds.has(orgId);
        },
        hasCapability: (capId, ctx) => nodeRequire('../entitlements/entitlements.js').hasCapability(capId, ctx),
    };
}

async function principalRefusal(a: OwnerRef, d: OwnerGateDeps) {
    if (!a.id || !a.projectId || !a.organizationId) return 'inactive';
    const grant = await d.grantFor(a);
    if (!grant?.enabled) return 'inactive';
    if (principalIssue(a.definition, grant)) return 'not_entitled';
    return await d.organizationEntitled(a.organizationId) ? null : 'not_entitled';
}

/** A refusal reason, or null once the account and its standing have been verified. */
export async function ownerRefusal(a: OwnerRef, deps: Partial<OwnerGateDeps> = {}): Promise<'inactive' | 'not_entitled' | null> {
    if (!a?.userId) return 'inactive';
    const d = { ...defaultDeps(), ...deps };
    if (isStagePrincipal(a.userId)) return principalRefusal(a, d);
    const owner = await d.getUser(a.userId);
    if (!owner || !d.isActiveAccount(owner)) return 'inactive';
    const orgId = a.organizationId || owner.organizationId || null;
    if (orgId && orgId !== owner.organizationId && !await d.isMember(a.userId, orgId)) return 'not_entitled';
    const entitled = await d.hasCapability('automations', { userId: a.userId, orgId });
    return entitled ? null : 'not_entitled';
}
