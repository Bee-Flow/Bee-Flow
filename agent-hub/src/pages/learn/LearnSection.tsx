import type { ReactNode } from 'react';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

/** One part of the Learning Center's home: a heading, an optional line under it, something at its end, the content. */
export function LearnSection({ id, title, description, aside, children }: { id: string; title: string; description?: string; aside?: ReactNode; children: ReactNode }) {
    const headingId = `learn-section-${id}`;
    return (
        <section aria-labelledby={headingId} className="flex flex-col gap-3" data-testid={`learn-section-${id}`}>
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <h2 id={headingId} className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</h2>
                    {description && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</p>}
                </div>
                {aside}
            </div>
            {children}
        </section>
    );
}
