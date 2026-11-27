import { Check } from 'lucide-react';
import { cx, FOCUS_RING, TEXT_SM } from './cx';

/**
 * FilterChip: a toggle that narrows a list (Mine, Shared with me). One size,
 * 28 high, 13 px text, fully round. At most five in a row; the rest go into a
 * "Filter" dropdown.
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
                'inline-flex h-[var(--ui-height-control-sm)] shrink-0 items-center gap-1 rounded-full border px-3 font-medium transition-colors',
                'disabled:cursor-not-allowed disabled:opacity-50',
                selected
                    ? 'border-[var(--ui-text)] bg-[var(--ui-bg-selected)] text-[var(--ui-text)]'
                    : 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] text-[var(--ui-text-muted)] enabled:hover:bg-[var(--ui-bg-subtle)]',
                TEXT_SM,
                FOCUS_RING,
            )}
        >
            {selected && <Check aria-hidden="true" className="size-3.5" />}
            {label}
        </button>
    );
}
