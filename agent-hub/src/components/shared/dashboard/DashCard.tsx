import { cx, TEXT_XS } from '@/ui/cx';

interface DashCardProps {
    title?: React.ReactNode;
    meta?: React.ReactNode;
    action?: React.ReactNode;
    children?: React.ReactNode;
    testId?: string;
    className?: string;
}

/**
 * The card a dashboard is made of: a titled section on the card surface, an
 * optional meta line beside the title and an optional action on the right.
 * Drawn in the kit's dialect: a 1 px border on the surface, no shadow, the
 * card radius; the title a 16 px semibold section heading, the meta 12 px.
 */
export default function DashCard({ title, meta = null, action = null, children, testId, className = '' }: DashCardProps) {
    return (
        <section
            className={cx('space-y-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4', className)}
            data-testid={testId}
            aria-label={typeof title === 'string' ? title : undefined}
        >
            {(title || action) && (
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                    <div className="min-w-[10rem] flex-1">
                        {title && <h3 className="truncate text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{title}</h3>}
                        {meta && <p className={cx(TEXT_XS, 'mt-0.5 text-[var(--ui-text-subtle)]')}>{meta}</p>}
                    </div>
                    {action && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{action}</div>}
                </div>
            )}
            {children}
        </section>
    );
}
