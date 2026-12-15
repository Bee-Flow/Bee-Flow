/**
 * Nextcloud and Microsoft Graph each group several separately switchable
 * apps under one provider. Authorise the event, not a sibling app's tools.
 * A new event family on either provider needs an explicit grant.
 */
const appFamilies = new Map<string, ReadonlyMap<string, readonly string[]>>([
    ['nextcloud', new Map([
        ['file', ['nextcloud']],
        ['share', ['nextcloud']],
        ['activity', ['nextcloud-activity']],
        ['notification', ['nextcloud-notifications']],
        ['calendar', ['nextcloud-calendar']],
        ['deck', ['nextcloud-deck']],
        ['forms', ['nextcloud-forms']],
        ['tables', ['nextcloud-tables']],
        ['talk', ['nextcloud-talk']],
        ['mail', ['nextcloud-mail']],
    ])],
    ['msgraph', new Map([
        ['mail', ['outlook', 'outlook-readonly']],
        ['event', ['ms-calendar']],
        ['file', ['onedrive']],
    ])],
]);

/** null means the provider's own grant already covers all its events. */
export function appsForEvent(provider: string, event: string): readonly string[] | null {
    const families = appFamilies.get(provider);
    if (!families) return null;
    return families.get(event.split('.', 1)[0] ?? '') ?? [];
}

export function eventGranted(provider: string, event: string, available: ReadonlySet<string>): boolean {
    const required = appsForEvent(provider, event);
    return required === null || required.some(id => available.has(id));
}
