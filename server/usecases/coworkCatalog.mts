/** A Cowork planner can inspect exactly the actions it may propose for this owner and assignment. */
import { createRequire } from 'node:module';
import { policyOfOwner, runRefusalOf, type CoworkPolicy } from '../core/entitlements/coworkPolicy.mts';
import { canonicalIntegrationId } from '../core/integrations/integrationIdAliases.mts';
import { aiToolsOf, stepsOf } from '../core/cowork/plan/planWalk.mts';
import type { Definition } from '../core/cowork/plan/planTypes.mts';
import type { Catalog } from './coworkDraftLoop.mts';

const nodeRequire = createRequire(import.meta.url);
type Action = { name: string };
type App = { id: string; available: boolean; permitted: boolean; connected: boolean; actions: Action[] };
type Resolved = { apps: App[]; toolNames?: Set<string>; catalogError?: string };
type List = readonly string[] | null | undefined;

function restriction(list: List) {
    if (!Array.isArray(list)) return () => true;
    const ids = new Set(list.map(canonicalIntegrationId));
    return (id: string) => ids.has(canonicalIntegrationId(id));
}

/** Drop unavailable rows, their input schemas and the builder's unfiltered, non-enumerable tool definitions. */
export function planningCatalog(source: Resolved, policy: CoworkPolicy, selected?: List) {
    const toolNames = new Set<string>();
    const allowed = restriction(policy.unattendedApps);
    const chosen = restriction(selected);
    if (source.catalogError || !(source.toolNames instanceof Set) || runRefusalOf(policy)) {
        return { apps: [], toolNames, catalogError: 'unavailable', tablesAllowed: false };
    }
    const apps = [];
    for (const app of source.apps) {
        if (!app.available || !app.connected || !app.permitted || !allowed(app.id) || !chosen(app.id)) continue;
        const actions = app.actions.filter(action => source.toolNames?.has(action.name));
        if (!actions.length) continue;
        for (const action of actions) toolNames.add(action.name);
        apps.push({ ...app, actions });
    }
    return { apps, toolNames, tablesAllowed: allowed('datatables') && chosen('datatables') };
}

/** Saved choices can outlive a credential or grant. Only describe the current selection in the generated brief. */
export function selectedApps(catalog: Catalog, selected?: List) {
    if (!Array.isArray(selected)) return null;
    const available = Array.isArray(catalog.apps) ? catalog.apps.map(app => canonicalIntegrationId(app.id)) : [];
    if (catalog.tablesAllowed === true) available.push('datatables');
    return selected.filter(id => available.includes(canonicalIntegrationId(id)));
}

export function toolsOfCatalog(catalog: Catalog): ReadonlySet<string> {
    return catalog.toolNames instanceof Set ? catalog.toolNames : new Set<string>();
}

/** A repair includes the old steps in full. Stop before sending the model a step whose app has gone away. */
export function canDescribePlan(plan: Definition, catalog: Catalog): boolean {
    const tools = toolsOfCatalog(catalog);
    return stepsOf(plan).every(({ type, step }) => {
        if (type === 'integration_action') return typeof step.tool === 'string' && tools.has(step.tool);
        if (type === 'ai_step') return aiToolsOf(step).every(name => tools.has(name));
        if (type === 'datatable') return catalog.tablesAllowed !== false;
        return true;
    });
}

/** Resolve again for a repair and a goal check as well as the first draft. */
export async function catalogForAssignment(userId: string, session: unknown, selected?: List): Promise<Catalog> {
    const builder = nodeRequire('../automation/builderCatalog.js') as { buildCatalogForUser: (id: string, session: unknown) => Promise<Resolved> };
    const [source, policy] = await Promise.all([builder.buildCatalogForUser(userId, session), policyOfOwner(userId)]);
    return planningCatalog(source, policy, selected);
}
