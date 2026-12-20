/**
 * A bridge hands its caller a stable run id, but a successful leg may only
 * have handed off a wait. Read the journey again on every poll, keeping the
 * bridge's own grant and privacy rules on every leg.
 */
import { createRequire } from 'node:module';
import { isDurableWait } from '../core/automationModel/durableWait.mts';

const nodeRequire = createRequire(import.meta.url);
type Store = Pick<typeof import('../stores/automationStore.js'), 'getAutomation' | 'getRun' | 'getRunsInChain'>;
type Run = NonNullable<Awaited<ReturnType<Store['getRun']>>> & { organizationId?: string | null; output?: unknown };
type Automation = NonNullable<Awaited<ReturnType<Store['getAutomation']>>>;
type Owner = { userId: string; organizationId?: string | null };
type Scope = Owner & { automationId: string; triggerKind: string; accept: (leg: Run) => boolean };

// Older personal automations have no explicit org. Match runSetup's
// effective organisation for those records, using the owner, never a visitor.
export async function inOwnerScope(automation: Automation, owner: Owner): Promise<boolean> {
    if (!owner.userId || automation.userId !== owner.userId) return false;
    if (automation.organizationId || !owner.organizationId) {
        return (automation.organizationId ?? null) === (owner.organizationId ?? null);
    }
    const users = nodeRequire('../stores/userStore') as typeof import('../stores/userStore.js');
    const user = await users.getUser(owner.userId);
    return user?.organizationId === owner.organizationId;
}

function inJourney(leg: Run, origin: Run, scope: Scope): boolean {
    return !!leg.id && leg.userId === scope.userId && leg.automationId === scope.automationId
        && (leg.organizationId == null || leg.organizationId === scope.organizationId)
        && (leg.rootRunId ?? leg.id) === (origin.rootRunId ?? origin.id)
        && leg.triggerKind === scope.triggerKind
        && (leg.startedByUserId ?? null) === (origin.startedByUserId ?? null)
        && scope.accept(leg);
}

// Resume timestamps can tie. Follow the stored parent pointers and refuse
// an incomplete or forked journey rather than guessing which answer to use.
function orderedJourney(legs: Run[], rootId: string): Run[] | null {
    const children = new Map<string, Run>();
    for (const leg of legs) {
        if (leg.id === rootId) continue;
        if (!leg.parentRunId || children.has(leg.parentRunId)) return null;
        children.set(leg.parentRunId, leg);
    }
    const ordered: Run[] = [];
    for (let leg = legs.find(row => row.id === rootId); leg; leg = children.get(leg.id)) {
        if (ordered.length >= legs.length) return null;
        ordered.push(leg);
    }
    return ordered.length === legs.length ? ordered : null;
}

export async function pollJourney(store: Store, origin: Run, scope: Scope) {
    if (!scope.automationId || !inJourney(origin, origin, scope)) return null;
    const automation = await store.getAutomation(scope.automationId);
    if (!automation || automation.id !== scope.automationId || !await inOwnerScope(automation, scope)) return null;
    const rows = await store.getRunsInChain(origin.id);
    if (!rows.some(row => row?.id === origin.id) || !rows.every((row): row is Run => !!row && inJourney(row, origin, scope))) return null;
    const legs = orderedJourney(rows, origin.rootRunId ?? origin.id);
    const current = legs?.at(-1);
    return legs && current ? { legs, current } : null;
}

type CancelTarget = { id: string; status: string; awaitingStepId?: string | null };
export function matchesCancelTarget(run: CancelTarget, body?: { expectedLegId?: string; expectedStepId?: string }): boolean {
    if (body?.expectedLegId !== undefined && body.expectedLegId !== run.id) return false;
    if (body?.expectedStepId === undefined) return true;
    return (run.status === 'awaiting_approval' || run.status === 'awaiting_form' || isDurableWait(run.status))
        && body.expectedStepId === run.awaitingStepId;
}
