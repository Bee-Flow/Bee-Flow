import { AlertCircle, CalendarCheck, Clock3 } from 'lucide-react';
import { useSchedulePreviewQuery, type SchedulePreview } from '@/api/queries/automation/settings';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { useTranslation } from '@/hooks/useTranslation';
import { describeCron } from './scheduleBuilderUtils';
import { actionButtonClass } from './settings/formStyles';

export interface ScheduleValue {
    cron: string;
    tz: string;
    skipHolidays: boolean;
}

/** Change keys immediately (cancelling obsolete requests), fetch only once typing settles. */
export function useSchedulePreview({ cron, tz, skipHolidays }: ScheduleValue, enabled = true) {
    const pattern = cron.trim();
    const settled = useDebouncedValue(pattern, 300) === pattern;
    const query = useSchedulePreviewQuery(pattern, tz, skipHolidays, { enabled: enabled && settled });
    const status = () => {
        if (!pattern) return 'empty';
        if (!settled || query.isPending) return 'loading';
        if (query.isError) return 'error';
        if (!query.data.valid) return query.data.timezoneError ? 'timezone' : 'invalid';
        return query.data.next.length ? 'ready' : 'never';
    };
    return { status: status(), data: query.data, retry: query.refetch };
}

export type Preview = ReturnType<typeof useSchedulePreview>;

/** Keep the calendar date in the schedule's zone, including across midnight and DST. */
function formatDates(dates: string[], tz: string, locale: string) {
    try {
        const withYear = new Set(dates.map((iso) => iso.slice(0, 4))).size > 1;
        const formatter = new Intl.DateTimeFormat(locale, {
            timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
            hourCycle: 'h23', year: withYear ? 'numeric' : undefined,
        });
        return dates.map((iso) => {
            const parts = formatter.formatToParts(new Date(iso));
            const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
            const day = [get('weekday'), get('day'), get('month'), get('year')].filter(Boolean).join(' ');
            return `${day} ${get('hour')}:${get('minute')}`;
        }).join(' · ');
    } catch {
        return dates.join(' · ');
    }
}

function Forecast({ preview, tz }: { preview: Preview; tz: string }) {
    const { t, locale } = useTranslation();
    switch (preview.status) {
        case 'loading': return <>{t('automations.schedule_builder.computing', 'Computing…')}</>;
        case 'error': return (
            <div className="flex items-center flex-wrap gap-2">
                {t('automations.schedule.unavailable', 'Could not load the next runs.')}
                <button type="button" className={actionButtonClass()} onClick={() => void preview.retry()}>
                    {t('automations.schedule.retry', 'Try again')}
                </button>
            </div>
        );
        case 'timezone': return <>{t('automations.schedule.unknown_zone', 'Choose a valid time zone.')}</>;
        case 'invalid': return <>{t('automations.schedule.invalid_pattern', 'Check the five fields and their ranges.')}</>;
        case 'never': return <>{t('automations.schedule_builder.no_upcoming_runs_in_the_next', 'No upcoming runs in the next year.')}</>;
        case 'ready': return <>{t('automations.settings.next_runs', 'Next runs: {list}', {
            list: formatDates(preview.data?.next ?? [], tz, !locale || locale === 'en' ? 'en-GB' : locale),
        })}</>;
        default: return null;
    }
}

function Skipped({ data }: { data?: SchedulePreview }) {
    const { t } = useTranslation();
    if (!data?.skipped.length) return null;
    return <div>{t('automations.schedule.skipped', 'Skipped holidays: {dates}', { dates: data.skipped.join(' · ') })}</div>;
}

export default function ScheduleSummary({ value, preview }: { value: ScheduleValue; preview: Preview }) {
    const { t } = useTranslation();
    if (preview.status === 'empty') return null;
    const ready = preview.status === 'ready';
    const pending = preview.status === 'loading';
    const Icon = ready ? CalendarCheck : pending ? Clock3 : AlertCircle;
    return (
        <div role="status" aria-busy={pending} className="flex items-start gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-secondary)] px-3 py-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            <Icon size={15} className="mt-0.5 shrink-0 text-[var(--text-primary)]" aria-hidden />
            <div className="min-w-0 space-y-0.5 wrap-anywhere">
                {ready && <div className="font-medium text-[var(--text-primary)]">{describeCron(value.cron, { t, tz: value.tz })}</div>}
                <div className="tabular-nums"><Forecast preview={preview} tz={value.tz} /></div>
                {(ready || preview.status === 'never') && <Skipped data={preview.data} />}
            </div>
        </div>
    );
}
