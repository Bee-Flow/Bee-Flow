import { Check } from 'lucide-react';
import PresetSwatch from '../../PresetSwatch';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { LucideIcon } from 'lucide-react';

/**
 * PresetCard — preset tile used by the Look editor's preset grid. Wraps the
 * shared PresetSwatch (which draws the preset itself, whatever the current
 * theme) with a header row (icon + label + selected check) and a one-line
 * hint. Pure presentational; the parent owns selection state.
 */
interface Props {
    id: string;
    label: string;
    hint?: string;
    Icon?: LucideIcon;
    selected: boolean;
    disabled?: boolean;
    onSelect: (id: string) => void;
}

export default function PresetCard({
    id,
    label,
    hint,
    Icon,
    selected,
    disabled = false,
    onSelect,
}: Props) {
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={() => onSelect(id)}
            aria-pressed={selected}
            className={cx(
                'flex flex-col justify-start rounded-[var(--ui-radius-lg)] border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                selected ? 'border-[var(--ui-text)] bg-[var(--ui-bg-subtle)]' : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] hover:border-[var(--ui-border-strong)]',
                FOCUS_RING,
            )}
        >
            <PresetSwatch preset={id} />
            <div className="mt-2 flex items-center gap-2">
                {Icon && (
                    <Icon className={cx('size-4', selected ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]')} aria-hidden="true" />
                )}
                <span className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    {label}
                </span>
                {selected && (
                    <Check className="ml-auto size-4 text-[var(--ui-text)]" aria-hidden="true" />
                )}
            </div>
            {hint && (
                <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {hint}
                </p>
            )}
        </button>
    );
}
