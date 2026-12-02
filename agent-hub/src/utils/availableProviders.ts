// Which outside providers a member may see named in the interface.
//
// A sentence that names a provider the person cannot use reads as a promise
// the product does not keep, and in an organisation that works with one suite
// it reads as the wrong product. So the member interface names a provider
// only when this person USES it, and otherwise says something neutral
// ("your mail", "your meeting app").
//
// Two answers, because two kinds of text need them:
//
//   inUse    the person works with it now: signed in with it, connected it,
//            or their organisation is bound to it. Generic sentences and
//            examples name only these.
//   offered  the organisation lets its members connect it (its allow-list
//            names one of the provider's apps, or it has no list). Connect
//            buttons and connect hints may name these.
//
// The organisation allow-list is an upper bound on both: a provider the
// organisation switched off is neither in use nor offered, whatever the
// person's sign-in says.
//
// Unknown narrows the first answer and not the second: before the settings
// read answers, nothing is "in use" (neutral text is always true), while an
// offer stays as the screen had it (hiding a connect button on a blip would
// strand the person).

/** The providers the member interface names. */
export type ProviderId = 'google' | 'microsoft' | 'nextcloud' | 'fireflies';

export const PROVIDER_IDS: readonly ProviderId[] = Object.freeze(['microsoft', 'google', 'nextcloud', 'fireflies']);

/** The catalogue apps of each provider, as the organisation allow-list names them. */
export const PROVIDER_APP_IDS: Readonly<Record<ProviderId, readonly string[]>> = Object.freeze({
    google: Object.freeze([
        'gmail', 'google-calendar', 'google-drive', 'google-docs', 'google-sheets', 'google-slides',
        'google-contacts', 'google-keep', 'google-groups',
    ]),
    microsoft: Object.freeze(['outlook', 'outlook-readonly', 'ms-calendar', 'onedrive', 'ms-contacts']),
    nextcloud: Object.freeze([
        'nextcloud', 'nextcloud-mail', 'nextcloud-calendar', 'nextcloud-contacts', 'nextcloud-deck',
        'nextcloud-notifications', 'nextcloud-talk', 'nextcloud-tasks', 'nextcloud-notes', 'nextcloud-activity',
        'nextcloud-tables', 'nextcloud-forms', 'nextcloud-teams', 'nextcloud-status',
    ]),
    fireflies: Object.freeze(['fireflies']),
});

/** The fields of `GET /ai/user-settings` read here; every one may be absent. */
export interface ProviderStatus {
    orgEnabledIntegrations?: unknown;
    isGoogleUser?: unknown;
    isMicrosoftUser?: unknown;
    hasMicrosoftConnection?: unknown;
    hasFirefliesKey?: unknown;
    [key: string]: unknown;
}

/** The fields of the signed-in user read here (the login payload). */
export interface ProviderUser {
    provider?: unknown;
    ncOrg?: unknown;
    [key: string]: unknown;
}

export interface AvailableProviders {
    /** The settings read has answered. */
    known: boolean;
    /** In use, in the fixed order of PROVIDER_IDS. */
    inUse: ProviderId[];
    /** Offered, in the fixed order of PROVIDER_IDS. */
    offered: ProviderId[];
}

function orgListOf(status: ProviderStatus | null | undefined): string[] | null {
    const list = status?.orgEnabledIntegrations;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : null;
}

/** The organisation does not exclude this provider: no list, or a list naming one of its apps. */
function orgAllows(list: string[] | null, provider: ProviderId): boolean {
    return list === null || PROVIDER_APP_IDS[provider].some(id => list.includes(id));
}

/** The person signed in through Nextcloud, or their organisation is bound to one. */
function usesNextcloud(user: ProviderUser | null | undefined): boolean {
    const provider = user?.provider;
    if (provider === 'nextcloud' || provider === 'nextcloud_connector') return true;
    const ncOrg = user?.ncOrg;
    return !!ncOrg && typeof ncOrg === 'object' && !!(ncOrg as { instanceId?: unknown }).instanceId;
}

function personHas(provider: ProviderId, status: ProviderStatus, user: ProviderUser | null | undefined): boolean {
    switch (provider) {
        case 'google': return status.isGoogleUser === true;
        case 'microsoft': return status.isMicrosoftUser === true || status.hasMicrosoftConnection === true;
        case 'nextcloud': return usesNextcloud(user);
        case 'fireflies': return status.hasFirefliesKey === true;
    }
}

/**
 * The providers this person uses and may connect. `status` is the settings
 * payload (null while it has not answered, or when the read failed).
 */
export function availableProvidersFrom(
    status: ProviderStatus | null | undefined,
    user?: ProviderUser | null,
): AvailableProviders {
    if (!status) {
        // Unknown: name nothing, keep every offer.
        return { known: false, inUse: [], offered: [...PROVIDER_IDS] };
    }
    const list = orgListOf(status);
    // Nextcloud is granted to the members of a bound organisation whatever the
    // list says, so a bound person keeps it.
    const allowed = (p: ProviderId) => orgAllows(list, p) || (p === 'nextcloud' && usesNextcloud(user));
    return {
        known: true,
        inUse: PROVIDER_IDS.filter(p => allowed(p) && personHas(p, status, user)),
        offered: PROVIDER_IDS.filter(allowed),
    };
}
