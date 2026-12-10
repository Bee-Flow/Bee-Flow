import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { z } = require('../../utils/zod.js') as typeof import('../../utils/zod.js');
const { CANONICAL_IDS } = require('./piiCategories.js') as typeof import('./piiCategories.js');
const { isCustomTypeId } = require('./customTypes/ids.js') as typeof import('./customTypes/ids.js');
const builtIn = new Set(CANONICAL_IDS);
const SEARCH_TOOLS = new Set(['agent_search', 'web_search', 'search', 'brave_search', 'browse_web', 'read_url', 'web_screenshot']);

export const WEB_SEARCH_APP_ID = 'agent-search';
export const isWebSearchTool = (name: unknown): boolean => typeof name === 'string' && SEARCH_TOOLS.has(name.toLowerCase());
export const isCustomAppId = (id: string): boolean => /^custom:[a-z0-9]{4,16}$/.test(id);
export const isMcpAppId = (id: string): boolean => /^mcp:[a-zA-Z0-9_-]{1,128}$/.test(id);

export interface AppPiiPolicy {
    scanEnabled: boolean;
    blockCategories: string[];
}

export type AppPiiPolicies = Record<string, AppPiiPolicy>;

export const _deps = {
    registryAppId: (name: string): string | null => {
        const index = require('../agentRuntime/toolPolicy/appIndex.js') as typeof import('../agentRuntime/toolPolicy/appIndex.js');
        return index.appIdForTool(name);
    },
};

/** Match only server-owned tool identities. A custom integration's slug is globally unique. */
export function appIdForPolicy(toolName: unknown, mcpOwners?: ReadonlyMap<string, string>): string | null {
    if (typeof toolName !== 'string') return null;
    if (isWebSearchTool(toolName)) return WEB_SEARCH_APP_ID;
    if (toolName.startsWith('cint_')) {
        const id = `custom:${toolName.split('_')[1]}`;
        return isCustomAppId(id) ? id : null;
    }
    return mcpOwners?.get(toolName) ?? registryAppId(toolName);
}

function registryAppId(toolName: string): string | null {
    try {
        return _deps.registryAppId(toolName);
    } catch (error) {
        const { fallback } = require('../../utils/bestEffort.js') as typeof import('../../utils/bestEffort.js');
        return fallback('privacy/toolAppPolicies:registry', error, null);
    }
}

export function appPolicyForTool(policy: unknown, cls: string, toolName: unknown): AppPiiPolicy | undefined {
    const table = (policy as Record<string, AppClassPolicy> | null | undefined)?.[cls];
    if (!table?.appPolicies || Object.keys(table.appPolicies).length === 0) return undefined;
    const appId = appIdForPolicy(toolName, table.mcpOwners);
    return appId && Object.hasOwn(table.appPolicies, appId) ? table.appPolicies[appId] : undefined;
}

interface AppClassPolicy {
    blockCategories?: unknown;
    appPolicies?: AppPiiPolicies;
    mcpOwners?: ReadonlyMap<string, string>;
}

export function appScanFailsClosed(failureMode: unknown, app: AppPiiPolicy | undefined): boolean {
    return app?.scanEnabled === true && failureMode !== 'fail_open';
}

export function appPoliciesSchema(isRegistryApp: (id: string) => boolean) {
    const entry = z.object({
        scanEnabled: z.boolean(),
        blockCategories: z.array(z.string().refine(c => builtIn.has(c) || isCustomTypeId(c))).max(64),
    }).strict();
    return z.record(z.string().refine(id => id === WEB_SEARCH_APP_ID || isCustomAppId(id) || isMcpAppId(id) || isRegistryApp(id)), entry)
        .refine((value: AppPiiPolicies) => Object.keys(value).length <= 128, 'An app policy list holds at most 128 destinations.');
}

/** Discard invalid rules in legacy rows while keeping an explicit, empty block list. */
export function normaliseAppPolicies(raw: unknown, ownTypes?: ReadonlySet<string>): AppPiiPolicies | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const rows = Object.entries(raw as Record<string, Partial<AppPiiPolicy> | null>)
        .filter(([, value]) => typeof value?.scanEnabled === 'boolean' && Array.isArray(value.blockCategories))
        .slice(0, 128)
        .map(([id, value]) => [id, {
            scanEnabled: value?.scanEnabled === true,
            blockCategories: [...new Set(value?.blockCategories?.filter(c => builtIn.has(c)
                || (isCustomTypeId(c) && (!ownTypes || ownTypes.has(c)))))].slice(0, 64),
        }] as const);
    return rows.length ? Object.fromEntries(rows) : undefined;
}

/** The exact names the dispatcher resolves. The first server owns a colliding name. */
export function mcpToolOwners(servers: readonly { id: string; tools_cache?: readonly { name: string }[] }[]): Map<string, string> {
    const owners = new Map<string, string>();
    for (const server of servers) {
        for (const tool of server.tools_cache ?? []) {
            const name = `mcp_${server.id}_${tool.name}`.replace(/[^a-zA-Z0-9_]/g, '_');
            if (!owners.has(name)) owners.set(name, `mcp:${server.id}`);
        }
    }
    return owners;
}

export async function resolveMcpPolicyOwners(policy: AppClassPolicy): Promise<void> {
    if (!Object.keys(policy.appPolicies ?? {}).some(isMcpAppId)) return;
    try {
        const store = require('../../stores/mcpStore.js') as typeof import('../../stores/mcpStore.js');
        policy.mcpOwners = mcpToolOwners(await store.getEnabledServers());
    } catch (error) {
        const { fallback } = require('../../utils/bestEffort.js') as typeof import('../../utils/bestEffort.js');
        fallback('privacy/toolAppPolicies:mcpOwnership', error);
    }
}
