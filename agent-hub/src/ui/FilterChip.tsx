import { cx, FOCUS_RING, TEXT_SM } from './cx';

/**
 * FilterChip: a toggle that narrows a list (Mine, Shared with me). One size,
 * 32 high, 13 px text, fully round. Selected is a fill and the ink, nothing
 * else (GUI review 2026-11-30: there were four selected looks, with a border, a
 * tick or solid black). At most five in a row; the rest go into a "Filter"
 * dropdown.
 */
interface FilterChipProps {
    label: string;
    selected: boolean;
    onChange: (selected: boolean) => void;
    disabled?: boolean;
}

export function FilterChip({ label, selected, onChange, disabled }: FilterChipProps) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onChange(!selected)}
            className={cx(
                'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 transition-colors duration-[var(--ui-motion-fast)]',
                'disabled:cursor-not-allowed disabled:opacity-50',
                selected
                    ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]'
                    : 'text-[var(--ui-text-muted)] enabled:hover:bg-[var(--ui-bg-hover)] enabled:hover:text-[var(--ui-text)]',
                TEXT_SM,
                FOCUS_RING,
            )}
        >
            {label}
        </button>
    );
}
