import { useMemo } from 'react';
import { useIntegrationStatusQuery } from '../api/queries/integrationStatus';
import { useOptionalSession } from '../authedApp/SessionContext';
import { availableProvidersFrom, type AvailableProviders, type ProviderId } from '../utils/availableProviders';

export type { ProviderId } from '../utils/availableProviders';

export interface AvailableProvidersState extends AvailableProviders {
    /** This person works with the provider now; text may name it. */
    uses: (provider: ProviderId) => boolean;
    /** The organisation lets its members connect the provider; a connect button may name it. */
    offers: (provider: ProviderId) => boolean;
}

/**
 * Which providers the member interface may name for this person
 * (utils/availableProviders explains the two answers). It reads the settings
 * payload every app picker already loads and the signed-in user, so it adds
 * no request. A failed read counts as unknown: nothing is named.
 */
export function useAvailableProviders(): AvailableProvidersState {
    const query = useIntegrationStatusQuery();
    const user = useOptionalSession()?.user ?? null;
    const status = query.error ? null : (query.data ?? null);
    return useMemo(() => {
        const answer = availableProvidersFrom(status, user);
        return {
            ...answer,
            uses: (provider: ProviderId) => answer.inUse.includes(provider),
            offers: (provider: ProviderId) => answer.offered.includes(provider),
        };
    }, [status, user]);
}
