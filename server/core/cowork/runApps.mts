/**
 * The apps a Cowork run may use while nobody watches: the organisation's `unattendedApps`
 * (core/entitlements/coworkPolicy.mts), for the runs that are no plan. A prompt run (core/aiTaskRunner.js) filters the
 * tools it loads; an agent run (./agentScheduleRun.js) carries the list on its run context, and ./runActivity.mts
 * filters every tool list the agent is offered, including the ones a skill brings mid-turn. A plan run checks its own
 * plan before it starts (./planRun.mts).
 *
 * executeCowork (./coworkRunner.js) reads the policy once per run and puts the list on the task as `unattendedApps`,
 * so no runner reads it again. null is every app.
 *
 * A tool that belongs to no app (web search, a reminder, the review tool) stays. An MCP server or a custom integration
 * is an app of its own (`mcp:<id>`, `custom:<id>`) and needs its own line on the list. When this process cannot tell
 * which app a tool belongs to, a list closes everything but the tools that are always safe: the policy never stops
 * counting because the registry had a bad moment.
 */

import { createRequire } from 'node:module';
import { canonicalIntegrationId } from '../integrations/integrationIdAliases.mts';

const nodeRequire = createRequire(import.meta.url);

type Tool = { function?: { name?: unknown } | null } | null | undefined;
/** The app (or every app that supplies the tool) a tool belongs to; null for no app, undefined when unknown. */
type AppOf = (tool: Tool) => string | readonly string[] | null | undefined;

interface AppIndex {
    appIdForToolDef: (tool: unknown) => string | null;
    isAttributionAvailable: () => boolean;
    _decidingApps: (appId: string, toolName: string) => string[];
}
const appIndex = (): AppIndex => nodeRequire('../agentRuntime/toolPolicy/appIndex.js') as AppIndex;

/** Tools that touch no app and are kept even when nothing can be attributed. */
const ALWAYS_SAFE: ReadonlySet<string> = new Set(['cowork_request_review']);

const nameOf = (tool: Tool): string => (typeof tool?.function?.name === 'string' ? tool.function.name : '');

/**
 * Every app that supplies a tool, the owner first, or null; undefined when this process cannot tell. Two registry
 * entries can ship the same name (`outlook` and `outlook-readonly`: the second owns no name but supplies the reading
 * tools), and a list that names only the narrow one must keep what it supplies, and nothing it does not.
 */
function defaultAppOf(tool: Tool): readonly string[] | null | undefined {
    try {
        const index = appIndex();
        if (!index.isAttributionAvailable()) return undefined;
        const owner = index.appIdForToolDef(tool);
        if (owner === null) return null;
        // An MCP or custom tool carries its own id and is never attributed by name (appIndex._decidingApps).
        return owner.includes(':') ? [owner] : index._decidingApps(owner, nameOf(tool));
    } catch {
        return undefined;
    }
}

const suppliersOf = (found: string | readonly string[] | null | undefined): readonly string[] | null | undefined =>
    (typeof found === 'string' ? [found] : found);

/**
 * The tools of `tools` a run may use under `apps` (null: all of them). A tool of no app stays, a tool that an app on
 * the list supplies stays, anything else goes.
 */
export function withinApps<T extends Tool>(tools: T[], apps: readonly string[] | null | undefined, appOf: AppOf = defaultAppOf): T[] {
    if (!Array.isArray(apps) || !Array.isArray(tools)) return tools;
    const allowed = new Set(apps.map(canonicalIntegrationId));
    return tools.filter((tool) => {
        if (ALWAYS_SAFE.has(nameOf(tool))) return true;
        const supplying = suppliersOf(appOf(tool));
        if (supplying === undefined) return false;
        return supplying === null || supplying.some((app) => allowed.has(canonicalIntegrationId(app)));
    });
}

/** The apps whose tools `withinApps` took out (each named by the app that owns the tool), for the run's log. */
export function appsLeftOut(tools: Tool[], apps: readonly string[] | null | undefined, appOf: AppOf = defaultAppOf): string[] {
    if (!Array.isArray(apps) || !Array.isArray(tools)) return [];
    const kept = new Set(withinApps(tools, apps, appOf));
    return [...new Set(tools.filter((t) => !kept.has(t)).map((t) => suppliersOf(appOf(t))?.[0] ?? 'unknown'))].sort();
}

type RunApps = { unattendedApps?: unknown; enabledApps?: unknown };

/** A stored selection can only narrow the organisation's list, including for a run delegated to an agent. */
export function appsOfRun(task: RunApps | null | undefined): string[] | null {
    const selected = task?.enabledApps;
    const policy = task?.unattendedApps;
    const allowed = Array.isArray(policy) ? policy.filter((a): a is string => typeof a === 'string') : null;
    if (!Array.isArray(selected)) return allowed;
    const ids = allowed && new Set(allowed.map(canonicalIntegrationId));
    return selected.filter((a): a is string => typeof a === 'string' && (!ids || ids.has(canonicalIntegrationId(a))));
}

/** A prompt run's tools under its list (core/aiTaskRunner.js). */
export function withinRunApps<T extends Tool>(task: RunApps | null | undefined, tools: T[]): T[] {
    return withinApps(tools, appsOfRun(task));
}
