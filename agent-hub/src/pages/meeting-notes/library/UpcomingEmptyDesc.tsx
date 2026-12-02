import useTranslation from '@/hooks/useTranslation';
import useMeetingAppNames from '../hooks/useMeetingAppNames';

/** The line under "No upcoming meetings": it names only the meeting apps this person has, or none. */
export default function UpcomingEmptyDesc() {
    const { t } = useTranslation();
    const apps = useMeetingAppNames();
    return apps
        ? <>{t('meetings.upcoming_empty_desc_apps', 'Meetings in your calendar with a {apps} link show up here.', { apps })}</>
        : <>{t('meetings.upcoming_empty_desc_any', 'Meetings in your calendar with an online meeting link show up here.')}</>;
}
