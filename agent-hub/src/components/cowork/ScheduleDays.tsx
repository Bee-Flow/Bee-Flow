import { useId } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { WEEK_DAYS } from './coworkSchedule';

interface Props {
    days: string[];
    onChange: (days: string[]) => void;
}

/** One picker for the initial review and for edits. Store days in calendar order, independent of click order. */
export default function ScheduleDays({ days, onChange }: Props) {
    const id = useId();
    const { t, locale } = useTranslation();
    const toggle = (day: string) => onChange(WEEK_DAYS.filter(d => d === day ? !days.includes(d) : days.includes(d)));
    const full = new Intl.DateTimeFormat(locale || 'en', { weekday: 'long' });
    const short = new Intl.DateTimeFormat(locale || 'en', { weekday: 'short' });
    return <div className="cowork-schedule-days" role="group" aria-labelledby={id}>
        <span id={id}>{t('cowork_task.when.days', 'On these days')}</span>
        {WEEK_DAYS.map((day, i) => {
            const date = new Date(2024, 0, 8 + i, 12);
            const name = full.format(date);
            const label = short.format(date);
            return <button key={day} type="button" aria-label={label === name ? name : `${label} (${name})`} title={name} aria-pressed={days.includes(day)}
                onClick={() => toggle(day)}>{label}</button>;
        })}
    </div>;
}
