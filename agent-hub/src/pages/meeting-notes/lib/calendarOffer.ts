import type { CalendarConnectInfo } from '@/api/queries/meetingNotesConnections';
import type { AvailableProvidersState } from '@/hooks/useAvailableProviders';

type Suite = 'microsoft' | 'google';
const OTHER: Record<Suite, Suite> = { microsoft: 'google', google: 'microsoft' };

/**
 * Which calendar the Upcoming tab offers to connect. The installation says what it can connect; the organisation
 * may have switched a suite off; and someone who already works in one suite (signed in, or connected) is not
 * shown the other one, so a one-suite organisation never reads the name of another.
 */
export function calendarsToOffer(
    info: CalendarConnectInfo | null,
    providers: Pick<AvailableProvidersState, 'uses' | 'offers'>,
): CalendarConnectInfo | null {
    if (!info) return info;
    const keep = (suite: Suite) => info[suite] && providers.offers(suite)
        && !(providers.uses(OTHER[suite]) && !providers.uses(suite));
    return { ...info, microsoft: keep('microsoft'), google: keep('google') };
}
