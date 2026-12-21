import { eventProviders } from '@/api/queries/automation/triggerCatalog';
import { humanizeFieldKey } from '../mapping/core';
import { APP_EVENT_TYPE_LABEL, isGeneratedTriggerLabel, type TriggerLike } from './triggerLabels';
import type { TranslateFn } from '@/hooks/useTranslation';

/** Render the built-ins in the viewer's language and keep custom source labels. */
export function localizedSources(catalog: unknown, t: TranslateFn) {
    return (eventProviders(catalog) ?? []).map(source => ({
        ...source,
        label: t(`automations.source_app.${source.id}`, source.label),
        events: source.events.map(event => ({
            ...event, label: t(`automations.source_event.${event.id}`, event.label),
        })),
    }));
}

const names: Record<string, string> = {
    'google-drive': 'Google Drive', 'google-calendar': 'Google Calendar', 'google-sheets': 'Google Sheets',
    'google-slides': 'Google Slides', 'google-keep': 'Google Keep', 'google-contacts': 'Google Contacts',
    nextcloud: 'Nextcloud', gmail: 'Gmail', msgraph: 'Microsoft 365', sharepoint: 'SharePoint',
};

export function sourceIntegration(provider: string, event?: string) {
    if (provider === 'msgraph') {
        if (event?.startsWith('file.')) return 'onedrive';
        if (event?.startsWith('event.')) return 'ms-calendar';
        return 'outlook';
    }
    if (provider === 'nextcloud' && event) {
        const family = event.split('.')[0];
        if (['calendar', 'mail', 'deck', 'talk', 'forms', 'tables'].includes(family)) return `nextcloud-${family}`;
    }
    return names[provider] || provider === 'github' ? provider : null;
}

/** A named step keeps its full caption, whereas an automatic one has two separate lines. */
export function eventCaption(step: TriggerLike & { label?: string }, t: TranslateFn) {
    const { provider, event } = step.appEvent || {};
    if (step.kind !== 'app_event' || !provider || !event) return null;
    const key = `${provider}.${event}`;
    const name = t(`automations.source_event.${event}`, humanizeFieldKey(event));
    const source = t(`automations.source_app.${provider}`, names[provider] || humanizeFieldKey(provider));
    const curated = APP_EVENT_TYPE_LABEL[key];
    const full = curated ? t(`automations.trigger_event.${key}`, curated) : `${name} (${source})`;
    return { key, name, source, full, automatic: isGeneratedTriggerLabel(step.label) };
}
