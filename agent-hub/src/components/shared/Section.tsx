import type React from 'react';
import { cx, TEXT_SM } from '@/ui/cx';

/**
 * Section — bordered panel container with an optional title bar.
 * Replaces the recurring inline pattern:
 *
 *   <div className="rounded border p-4 bg-white/5">
 *     <h3 className="text-sm font-semibold mb-2">Title</h3>
 *     <p className="text-xs mb-3">Description</p>
 *     {children}
 *   </div>
 *
 * Used to give settings panels and admin sections a consistent shell so
 * the spacing/border style only lives in one place. Drawn in the kit's
 * dialect: a card with a 1 px border and no shadow (radius 16), the title a
 * 16 px semibold section heading, the description a 13 px muted line.
 */

export interface SectionProps {
    title?: React.ReactNode;
    description?: React.ReactNode;
    /** Optional element rendered to the right of the title (links, badges). */
    actions?: React.ReactNode;
    children?: React.ReactNode;
    className?: string;
    /** When false, drops outer padding so the section can host its own grid. */
    padded?: boolean;
}

export default function Section({
    title,
    description,
    actions,
    children,
    className = '',
    padded = true,
}: SectionProps) {
    const hasHeader = title != null || description != null || actions != null;
    return (
        <section
            className={cx(
                'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]',
                padded && 'p-4',
                className,
            )}
        >
            {hasHeader && (
                <header className={cx('flex items-start justify-between gap-3', Boolean(children) && 'mb-4')}>
                    <div className="min-w-0">
                        {title != null && (
                            <h3 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{title}</h3>
                        )}
                        {description != null && (
                            <p className={cx(TEXT_SM, 'mt-1 text-[var(--ui-text-muted)]')}>{description}</p>
                        )}
                    </div>
                    {actions != null && <div className="shrink-0">{actions}</div>}
                </header>
            )}
            {children}
        </section>
    );
}
