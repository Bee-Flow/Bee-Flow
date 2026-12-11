/**
 * Everything the Apps picker needs: which apps this user can reach, which of
 * them are switched on, and how to switch one.
 *
 * Extracted from InputArea so the Cowork composer can have the same picker
 * rather than a second copy of it. The four sources are fetched here —
 * the user's integration status, n8n workflows, connected MCP servers and the
 * Reusable Steps published "in chat".
 *
 * `enabledApps` is a *user preference*, not a per-message selection: it is
 * stored server-side and nothing is sent along at submit time. That is why
 * this hook returns no "selected" value — a cowork brief and a chat message
 * draw on the same list, which is also how the backend sees it.
 *
 * A switch turned off is also saved as `disabledApps`. The server keeps an
 * auto-enabled app (Outlook, OneDrive, maps, ...) on whatever the enabled
 * list says, because an old list never named it; only that second list tells
 * it the person switched one off (server/core/integrations/userDisabledApps.mts).
 */
import { useCallback, useState } from 'react';
import { useAppsCatalogSources } from '../api/queries/coreAppsCatalog';
import { useIntegrationStatus } from './useIntegrationStatus';
import { APP_DEFS, buildAppCatalog, filterAvailableApps } from '../components/apps/appCatalog';
import type { AppDef } from '../components/apps/appCatalog';
import { apiRequest } from '@/api/typedRequest';

/** One entry of the picker (the gate flags filterAvailableApps reads included). */
export type CatalogApp = AppDef;

// Local names kept from when appCatalog was JavaScript (they held typed views).
const buildCatalog = buildAppCatalog;
const filterApps = filterAvailableApps;

export interface UseAppsCatalogOptions {
    /** The agent's own integration allow-list, when a chat runs as an agent. */
    agentIntegrations?: string[] | null;
}

/** The saved preference: the apps switched on (null = all) and the ones switched off. */
interface AppPrefs {
    enabled: string[] | null;
    disabled: string[];
}

export interface UseAppsCatalogReturn {
    availableApps: CatalogApp[];
    isAppEnabled: (appId: string) => boolean;
    toggleApp: (appId: string) => void;
}

export default function useAppsCatalog(
    { agentIntegrations = null }: UseAppsCatalogOptions = {},
): UseAppsCatalogReturn {
    // The /ai/user-settings payload, module-cached by the shared hook so this
    // is not a third caller of that endpoint.
    const { integrationStatus } = useIntegrationStatus();

    // Three best-effort reads: a source that fails contributes no apps.
    const { n8nWorkflows, mcpServers, exposedSteps } = useAppsCatalogSources();
    // enabled: null = every app enabled. Seeded from the cached settings
    // payload and then owned locally, so toggling never has to invalidate
    // that cache.
    const [prefs, setPrefs] = useState<AppPrefs>({ enabled: null, disabled: [] });
    const [seeded, setSeeded] = useState(false);
    const enabledApps = prefs.enabled;

    if (!seeded && integrationStatus) {
        setPrefs({
            enabled: Array.isArray(integrationStatus.enabledApps) ? integrationStatus.enabledApps as string[] : null,
            disabled: Array.isArray(integrationStatus.disabledApps) ? integrationStatus.disabledApps as string[] : [],
        });
        setSeeded(true);
    }

    const toggleApp = useCallback((appId: string) => {
        setPrefs(prev => {
            const defaults: string[] = APP_DEFS.filter(a => !a.requiresNone).map(a => a.id);
            const current = prev.enabled || defaults;
            const switchingOff = current.includes(appId);
            const enabled = switchingOff ? current.filter(id => id !== appId) : [...current, appId];
            const others = prev.disabled.filter(id => id !== appId);
            const disabled = switchingOff ? [...others, appId] : others;
            // Persist to the server, fire-and-forget: the switch flipping
            // instantly matters more than confirming the write.
            apiRequest('POST /ai/user-settings', { body: { enabledApps: enabled, disabledApps: disabled } }).catch(() => { });
            return { enabled, disabled };
        });
    }, []);

    const isAppEnabled = useCallback(
        (appId: string) => (enabledApps ? enabledApps.includes(appId) : true),
        [enabledApps],
    );

    const availableApps = filterApps(
        buildCatalog({ n8nWorkflows, mcpServers, exposedSteps }),
        {
            integrationStatus: integrationStatus || {},
            orgEnabledIntegrations: (integrationStatus?.orgEnabledIntegrations as string[] | null) ?? null,
            agentIntegrations,
        },
    );

    return { availableApps, isAppEnabled, toggleApp };
}
