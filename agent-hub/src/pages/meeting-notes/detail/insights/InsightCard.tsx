import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type React from 'react';

interface InsightCardProps {
    title: string;
    /** The essentials: what the card says at a glance. Replaced by the details while they are open. */
    children: React.ReactNode;
    /** The full table the old sub-tab showed. No "Details" button without it. */
    details?: React.ReactNode;
    testId?: string;
}

/**
 * One card of the Insights grid: a title, the essentials, and a "Details" disclosure with everything the
 * sub-tab of the same name used to show (nothing is lost, it is one click further). While the details are
 * open they replace the essentials, which they contain, so the card never says the same thing twice.
 */
export default function InsightCard({ title, children, details, testId }: InsightCardProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const panelId = useId();
    return (
        <section
            aria-label={title}
            data-testid={testId}
            className="flex min-w-0 flex-col gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4"
        >
            <h3 className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</h3>
            <div id={panelId} className="flex flex-col gap-2">{open && details ? details : children}</div>
            {details ? (
                <button
                    type="button"
                    onClick={() => setOpen((v) => !v)}
                    aria-expanded={open}
                    aria-controls={panelId}
                    className={cx(
                        'inline-flex w-fit items-center gap-1 rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]',
                        FOCUS_RING, TEXT_SM,
                    )}
                >
                    {open ? t('meeting_notes.insights_hide', 'Hide details') : t('meeting_notes.insights_details', 'Details')}
                    <ChevronDown className={cx('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
                </button>
            ) : null}
        </section>
    );
}
