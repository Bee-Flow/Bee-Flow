import type React from 'react';
import { CountBadge } from './CountBadge';
import { cx, FOCUS_RING, TEXT_SM } from './cx';

/**
 * FilterChip: a toggle that narrows a list (Mine, Shared with me, Word, Overdue only). The one filter look of the
 * app (member round 2026-12-04: Documents had outlined pills, Projects plain words, Meetings a segmented control,
 * Approvals underlined text): the Documents type chip. 32 high, 13 px text, fully round, a hairline on the surface;
 * the chosen one in the app's selected state (the primary ink, as a pressed button). No tinted backgrounds.
 * An optional glyph before the label, and the count after it (CountBadge). At most five in a row; the rest go into a
 * "Filter" dropdown.
 */
export function filterChipClass(selected: boolean): string {
    return cx(
        'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 transition-colors duration-[var(--ui-motion-fast)] pointer-coarse:h-10',
        'disabled:cursor-not-allowed disabled:opacity-50',
        selected
            ? 'border-[var(--ui-primary)] bg-[var(--ui-primary)] font-medium text-[var(--ui-on-primary)] [&_[data-count-badge]]:text-[var(--ui-on-primary)]'
            : 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] enabled:hover:bg-[var(--ui-bg-subtle)]',
        TEXT_SM,
        FOCUS_RING,
    );
}

interface FilterChipProps {
    label: React.ReactNode;
    selected: boolean;
    onChange: (selected: boolean) => void;
    disabled?: boolean;
    /** A small glyph before the label (a file kind, a #). */
    icon?: React.ReactNode;
    /** How many the filter would show; nothing while zero or unknown. */
    count?: number | null;
    title?: string;
    testId?: string;
    onFocus?: React.FocusEventHandler<HTMLButtonElement>;
}

export function FilterChip({ label, selected, onChange, disabled, icon, count, title, testId, onFocus }: FilterChipProps) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            title={title}
            data-testid={testId}
            data-filter-chip=""
            onClick={() => onChange(!selected)}
            onFocus={onFocus}
            className={filterChipClass(selected)}
        >
            {icon}
            {label}
            <CountBadge count={count} />
        </button>
    );
}
