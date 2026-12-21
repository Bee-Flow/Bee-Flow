/**
 * Connection preflight for an eligible new owner. These are permission checks,
 * not test calls. Never return credentials, labels, tool inputs or provider
 * errors, and never consult the session of the person doing the handover.
 */
import { createRequire } from 'node:module';
import type { AutomationDefinition } from '../core/automationModel/automationGraph.js';
import { liveCatalog } from './liveAccess.mts';

const nodeRequire = createRequire(import.meta.url);
const { listSteps } = nodeRequire('../core/automationModel/automationGraph.js') as typeof import('../core/automationModel/automationGraph.js');
const { resolveRunPolicy } = nodeRequire('../core/automationRunner/runPolicy.js') as typeof import('../core/automationRunner/runPolicy.js');

type Status = 'available' | 'missing' | 'previous_owner' | 'unknown';
interface Check {
    kind: 'action' | 'event' | 'http' | 'agent' | 'block';
    step: string;
    status: Status;
}
interface Context {
    owner: string;
    previousOwner: string;
    orgId: string;
    groups: string[];
}
type Catalogue = Pick<Awaited<ReturnType<typeof liveCatalog>>, 'availableTools' | 'eventErrors'>;
interface Checks {
    catalog?: typeof liveCatalog;
    agents?: (def: AutomationDefinition, id: string) => Promise<Set<string> | null>;
    authorize?: (input: { connectionId: string; runningUserId: string; runningUserOrgId: string; runningUserGroups: string[] }) =>
        Promise<{ ok: boolean; connection?: { provider: string; ownerUserId: string } }>;
}

async function credentialStatus(id: string, ctx: Context, deps: Checks): Promise<Status> {
    const authorize: NonNullable<Checks['authorize']> = deps.authorize || nodeRequire('../stores/integrationConnectionStore.js').authorizeConnectionUse;
    try {
        const { ok, connection } = await authorize({
            connectionId: id, runningUserId: ctx.owner, runningUserOrgId: ctx.orgId, runningUserGroups: ctx.groups,
        });
        if (!ok || connection?.provider !== 'http') return 'missing';
        return connection.ownerUserId === ctx.previousOwner ? 'previous_owner' : 'available';
    } catch { return 'unknown'; }
}

function eventChecks(def: AutomationDefinition, catalog: Catalogue | null): Check[] {
    const starts = [def.trigger, ...(Array.isArray(def.triggers) ? def.triggers : [])];
    return starts.flatMap((trigger, index) => {
        if (trigger?.kind !== 'app_event') return [];
        const path = index ? `triggers[${index - 1}].appEvent.event` : 'trigger.appEvent.event';
        const missing = catalog?.eventErrors.some(e => e.path === path);
        return [{ kind: 'event', step: String(index + 1), status: !catalog ? 'unknown' : missing ? 'missing' : 'available' }];
    });
}

function hasAll(available: Set<string> | null | undefined, names: string[]): Status {
    if (!available) return 'unknown';
    return names.every(name => available.has(name)) ? 'available' : 'missing';
}

function stepChecks(def: AutomationDefinition, catalog: Catalogue | null, agents: Set<string> | null) {
    const checks = eventChecks(def, catalog);
    const credentials: { step: string; id: string }[] = [];
    for (const { step, layer, path } of listSteps(def)) {
        const ref = step.id ? [layer, step.id].filter(Boolean).join('/') : path;
        if (step.type === 'http_request' && step.auth?.connectionId) {
            credentials.push({ step: ref, id: step.auth.connectionId });
        } else if (step.type === 'integration_action') {
            checks.push({ step: ref, kind: 'action', status: hasAll(catalog?.availableTools, [step.tool]) });
        } else if (step.type === 'code' && Array.isArray(step.allowedTools) && step.allowedTools.length) {
            checks.push({ step: ref, kind: 'action', status: hasAll(catalog?.availableTools, step.allowedTools) });
        } else if (step.type === 'ai_step' && step.agentId) {
            checks.push({ step: ref, kind: 'agent', status: hasAll(agents, [String(step.agentId).trim()]) });
        } else if (step.type === 'call_block') {
            // Access to a separately versioned Step and its nested dependencies
            // can change independently of this automation.
            checks.push({ step: ref, kind: 'block', status: 'unknown' });
        }
    }
    return { checks, credentials };
}

export async function inspectHandover(def: AutomationDefinition, ctx: Context, deps: Checks = {}) {
    const catalogFor = deps.catalog || liveCatalog;
    const agentsFor: NonNullable<Checks['agents']> = deps.agents || nodeRequire('./liveSideEffects.js').agentsFor;
    const [catalog, agents] = await Promise.all([
        catalogFor(def, { owner: ctx.owner, orgId: ctx.orgId, ownSession: null }, {}).catch(() => null),
        agentsFor(def, ctx.owner).catch(() => null),
    ]);
    const { checks, credentials } = stepChecks(def, catalog, agents);
    // Reuse a verdict for repeated references and bound database concurrency.
    const known = new Map<string, Status>();
    for (const { id, step } of credentials) {
        const status = known.get(id) || await credentialStatus(id, ctx, deps);
        known.set(id, status);
        checks.push({ kind: 'http', step, status });
    }
    return { checks, callerConnections: resolveRunPolicy(def).connections === 'caller' };
}
