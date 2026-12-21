/** Unavailable saved choices stay visible. Only an explicit change clears the old filter. */

import type { FormDraft } from '@/features/flow-editor/formState';
import { eventProviders, selectableSources, type EventProvider } from '@/features/flow-editor/model/triggerCatalog';

/**
 * Names for providers a SAVED trigger can name but the catalog no longer
 * lists (hidden, or availability revoked). Never used to LIST a provider.
 */
export const LEGACY_PROVIDER_LABELS: Readonly<Record<string, string>> = {
    gmail: 'Gmail',
    'google-calendar': 'Google Calendar',
    'google-drive': 'Google Drive',
    nextcloud: 'Nextcloud',
    support: 'Support Inbox',
    msgraph: 'Microsoft 365 (Outlook)',
    sharepoint: 'SharePoint',
    github: 'GitHub',
};

export function eventSelection(catalog: unknown, draft: FormDraft) {
    const definitions = eventProviders(catalog) ?? [];
    const sources = selectableSources(definitions);
    const provider = typeof draft.appProvider === 'string' ? draft.appProvider : '';
    const event = typeof draft.appEventName === 'string' ? draft.appEventName : '';
    const current = definitions.find((p) => p.id === provider) ?? null;
    const events = sources.find((p) => p.id === provider)?.events ?? [];
    const selected = events.find((e) => e.id === event);
    const previous = current?.events.find((e) => e.id === event);
    return { provider, event, sources, current, events, selected, previous };
}

/** A provider with several usable events needs a second choice. */
export function pickProvider(defs: readonly EventProvider[], next: string): FormDraft {
    const source = defs.find((p) => p.id === next);
    if (!source) return {};
    return { appProvider: next, appEventName: source.events.length === 1 ? source.events[0]?.id : '', filter: {} };
}

export function pickEvent(next: string): FormDraft {
    return { appEventName: next, filter: {} };
}

/** What to call a provider: the catalog's name, a known legacy name, or its id. */
export function providerLabel(provider: string, def: EventProvider | null): string {
    return def?.label || LEGACY_PROVIDER_LABELS[provider] || provider;
}
