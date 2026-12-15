/**
 * A registration can outlive the permission to read its source. Check before
 * fetching samples, polling or renewing. Also check the entered trigger after
 * the runner has selected the live copy, before creating a run with its data.
 */
import { createRequire } from 'node:module';
import { authorisedDelivery, readDeliveryScope } from './ncDeliveryScope.mts';
import { appsForEvent } from '../triggerSources/eventGrants.mts';
import { eventProviders, includesEvent, ownerTools } from '../liveAccess.mts';

const nodeRequire = createRequire(import.meta.url);
type Session = { user?: { id?: string, organizationId?: string | null }, isAdmin?: boolean } | null;
type Watch = { userId: string, provider: string, eventType: string, organizationId?: string | null };
type Gate = {
    isAppOn: (app: string) => boolean;
    effectiveIntegrations: ReadonlySet<string> | null;
    userOrgId?: string | null;
};
interface Dependencies {
    ownerRefusal?: (a: Pick<Watch, 'userId' | 'organizationId'>) => Promise<string | null>;
    resolveGate?: (args: { userId: string, session: Session, isAdmin: boolean }) => Promise<Gate>;
}

function ownerRefusal(a: Watch, deps: Dependencies) {
    const check = deps.ownerRefusal || nodeRequire('../../core/automationRunner/ownerGate.mts').ownerRefusal;
    return check({ userId: a.userId, organizationId: a.organizationId });
}

async function runtimeGate(userId: string, session: Session, deps: Dependencies): Promise<Gate> {
    const resolve = deps.resolveGate || nodeRequire('../../core/integrations/integrationTools.js').resolveRuntimeAppGate;
    return resolve({ userId, session, isAdmin: !!session?.isAdmin });
}

async function catalogAllows(watch: Watch, session: Session) {
    const { provider, eventType, userId, organizationId } = watch;
    const orgId = organizationId || session?.user?.organizationId || null;
    const internal = nodeRequire('../triggerSources/index.js').getTriggerSource(provider)?.availability?.kind === 'check';
    const tools = internal ? [] : await ownerTools(userId, session);
    const providers = await eventProviders({ owner: userId, ownSession: session, orgId }, tools, new Set([provider]));
    return includesEvent(providers, { provider, event: eventType });
}

/**
 * Use the runtime switches for hand-written source clients. These authenticate
 * with their own per-provider credentials. A poll_diff source also requires a
 * concrete, currently available tool, including any MCP credential.
 */
export async function mayReadSource(watch: Watch, session: Session, deps: Dependencies = {}): Promise<boolean> {
    if (!watch.userId || !watch.provider || !watch.eventType || await ownerRefusal(watch, deps)) return false;
    return verifySource(watch, session, deps);
}

async function verifySource(watch: Watch, session: Session, deps: Dependencies) {
    const { userId, provider, eventType } = watch;
    const registry = nodeRequire('../triggerSources/index.js');
    const source = registry.getTriggerSource(provider);
    const event = registry.getEventDef(provider, eventType);
    if (!event || source?.hidden || event.deliverability === 'connector') return false;
    if (source?.availability?.kind !== 'tools' || event.source?.kind === 'poll_diff') {
        const actual = session || await nodeRequire('../../core/automationRunner/sessionResolution.js').resolveUserSession(userId);
        return catalogAllows(watch, actual);
    }
    const gate = await runtimeGate(userId, session, deps);
    if (!gate.effectiveIntegrations || (source._orgId && source._orgId !== gate.userOrgId)) return false;
    return sourceGranted(gate, provider, eventType, source.availability.apps);
}

function sourceGranted(gate: Gate, provider: string, eventType: string, required: readonly string[] | undefined) {
    const apps = appsForEvent(provider, eventType) ?? required;
    return !!apps && apps.some(id => gate.isAppOn(id));
}

type Trigger = { id?: string, kind?: string, appEvent?: { provider?: string, event?: string } };
interface Delivery {
    trigger?: Trigger | null;
    payload: unknown;
    rootStepId?: string | null;
    userId: string;
    organizationId?: string | null;
    session: Session;
}

function matchesEnvelope(payload: unknown, provider: string, event: string): boolean {
    if (!payload || typeof payload !== 'object') return false;
    return 'provider' in payload && 'event' in payload && payload.provider === provider && payload.event === event;
}

/** The run entry point has already checked account, organisation and licence. */
export async function acceptsDelivery(delivery: Delivery, canUse = catalogAllows, scope = readDeliveryScope): Promise<boolean> {
    const { userId, organizationId, trigger, rootStepId, payload, session } = delivery;
    if (trigger?.kind !== 'app_event' || (rootStepId && trigger.id !== rootStepId)) return false;
    const { provider, event } = trigger.appEvent || {};
    if (!userId || !provider || !event || !matchesEnvelope(payload, provider, event)) return false;
    if (!await canUse({ userId, provider, eventType: event, organizationId }, session)) return false;
    return provider !== 'nextcloud' || authorisedDelivery(await scope(delivery), event, payload);
}
