import type { LucideIcon } from 'lucide-react';
import { ArrowRight } from 'lucide-react';

import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';

/**
 * A card that is one big button to another pane: icon, title, one line of
 * summary, arrow. The whole card is the target, so there is no second,
 * smaller button inside it competing for the same click.
 */
export default function ShieldLinkCard({
    Icon, title, summary, onOpen,
}: {
    Icon: LucideIcon;
    title: string;
    summary: string;
    onOpen: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onOpen}
            className={cx(
                'w-full min-w-0 flex items-center gap-3 px-4 py-3.5 text-left rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] hover:bg-[var(--ui-bg-hover)] hover:border-[var(--ui-border-strong)] transition-colors',
                FOCUS_RING,
            )}
        >
            <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
            <span className="flex-1 min-w-0">
                <span className={cx('block font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</span>
                <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{summary}</span>
            </span>
            <ArrowRight className="size-3.5 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
        </button>
    );
}
