import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkPayload } from '@/api/cowork.types';
import { META } from './coworkUi';

/** A concrete date helps spot a wrong weekday or month before approving a recurring assignment. */
type Start = Pick<CoworkPayload, 'nextRunAt' | 'repeatInterval' | 'daysOfWeek' | 'startNow'> & { timezone?: string };

export default function FirstRun({ schedule, includeOnce }: { schedule: Start | null; includeOnce?: boolean }) {
    const { t, locale } = useTranslation();
    if (!schedule || schedule.startNow || (!includeOnce && !schedule.repeatInterval && !schedule.daysOfWeek?.length)) return null;
    const at = new Date(schedule.nextRunAt);
    if (!Number.isFinite(at.getTime())) return null;
    const options: Intl.DateTimeFormatOptions = {
        weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
    };
    let moment;
    try { moment = at.toLocaleString(locale || 'en', { ...options, timeZone: schedule.timezone }); }
    catch { moment = at.toLocaleString(locale || 'en', options); }
    return <span className={`block text-pretty ${META}`} data-testid="cowork-first-run">{t('cowork_guide.first', 'First run on {moment}', { moment })}</span>;
}
