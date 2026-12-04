import { useEffect, useState } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { CHIP, CHIP_ERROR, CHIP_SUCCESS, CHIP_WARNING } from '../mcpLibrary/ui';
import { FOCUS_RING, TEXT_XS, cx } from '@/ui/cx';
import type { CsatStarsProps, SlaBadgeProps, TagChipsProps } from './SupportInboxPanel.types';
import { STATUS_DOT, statusLabels } from './supportInboxLabels';

/**
 * A ticket's status in the StatusPill shape (a dot plus the word, 12 px on the
 * subtle fill): the inbox's own words, the kit's tones.
 */
export function TicketStatusPill({ status }: { status: string }) {
    const { t } = useTranslation();
    return (
        <span className={cx('inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full bg-[var(--ui-bg-subtle)] px-2 py-0.5 font-medium text-[var(--ui-text)]', TEXT_XS)}>
            <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', STATUS_DOT[status] || 'bg-[var(--ui-text-subtle)]')} />
            <span className="truncate">{statusLabels(t)[status] || status}</span>
        </span>
    );
}

// Live-counting SLA badge. Green when comfortably ahead, amber within 30min of
// the due time, red once breached. Pauses (grey) when the thread waits on the
// customer or is already resolved/closed.
export function SlaBadge({ thread }: SlaBadgeProps) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(t);
    }, []);
    const dueAt = thread.sla_first_response_due_at && !thread.first_response_at
        ? thread.sla_first_response_due_at
        : thread.sla_resolution_due_at;
    const breached = thread.sla_first_response_breached_at || thread.sla_resolution_breached_at;
    if (!dueAt && !breached) return null;
    if (['resolved', 'closed'].includes(thread.status)) return null;

    let cls = CHIP_SUCCESS, label: string;
    if (breached) {
        cls = CHIP_ERROR; label = 'SLA breached';
    } else if (thread.sla_paused) {
        cls = CHIP; label = 'SLA paused';
    } else {
        const ms = new Date(dueAt as string).getTime() - now;
        const mins = Math.round(ms / 60000);
        if (mins <= 30) cls = CHIP_WARNING;
        if (mins < 0) { label = 'SLA breached'; cls = CHIP_ERROR; }
        else if (mins < 60) label = `SLA ${mins}m`;
        else if (mins < 1440) label = `SLA ${Math.round(mins / 60)}h`;
        else label = `SLA ${Math.round(mins / 1440)}d`;
    }
    return <span className={cls}>{label}</span>;
}

export function TagChips({ tags, onRemove }: TagChipsProps) {
    if (!Array.isArray(tags) || !tags.length) return null;
    return (
        <div className="flex items-center gap-1 flex-wrap">
            {tags.map(t => (
                <span key={t} className={CHIP}>
                    #{t}
                    {onRemove && (
                        <button
                            type="button"
                            onClick={() => onRemove(t)}
                            className={cx('-mr-1 grid size-4 place-items-center rounded-full leading-none text-[var(--ui-text-subtle)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]', FOCUS_RING)}
                        >
                            ×
                        </button>
                    )}
                </span>
            ))}
        </div>
    );
}

export function CsatStars({ score }: CsatStarsProps) {
    const { t } = useTranslation();
    if (!score) return null;
    return (
        <span className={cx('inline-flex items-center text-[var(--ui-warning)]', TEXT_XS)} title={t('support.inbox_csat_rated', 'Customer rated {score}/5', { score })}>
            {'★'.repeat(score)}<span className="text-[var(--ui-text-subtle)]">{'★'.repeat(5 - score)}</span>
        </span>
    );
}
