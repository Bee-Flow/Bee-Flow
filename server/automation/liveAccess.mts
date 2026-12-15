/**
 * Go-live uses the same resolved tools as an unattended run and the same
 * events as the picker. A missing grant is a finding. An incomplete lookup
 * throws so the caller can refuse temporarily without changing the live copy.
 */
import { createRequire } from 'node:module';
import type { AutomationDefinition } from '../core/automationModel/automationGraph.js';
import type { ToolAppEntry } from './toolRegistry.js';

const nodeRequire = createRequire(import.meta.url);

type Tool = { function?: { name?: string, parameters?: { required?: string[] } } };
type Session = { user?: { id?: string, organizationId?: string | null }, isAdmin?: boolean };
type EventRef = { provider?: string, event?: string };
type Trigger = { kind?: string, appEvent?: EventRef };
interface GrantDeps {
    getIntegrationTools?: (input: { userId: string, session: Session | null, isAdmin: boolean, automationStep: true }) => Promise<{ tools: Tool[] }>;
    resolveUserSession?: (id: string) => Promise<Session | null>;
    toolRegistry?: { TOOL_REGISTRY: ToolAppEntry[], loadTools: (entry: ToolAppEntry) => Tool[] };
}
const builtIn = new Set(['approvals', 'meeting-notes', 'support']);

type Provider = { id: string, events: { id: string, deliverability?: string }[] };
interface AccessContext {
    owner: string;
    orgId: string | null;
    ownSession: Session | null;
}

function startEvents(def: AutomationDefinition) {
    const triggers: (Trigger | undefined)[] = [def.trigger, ...(Array.isArray(def.triggers) ? def.triggers : [])];
    return triggers.flatMap((trigger, i) => {
        if (trigger?.kind !== 'app_event') return [];
        const path = i ? `triggers[${i - 1}].appEvent` : 'trigger.appEvent';
        return [{ ...trigger.appEvent, path }];
    });
}

function toolParams(tools: Tool[]) {
    const required: Record<string, string[]> = Object.create(null);
    const names = new Set<string>();
    for (const tool of tools) {
        const fn = tool?.function;
        if (!fn?.name) continue;
        names.add(fn.name);
        if (Array.isArray(fn.parameters?.required)) required[fn.name] = fn.parameters.required;
    }
    return { availableTools: names, toolRequiredParams: required };
}

function connectedApps(names: Set<string>, deps: GrantDeps) {
    const { TOOL_REGISTRY, loadTools }: NonNullable<GrantDeps['toolRegistry']> = deps.toolRegistry || nodeRequire('./toolRegistry.js');
    return TOOL_REGISTRY.map(entry => ({
        id: entry.app, label: entry.label,
        available: loadTools(entry).some(t => !!t?.function?.name && names.has(t.function.name)),
    }));
}

export function includesEvent(providers: Provider[], { provider, event }: EventRef): boolean {
    // Older Graph subscriptions use the original name for calendar changes.
    const id = provider === 'msgraph' && event === 'event.updated' ? 'event.changed' : event;
    return providers.some(p => p.id === provider && p.events.some(e => e.id === id && e.deliverability !== 'connector'));
}

export async function ownerTools(userId: string, session: Session | null, deps: GrantDeps = {}): Promise<Tool[]> {
    const getTools = deps.getIntegrationTools || nodeRequire('../core/integrations/integrationTools.js').getIntegrationTools;
    const response = await getTools({ userId, session, isAdmin: !!session?.isAdmin, automationStep: true });
    if (!Array.isArray(response?.tools)) throw new Error('Missing automation tool catalog');
    return response.tools;
}

/** Limit auxiliary feature lookups to the providers the definition uses. */
export async function eventProviders(ctx: AccessContext, tools: Tool[], requested: Set<string>, deps: GrantDeps = {}): Promise<Provider[]> {
    const { buildAppEventProvidersFor } = nodeRequire('./builderPickerCatalog.js');
    const { availableTools } = toolParams(tools);
    return buildAppEventProvidersFor({
        userId: ctx.owner, session: ctx.ownSession, orgId: ctx.orgId, requested,
        apps: connectedApps(availableTools, deps), userToolNames: availableTools, userToolDefs: tools,
    });
}

export async function liveCatalog(def: AutomationDefinition, ctx: AccessContext, deps: GrantDeps) {
    const { listSteps } = nodeRequire('../core/automationModel/automationGraph.js') as typeof import('../core/automationModel/automationGraph.js');
    const starts = startEvents(def);
    const needsTools = starts.some(t => !builtIn.has(t.provider || '')) || listSteps(def).some(({ step }) =>
        step.type === 'integration_action' || (step.type === 'code' && step.allowedTools?.length));
    if (!needsTools && !starts.length) return { availableTools: null, toolRequiredParams: null, eventErrors: [] };
    const { owner, orgId } = ctx;
    if (!owner) throw new Error('Missing owner');
    // Never borrow the publishing editor's connections.
    const resolve = deps.resolveUserSession || nodeRequire('../core/automationRunner/sessionResolution.js').resolveUserSession;
    const ownSession = ctx.ownSession || await resolve(owner);
    const tools = needsTools ? await ownerTools(owner, ownSession, deps) : [];
    const requested = new Set(starts.map(t => t.provider || ''));
    const providers = starts.length ? await eventProviders({ owner, orgId, ownSession }, tools, requested, deps) : [];
    const eventErrors = starts.filter(t => !includesEvent(providers, t)).map(t => ({
        code: 'trigger.app_event_unavailable', severity: 'error', path: t.path + '.event',
        message: 'This event is unavailable for the automation owner.',
        hint: 'Choose an available event or ask the owner to check their app access and connection.',
    }));
    return { ...toolParams(tools), eventErrors };
}
