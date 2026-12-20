/** What one connector's `/status` answer means for its row. */

import type { Connector } from './catalog';
import type { IntegrationStatus } from './types';

export interface ConnectorState {
    /** Who it is linked as, when the provider says. */
    identity: string | null;
    /**
     * The admin has not set this provider's client id and secret. Without the
     * provider reporting it, "not connected" and "impossible to connect" look
     * identical, and the user hunts for a button that can never work.
     */
    notConfigured: boolean;
    needsReauth: boolean;
    connected: boolean;
}

export function connectorState(connector: Connector, status: IntegrationStatus | null): ConnectorState {
    const field = connector.identityField;
    return {
        identity: field && status ? (status[field] ?? null) : null,
        notConfigured: connector.reportsConfigured && status?.configured === false,
        needsReauth: Boolean(status?.needsReauth),
        connected: Boolean(status?.connected),
    };
}

/**
 * The catalogue ids that switch a connector's account on (agent-hub
 * utils/integrationFamilies): Google and Microsoft by their apps, the rest by
 * their own id.
 */
const FAMILY_IDS: Readonly<Record<string, readonly string[]>> = {
    google: ['gmail', 'google-calendar', 'google-drive'],
    microsoft: ['outlook', 'outlook-readonly', 'ms-calendar', 'onedrive', 'sharepoint', 'ms-contacts'],
    linkedin: ['linkedin'],
    withings: ['withings'],
    github: ['github'],
};

/**
 * Does this account belong in the list? Settings show only what a member can
 * use (the web's Connections page): an account the organisation did not
 * switch on, or no administrator has set up, is not listed at all, with no
 * "ask your administrator" in its place. One the person already linked stays,
 * so it can still be disconnected. Without the organisation's list (still
 * loading, or none) nothing is hidden for that reason.
 */
export function connectorVisible(
    connector: Connector,
    status: IntegrationStatus | null,
    orgAllowed: readonly string[] | null | undefined,
): boolean {
    const state = connectorState(connector, status);
    if (state.connected || state.needsReauth) return true;
    if (state.notConfigured) return false;
    if (!orgAllowed) return true;
    const family = FAMILY_IDS[connector.provider] ?? [connector.provider];
    return family.some((id) => orgAllowed.includes(id));
}
