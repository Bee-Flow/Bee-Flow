import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { adjacentPeriod, calendarDays, periodSize, type PeriodSize, type ResourcePlannerProps } from './plannerModel';
import { dateLabel, dayInZone, dayNumber, type Text } from './shared';

interface Period {
    count: PeriodSize;
    anchor: string;
}

export function usePeriod(props: ResourcePlannerProps) {
    const today = dayInZone(new Date(), props.timeZone);
    const start = props.startDate && dayNumber(props.startDate) !== null ? props.startDate : today;
    const [range, setRange] = useState<Period | null>(null);
    const { anchor, count } = range || { anchor: start, count: props.days || 5 };
    const days = useMemo(() => calendarDays(anchor, count), [anchor, count]);
    const change = (next: Period) => {
        if (dayNumber(next.anchor) === null) return;
        setRange(next);
        const dates = calendarDays(next.anchor, next.count);
        props.onRangeChange?.(dates[0], dates[dates.length - 1]);
    };
    return { today, days, change, count };
}

function periodLabel(days: string[], locale: string, count: PeriodSize) {
    if (count === 'month') return dateLabel(days[0], locale, { month: 'long', year: 'numeric' });
    const first = dateLabel(days[0], locale, { day: 'numeric', month: 'short', ...(count === 1 ? { year: 'numeric' } : {}) });
    const last = dateLabel(days[days.length - 1], locale, { day: 'numeric', month: 'short', year: 'numeric' });
    return count > 1 ? first + ' – ' + last : first;
}

export function PeriodChooser({ days, locale, today, t, change }: {
    days: string[]; locale: string; today: string; t: Text; change: (range: Period) => void;
}) {
    const count = periodSize(days.length);
    const jump = (direction: number) => change({ count, anchor: adjacentPeriod(days[0], count, direction) });
    const date = useRef<HTMLInputElement>(null);
    const [pick, setPick] = useState(false);
    const toggleDate = () => setPick(value => !value);
    const setDate = (anchor: string) => {
        if (dayNumber(anchor) === null) return;
        change({ anchor, count: count === 5 && new Date(anchor).getUTCDay() % 6 === 0 ? 7 : count });
        setPick(false);
    };
    return (
        <div className="bfo-period">
            <button type="button" aria-label={t('studio_operations.previous', 'Previous period')} onClick={() => jump(-1)}><ChevronLeft size={17} aria-hidden /></button>
            <strong aria-live="polite">{periodLabel(days, locale, count)}</strong>
            <button type="button" aria-label={t('studio_operations.next', 'Next period')} onClick={() => jump(1)}><ChevronRight size={17} aria-hidden /></button>
            <button type="button" className="bfo-btn" onClick={() => setDate(today)}>{t('studio_operations.today', 'Today')}</button>
            <select aria-label={t('studio_operations.period', 'Period')} value={count} onChange={e =>
                change({ anchor: days.includes(today) ? today : days[0], count: periodSize(e.target.value) })}>
                <option value="1">{t('studio_operations.day', 'Day')}</option>
                <option value="5">{t('studio_operations.workweek', 'Work week')}</option>
                <option value="7">{t('studio_operations.week', 'Full week')}</option>
                <option value="month">{t('studio_operations.month', 'Month')}</option>
            </select>
            <button type="button" aria-expanded={pick} aria-label={t('studio_operations.jump', 'Go to date')} onClick={toggleDate}>
                <CalendarDays size={16} aria-hidden />
            </button>
            {pick && <div className="bfo-date">
                <input ref={date} type="date" defaultValue={days[0]} aria-label={t('studio_operations.jump', 'Go to date')}
                    onKeyDown={e => {
                        if (e.key === 'Escape') setPick(false);
                        if (e.key === 'Enter') { e.preventDefault(); setDate(e.currentTarget.value); }
                    }} />
                <button type="button" className="bfo-btn" onClick={() => setDate(date.current?.value || '')}>{t('studio_operations.show', 'Show')}</button>
            </div>}
        </div>
    );
}
