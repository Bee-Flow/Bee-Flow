import React from 'react';
import { CalendarDays, ChevronRight } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import RegulatoryCalendar, { type CalendarItem } from '../../shared/RegulatoryCalendar';
import { formatCalDate } from '../../shared/calendarMath';

/**
 * UpcomingDatesCard — the Overview's "Upcoming dates" card (artboard 1a, C6).
 * A thin frame around `RegulatoryCalendar variant="compact"`: the calendar
 * atom owns the rows, the countdown and the "{n} more dates ↗" button; this
 * card owns the head, the today stamp and the loading/failed states (rule 6 —
 * the atom renders nothing for `milestones == null`, the page says why).
 *
 *   milestones       GET /calendar rows | null (null = not loaded / failed)
 *   failed           the read failed → its own line, never an empty list
 *   limitUpcoming    rows shown (default 3)
 *   onOpenCalendar() "Calendar ›" and "{n} more dates ›" — the Overview switches to
 *                    its own Calendar tab; neither link leaves the page
 */
interface UpcomingDatesCardProps {
    milestones?: CalendarItem[] | null;
    now?: number | null;
    failed?: boolean;
    limitUpcoming?: number;
    onOpenCalendar?: React.MouseEventHandler<HTMLButtonElement>;
    className?: string;
    testId?: string;
}

export default function UpcomingDatesCard({
    milestones = null, failed = false, limitUpcoming = 3, onOpenCalendar,
    now = null, className = '', testId = 'upcoming-dates',
}: UpcomingDatesCardProps) {
    const { t, resolvedLocale, locale } = useTranslation();
    const lang = resolvedLocale || locale || 'en';
    const today = formatCalDate(now ? new Date(now) : new Date(), { locale: lang, year: 'always' });

    return (
        <section
            className={cx('flex flex-col rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4', className)}
            data-testid={testId}
            aria-label={t('compliance.ovw_upcoming_title', 'Upcoming dates')}
        >
            <header className="flex flex-wrap items-center gap-2">
                <CalendarDays className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden />
                <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                    {t('compliance.ovw_upcoming_title', 'Upcoming dates')}
                </h3>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-today`}>
                    {t('compliance.cal_today_short', 'today {date}', { date: today })}
                </span>
                {onOpenCalendar ? (
                    <Button variant="ghost" size="sm" onClick={onOpenCalendar} className="-mr-3 ml-auto" data-testid={`${testId}-open`}>
                        {t('compliance.ovw_open_calendar', 'Calendar')} <ChevronRight className="size-4" aria-hidden />
                    </Button>
                ) : null}
            </header>

            {milestones === null ? (
                <p className={cx('m-0 mt-3 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-unavailable`}>
                    {failed
                        ? t('compliance.ovw_calendar_unavailable', 'Could not read the regulatory calendar right now.')
                        : t('compliance.ovw_calendar_loading', 'Reading the calendar…')}
                </p>
            ) : (
                <div className="mt-2">
                    <RegulatoryCalendar
                        variant="compact"
                        milestones={milestones}
                        limitUpcoming={limitUpcoming}
                        onOpenCalendar={onOpenCalendar}
                        now={now || undefined}
                        testId={`${testId}-calendar`}
                    />
                </div>
            )}
        </section>
    );
}
