import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { calendarWeeks, dayLabel, monthOf, monthTitle, shiftMonth, weekdayNames } from './dateCalendar';
import { todayKey } from './taskText';

/**
 * A date as the interface language writes it ("5 dec", "Dec 5"), with a
 * calendar of its own behind it: the month and the weekdays in the interface
 * language, the week from Monday, and Today and Clear in words the rest of the
 * screen uses. The browser's own date picker speaks the browser's language and
 * starts the week where the browser does, whatever language Bee Flow is in.
 */
export default function TaskDateField({ id, label, value, onChange, disabled, danger = false, min, max, emptyText }: {
    id: string; label: string; value: string; onChange: (value: string) => void; disabled: boolean; danger?: boolean; min?: string; max?: string; emptyText: string;
}) {
    const { t, locale } = useTranslation();
    const anchor = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const shown = useMemo(() => {
        if (!value) return '';
        const date = new Date(`${value}T00:00:00`);
        return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
    }, [value, locale]);
    const choose = (next: string) => { setOpen(false); anchor.current?.focus(); if (next !== value) onChange(next); };
    return (
        <span className="relative inline-flex min-w-0 items-center" data-testid={`${id}-field`}>
            <button ref={anchor} id={id} type="button" onClick={() => setOpen(was => !was)} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${shown || emptyText}`}
                className={cx('inline-flex h-8 min-w-0 items-center gap-1 rounded-[var(--ui-radius-md)] px-2 hover:bg-[var(--ui-bg-subtle)] disabled:hover:bg-transparent', TEXT_SM, FOCUS_RING,
                    danger ? 'font-medium text-[var(--ui-danger)]' : value ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]')}>
                <span className="truncate">{shown ? t('project_work.tasks.date_value', '{label} {date}', { label, date: shown }) : emptyText}</span>
                {!disabled && <ChevronDown className="size-3.5 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />}
            </button>
            {value && !disabled && (
                <button type="button" onClick={() => onChange('')} aria-label={t('project_work.tasks.date_clear', 'Clear: {label}', { label })} title={t('project_work.tasks.date_clear', 'Clear: {label}', { label })}
                    className={cx('grid size-6 shrink-0 place-items-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-subtle)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING)}>
                    <X className="size-3.5" aria-hidden="true" />
                </button>
            )}
            <AnchoredMenu open={open} onClose={() => setOpen(false)} anchorRef={anchor} align="left" width={264} role="dialog" aria-label={label}
                className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 shadow-[var(--ui-shadow-float)]">
                <Calendar value={value} min={min} max={max} locale={locale} onPick={choose} />
            </AnchoredMenu>
        </span>
    );
}

const NAV = cx('grid size-7 place-items-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING);
const FOOT = cx('rounded-[var(--ui-radius-sm)] px-2 py-1 font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]', TEXT_SM, FOCUS_RING);

function Calendar({ value, min, max, locale, onPick }: { value: string; min?: string; max?: string; locale: string; onPick: (key: string) => void }) {
    const { t } = useTranslation();
    const today = todayKey();
    const [at, setAt] = useState(() => monthOf(value || today));
    const weeks = useMemo(() => calendarWeeks(at.year, at.month), [at]);
    const days = useMemo(() => weekdayNames(locale), [locale]);
    const grid = useRef<HTMLTableElement>(null);
    const outOfRange = (key: string) => (!!min && key < min) || (!!max && key > max);
    // Open on the chosen day, else today, so the keyboard starts where the reader looks.
    const [first] = useState(value || today);
    useEffect(() => {
        const start = grid.current?.querySelector<HTMLButtonElement>(`[data-day="${first}"]`) || grid.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
        start?.focus();
    }, [first]);
    return (
        <div data-testid="task-date-calendar">
            <div className="mb-2 flex items-center justify-between gap-2">
                <button type="button" className={NAV} onClick={() => setAt(shiftMonth(at, -1))} aria-label={t('project_work.tasks.calendar_previous', 'Previous month')}>
                    <ChevronLeft className="size-4" aria-hidden="true" />
                </button>
                <span className={cx('font-semibold text-[var(--ui-text)]', TEXT_SM)} aria-live="polite">{monthTitle(at.year, at.month, locale)}</span>
                <button type="button" className={NAV} onClick={() => setAt(shiftMonth(at, 1))} aria-label={t('project_work.tasks.calendar_next', 'Next month')}>
                    <ChevronRight className="size-4" aria-hidden="true" />
                </button>
            </div>
            <table ref={grid} className="w-full border-collapse">
                <thead>
                    <tr>{days.map(d => <th key={d.long} scope="col" abbr={d.long} className={cx('pb-1 text-center font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{d.short}</th>)}</tr>
                </thead>
                <tbody>
                    {weeks.map(week => (
                        <tr key={week[0].key}>
                            {week.map(day => (
                                <td key={day.key} className="p-0 text-center">
                                    <button type="button" data-day={day.key} disabled={outOfRange(day.key)} onClick={() => onPick(day.key)}
                                        aria-label={dayLabel(day.key, locale)} aria-pressed={day.key === value}
                                        className={cx('mx-auto grid size-8 place-items-center rounded-[var(--ui-radius-sm)] tabular-nums disabled:cursor-default disabled:opacity-40', TEXT_SM, FOCUS_RING,
                                            day.key === value ? 'bg-[var(--ui-primary)] font-semibold text-[var(--ui-on-primary)]'
                                                : cx('enabled:hover:bg-[var(--ui-bg-subtle)]', day.inMonth ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-subtle)]', day.key === today && 'font-semibold underline underline-offset-4'))}>
                                        {day.day}
                                    </button>
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
            <div className="mt-2 flex items-center justify-between border-t border-[var(--ui-border)] pt-2">
                <button type="button" className={FOOT} onClick={() => onPick('')} disabled={!value}>{t('project_work.tasks.calendar_clear', 'Clear')}</button>
                <button type="button" className={FOOT} onClick={() => onPick(today)} disabled={outOfRange(today)}>{t('project_work.tasks.calendar_today', 'Today')}</button>
            </div>
        </div>
    );
}
