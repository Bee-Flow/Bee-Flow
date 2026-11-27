import type { LucideIcon } from 'lucide-react';
import { cx, FOCUS_RING, TEXT_SM } from './cx';
import { onRovingKeyDown } from './rovingFocus';

/**
 * SegmentedControl: switches the view of the same data (List / Board), or one
 * setting between a few values (Light / Dark / System). Never navigation,
 * never with counts. A radio group: the arrow keys move and choose.
 */
interface Segment<T extends string> {
    id: T;
    label: string;
    icon?: LucideIcon;
}

interface SegmentedControlProps<T extends string> {
    options: readonly Segment<T>[];
    value: T;
    onChange: (id: T) => void;
    /** What is being chosen, for a screen reader ("View", "Theme"). */
    label: string;
    disabled?: boolean;
    className?: string;
}

export function SegmentedControl<T extends string>({ options, value, onChange, label, disabled, className }: SegmentedControlProps<T>) {
    const ids = options.map((option) => option.id);
    return (
        <div
            role="radiogroup"
            aria-label={label}
            aria-disabled={disabled || undefined}
            className={cx('inline-flex max-w-full gap-0.5 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-0.5', className)}
        >
            {options.map(({ id, label: text, icon: Icon }, index) => {
                const checked = id === value;
                // With nothing chosen yet the first option is the way in from the keyboard.
                const reachable = checked || (index === 0 && !ids.includes(value));
                return (
                    <button
                        key={id}
                        type="button"
                        role="radio"
                        data-roving=""
                        onKeyDown={(e) => onRovingKeyDown(e, ids, value, onChange)}
                        aria-checked={checked}
                        tabIndex={reachable ? 0 : -1}
                        disabled={disabled}
                        onClick={() => onChange(id)}
                        className={cx(
                            'inline-flex h-[var(--ui-height-control-sm)] min-w-0 items-center justify-center gap-1.5 rounded-[var(--ui-radius-sm)] px-3 font-medium transition-colors',
                            'disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:h-[var(--ui-height-control-touch)]',
                            checked
                                ? 'bg-[var(--ui-bg-surface)] text-[var(--ui-text)] shadow-[0_0_0_1px_var(--ui-border)]'
                                : 'text-[var(--ui-text-muted)] enabled:hover:text-[var(--ui-text)]',
                            TEXT_SM,
                            FOCUS_RING,
                        )}
                    >
                        {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
                        <span className="truncate">{text}</span>
                    </button>
                );
            })}
        </div>
    );
}
