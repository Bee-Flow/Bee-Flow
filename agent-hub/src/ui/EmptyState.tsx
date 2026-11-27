import type React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx, TEXT_MD, TEXT_SM } from './cx';

/**
 * EmptyState: a line icon, one sentence that says what this place is for,
 * one primary action. When the member cannot take the action, `note` says
 * who can instead. A first-use empty state adds one example.
 */
interface EmptyStateProps {
    icon: LucideIcon;
    /** One sentence: what this place is for. */
    message: string;
    /** "For example: every Monday, summarise last week's meetings". */
    example?: string;
    /** One primary Button. */
    action?: React.ReactNode;
    /** Who can do it, when the member cannot ("Only editors can add documents."). */
    note?: string;
}

export function EmptyState({ icon: Icon, message, example, action, note }: EmptyStateProps) {
    return (
        <div className="mx-auto flex max-w-[480px] flex-col items-center gap-3 px-4 py-12 text-center">
            <Icon aria-hidden="true" className="size-8 text-[var(--ui-text-subtle)]" strokeWidth={1.5} />
            <p className={cx('text-[var(--ui-text)]', TEXT_MD)}>{message}</p>
            {example && <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{example}</p>}
            {action && <div className="pt-1">{action}</div>}
            {note && <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{note}</p>}
        </div>
    );
}
