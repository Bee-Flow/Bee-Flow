import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkPayload } from '@/api/cowork.types';
import { META } from './coworkUi';

/** A concrete date helps spot a wrong weekday or month before approving a recurring assignment. */
export default function FirstRun({ schedule }: { schedule: Pick<CoworkPayload, 'nextRunAt' | 'repeatInterval' | 'daysOfWeek' | 'startNow'> | null }) {
    const { t, locale } = useTranslation();
    if (!schedule || schedule.startNow || (!schedule.repeatInterval && !schedule.daysOfWeek?.length)) return null;
    const at = new Date(schedule.nextRunAt);
    if (!Number.isFinite(at.getTime())) return null;
    const moment = at.toLocaleString(locale || 'en', {
        weekday: 'short', day: 'numeric', month: 'short', year: at.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
    });
    return <span className={`block text-pretty ${META}`} data-testid="cowork-first-run">{t('cowork_guide.first', 'First run on {moment}', { moment })}</span>;
}
