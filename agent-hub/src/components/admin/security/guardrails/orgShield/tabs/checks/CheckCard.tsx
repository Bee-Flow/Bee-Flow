import React, { useId } from 'react';

import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/**
 * A numbered check: the dark number, a title with a one-line subtitle, and
 * the check's settings as flush rows beneath a hairline.
 *
 * The number is the step's number on the path strip (3 or 4), so an admin can
 * match the step they clicked to the card that configures it.
 */
export function CheckCard({
    n, title, subtitle, footer, children,
}: {
    n: number;
    title: string;
    subtitle?: string;
    footer?: React.ReactNode;
    children: React.ReactNode;
}) {
    const headingId = useId();
    return (
        <section
            aria-labelledby={headingId}
            className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] overflow-hidden"
        >
            <header className="flex items-center gap-3 px-4 py-3 border-b border-[var(--ui-border)]">
                <span
                    aria-hidden="true"
                    className={cx('size-6 rounded-full grid place-items-center shrink-0 font-semibold tabular-nums border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]', TEXT_XS)}
                >
                    {n}
                </span>
                <div className="min-w-0">
                    <h3 id={headingId} className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</h3>
                    {subtitle && <p className={cx('m-0 text-[var(--ui-text-subtle)]', TEXT_SM)}>{subtitle}</p>}
                </div>
            </header>
            <div>{children}</div>
            {footer}
        </section>
    );
}

