import React from 'react';
import { Circle, CircleDot } from 'lucide-react';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';

interface RadioOption {
    value: string;
    label: React.ReactNode;
    disabled?: boolean;
    title?: string;
}

interface RadioCardsProps {
    value?: string;
    onChange?: (value: string) => void;
    options?: RadioOption[];
    columns?: number;
    ariaLabel?: string;
    className?: string;
    testId?: string;
}

/**
 * RadioCards — a 2×2 (or n-column) grid of bordered option cards that behaves
 * as one radio group (artboard 1d, the SoA drawer's "Besluit").
 *
 * The selected card wears a 2px outline in `--text-primary` — an OUTLINE, not
 * an ink fill, which is why it is allowed next to the no-ink-pills rule. A
 * disabled card keeps its place in the grid (the decision vocabulary never
 * shrinks) and explains itself through `hint`, which the caller renders under
 * the grid; the card itself is `aria-disabled` and skips the click.
 *
 * props:
 *   value, onChange(value)
 *   options   [{ value, label, disabled?, title? }]
 *   columns   default 2
 *   ariaLabel, className, testId (per-card testid `<testId>-<value>`)
 */
export default function RadioCards({ value, onChange, options = [], columns = 2, ariaLabel, className = '', testId = 'radio-cards' }: RadioCardsProps) {
    return (
        <div
            role="radiogroup"
            aria-label={ariaLabel}
            data-testid={testId}
            className={`grid gap-2 ${className}`}
            style={{ gridTemplateColumns: `repeat(${Math.max(1, columns)}, minmax(0, 1fr))` }}
        >
            {options.map((opt: RadioOption) => {
                const selected = opt.value === value;
                const Glyph = selected ? CircleDot : Circle;
                return (
                    <button
                        key={String(opt.value)}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-disabled={opt.disabled || undefined}
                        disabled={opt.disabled}
                        title={opt.title}
                        data-testid={`${testId}-${opt.value}`}
                        data-selected={selected ? 'true' : 'false'}
                        onClick={() => { if (!opt.disabled && !selected) onChange?.(opt.value); }}
                        className={cx(
                            'flex items-center gap-2 min-h-[var(--ui-height-control)] px-3 py-2 rounded-[var(--ui-radius-md)] text-left font-medium bg-[var(--ui-bg-surface)] transition-colors',
                            TEXT_MD, FOCUS_RING,
                            selected
                                ? 'border-2 border-[var(--ui-text)] text-[var(--ui-text)]'
                                : 'border border-[var(--ui-border-strong)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)]',
                            opt.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
                        )}
                    >
                        <Glyph aria-hidden="true" className="size-4 shrink-0" />
                        <span className="truncate">{opt.label}</span>
                    </button>
                );
            })}
        </div>
    );
}
