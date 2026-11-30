import type React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx, TEXT_MD, TEXT_SM } from './cx';

/**
 * EmptyState: the one look of an empty place (GUI review 2026-11-30: there were
 * five). The icon on a soft disc, a title when the place needs naming, one
 * sentence that says what this place is for, one primary action. When the
 * member cannot take the action, `note` says who can instead. A first-use empty
 * state adds one example. It sits a fixed distance from the top, not centred in
 * whatever height is left.
 */
interface EmptyStateProps {
    icon: LucideIcon;
    /** A few words that name the state ("No documents here yet"). */
    title?: string;
    /** One sentence: what this place is for. */
    message: string;
    /** "For example: every Monday, summarise last week's meetings". */
    example?: string;
    /** One primary Button. */
    action?: React.ReactNode;
    /** Who can do it, when the member cannot ("Only editors can add documents."). */
    note?: string;
}

export function EmptyState({ icon: Icon, title, message, example, action, note }: EmptyStateProps) {
    return (
        <div className="mx-auto flex max-w-[420px] flex-col items-center gap-2 px-4 pb-12 pt-16 text-center" data-testid="empty-state">
            <span aria-hidden="true" className="mb-2 grid size-12 place-items-center rounded-full bg-[var(--ui-accent-soft)] text-[var(--ui-accent-ink)]">
                <Icon className="size-5" strokeWidth={1.75} />
            </span>
            {title && <p className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{title}</p>}
            <p className={cx(title ? 'text-[var(--ui-text-muted)]' : 'text-[var(--ui-text)]', TEXT_MD)}>{message}</p>
            {example && <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{example}</p>}
            {action && <div className="pt-3">{action}</div>}
            {note && <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{note}</p>}
        </div>
    );
}
