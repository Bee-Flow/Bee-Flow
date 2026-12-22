import type React from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cx, FOCUS_RING, TEXT_MD } from './cx';

/**
 * The form controls of the kit (GUI review 2026-11-30: there were none, so every form fell back to an older
 * look, with four kinds of search field and a native select beside a pill). One recipe: 36 high, 14 px text,
 * the control radius, the strong border on the surface colour, the kit's focus ring.
 *
 *   TextField    one line of text.
 *   Select       a native select in the kit's shape, with the kit's chevron: the browser keeps the list, the
 *                keyboard and the phone picker.
 *   SearchField  the one search box over a list: filled, no border, a magnifier.
 *   Switch       on or off, at once (role="switch").
 *   Checkbox     a tick in a list or a form.
 */

/** The shape a text field and a select share; exported for a control that cannot use the components. */
export const FIELD = cx(
    'h-[var(--ui-height-control)] min-w-0 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]',
    'placeholder:text-[var(--ui-text-subtle)] transition-colors duration-[var(--ui-motion-fast)] hover:border-[var(--ui-text-subtle)]',
    'disabled:cursor-not-allowed disabled:opacity-50',
    TEXT_MD, FOCUS_RING,
);

export function TextField({ className, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { ref?: React.Ref<HTMLInputElement> }) {
    return <input {...rest} className={cx(FIELD, className)} />;
}

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
    ref?: React.Ref<HTMLSelectElement>;
    /** Classes for the wrapper (a width); the select fills it. */
    wrapperClassName?: string;
}

export function Select({ className, wrapperClassName, children, ...rest }: SelectProps) {
    return (
        <span className={cx('relative inline-flex min-w-0', wrapperClassName)}>
            <select {...rest} className={cx(FIELD, 'w-full cursor-pointer appearance-none pr-9', className)}>{children}</select>
            <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ui-text-subtle)]" />
        </span>
    );
}

interface SearchFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value'> {
    ref?: React.Ref<HTMLInputElement>;
    value: string;
    onChange: (value: string) => void;
    /** What it searches, as the accessible name and the placeholder ("Filter documents"). */
    label: string;
    /** Classes for the wrapper (a width). */
    wrapperClassName?: string;
}

export function SearchField({ value, onChange, label, wrapperClassName, className, ...rest }: SearchFieldProps) {
    return (
        <label className={cx('relative block min-w-0', wrapperClassName)}>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ui-text-subtle)]" />
            <input
                {...rest}
                type="search"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                aria-label={label}
                placeholder={rest.placeholder ?? label}
                className={cx(
                    'h-[var(--ui-height-control)] w-full min-w-0 rounded-[var(--ui-radius-md)] border border-transparent bg-[var(--ui-bg-subtle)] pl-9 pr-3 text-[var(--ui-text)]',
                    'placeholder:text-[var(--ui-text-subtle)] transition-colors duration-[var(--ui-motion-fast)] focus:border-[var(--ui-border-strong)] focus:bg-[var(--ui-bg-surface)]',
                    TEXT_MD, FOCUS_RING, className,
                )}
            />
        </label>
    );
}

interface SwitchProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    /** What it switches, for a screen reader; a visible label beside it can name it through `aria-labelledby` instead. */
    label?: string;
    'aria-labelledby'?: string;
    'aria-describedby'?: string;
    /** For a `<label htmlFor>` elsewhere in the row: a click on it moves the switch. */
    id?: string;
    /** Give the button a 44px touch target on phones while preserving the shape of the track. */
    touchTarget?: boolean;
    disabled?: boolean;
    'data-testid'?: string;
}

export function Switch({ checked, onChange, label, disabled, touchTarget, ...rest }: SwitchProps) {
    return (
        <button
            {...rest}
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            disabled={disabled}
            onClick={() => onChange(!checked)}
            className={cx(
                'relative inline-flex h-5 w-9 shrink-0 items-center justify-center rounded-full',
                touchTarget && 'max-sm:size-11 max-sm:rounded-[var(--ui-radius-md)]',
                'disabled:cursor-not-allowed disabled:opacity-50',
                FOCUS_RING,
            )}
        >
            <span aria-hidden="true" className={cx(
                'inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-[var(--ui-motion-base)]',
                checked ? (touchTarget ? 'bg-[var(--ui-success)]' : 'bg-[var(--ui-primary)]') : 'bg-[var(--control-track-off,var(--ui-border-strong))]',
            )}>
                <span className={cx('size-4 rounded-full bg-[var(--ui-bg-surface)] shadow-[0_1px_2px_rgba(0,0,0,.25)] transition-transform duration-[var(--ui-motion-base)]', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
            </span>
        </button>
    );
}

interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
    ref?: React.Ref<HTMLInputElement>;
}

/** A real checkbox, drawn by the kit: the box is the input, the tick sits over it. */
export function Checkbox({ className, ...rest }: CheckboxProps) {
    return (
        <span className={cx('relative inline-grid size-4 shrink-0 place-items-center', className)}>
            <input
                {...rest}
                type="checkbox"
                className={cx(
                    'peer size-4 cursor-pointer appearance-none rounded-[4px] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] transition-colors duration-[var(--ui-motion-fast)]',
                    'checked:border-[var(--ui-primary)] checked:bg-[var(--ui-primary)] disabled:cursor-not-allowed disabled:opacity-50',
                    FOCUS_RING,
                )}
            />
            <Check aria-hidden="true" strokeWidth={3} className="pointer-events-none absolute size-3 text-[var(--ui-on-primary)] opacity-0 peer-checked:opacity-100" />
        </span>
    );
}
