/** Integration diagnostics are independent of the catalog, which hides unconfigured apps. */
import { createRequire } from 'node:module';
import { nmbrsStatus } from '../integrations/nmbrsStatus.mts';

const nodeRequire = createRequire(import.meta.url);
type Status = { mode: string; configured: boolean; connected: boolean; needsReauth: boolean; missing: string[] };
type Provider = {
    inspect: (userId: string, credentialStatus?: string) => Promise<Status>;
    toolNames: () => string[];
};

const providers = new Map<string, Provider>([
    ['nmbrs', {
        inspect: nmbrsStatus,
        toolNames: () => nodeRequire('../integrations/nmbrsTools.js').NMBRS_TOOLS.map(
            (tool: { function: { name: string } }) => tool.function.name,
        ),
    }],
]);

export const tool = {
    name: 'integrations_get_status',
    description: 'Check enabled integrations, local setup, authorization, reauthorization and missing requirements for this account, even before connection. No remote probe. Omit provider for all supported integrations.',
    inputSchema: {
        type: 'object', additionalProperties: false,
        properties: { provider: { type: 'string', enum: [...providers.keys()] } },
    },
    outputSchema: {
        type: 'object', required: ['integrations'],
        properties: {
            integrations: {
                type: 'array',
                items: {
                    type: 'object', required: ['provider', 'enabled', 'available', 'missing'],
                    properties: {
                        provider: { type: 'string' }, enabled: { type: 'boolean' }, available: { type: 'boolean' },
                        mode: { type: 'string' }, configured: { type: 'boolean' }, connected: { type: 'boolean' },
                        needsReauth: { type: 'boolean' }, missing: { type: 'array', items: { type: 'string' } },
                    },
                },
            },
        },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, title: 'Integration status' },
};

type Dependencies = {
    gate: (userId: string) => Promise<{ isAppOn: (id: string) => boolean }>;
    grants: (userId: string) => Promise<Array<{ provider: string; status: string }>>;
};

const defaults: Dependencies = {
    gate: userId => nodeRequire('../core/integrations/integrationTools.js').resolveRuntimeAppGate({ userId }),
    // This query reads only provider and status. Access and refresh tokens stay encrypted.
    grants: userId => nodeRequire('../stores/automationCredentialStore.js').listProvidersForUser(userId),
};

export async function getStatus(userId: string, args: Record<string, unknown>, canCall: (name: string) => boolean, deps = defaults) {
    const selected = [...providers].filter(([id]) => args.provider === undefined || id === args.provider);
    if (!selected.length || Object.keys(args).some(key => key !== 'provider')) return { error: 'Invalid provider or unexpected argument.' };
    try {
        const { isAppOn } = await deps.gate(userId);
        const integrations = [];
        let grants: Awaited<ReturnType<Dependencies['grants']>> | undefined;
        for (const [provider, adapter] of selected) {
            if (!isAppOn(provider)) {
                integrations.push({ provider, enabled: false, available: false, missing: ['enableIntegration'] });
                continue;
            }
            grants ??= await deps.grants(userId);
            const grant = grants.find(row => row.provider === provider);
            const { mode, configured, connected, needsReauth, missing } = await adapter.inspect(userId, grant?.status);
            if (!adapter.toolNames().some(canCall)) missing.push('toolAccess');
            integrations.push({
                provider, enabled: true, available: missing.length === 0,
                mode, configured, connected, needsReauth, missing,
            });
        }
        return { integrations };
    } catch {
        // Never echo a store error or connection detail to an MCP client.
        return { error: 'Integration status could not be determined.' };
    }
}
