import { useAvailableProviders, type ProviderId } from '@/hooks/useAvailableProviders';
import useTranslation from '@/hooks/useTranslation';

/** The meeting app of each provider, in the order the sentences name them. */
const MEETING_APPS: ReadonlyArray<[ProviderId, string, string]> = [
    ['microsoft', 'meetings.capture_tile_teams_title', 'Microsoft Teams'],
    ['google', 'meetings.capture_tile_gmeet_title', 'Google Meet'],
    ['nextcloud', 'meetings.capture_tile_talk_title', 'Nextcloud Talk'],
];

/**
 * The meeting apps of the providers this person uses, as one "A, B or C" phrase in the interface language; null
 * when there is none to name, so the sentence can say it without naming an app the person does not have.
 */
export default function useMeetingAppNames(): string | null {
    const { t, locale } = useTranslation();
    const { inUse } = useAvailableProviders();
    const names = MEETING_APPS.filter(([provider]) => inUse.includes(provider)).map(([, key, en]) => t(key, en));
    if (names.length === 0) return null;
    return new Intl.ListFormat(locale || 'en', { style: 'long', type: 'disjunction' }).format(names);
}
