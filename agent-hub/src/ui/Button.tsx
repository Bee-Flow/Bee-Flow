import type React from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { useControlSize } from './controlSize';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from './cx';

/**
 * Button (FRONTEND-REDESIGN 4.5).
 *
 *   primary    dark fill: one per view, top right of the header or the last step of a dialog
 *   secondary  outline
 *   ghost      text only
 *   danger     only inside a confirmation
 *
 * 36 high (small 28), 44 on a touch screen; in a page header 28 (controlSize.ts). A pressed button that is busy shows
 * a spinner inside and is disabled until the work is done.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';

interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'style'> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** The work this button started is running: spinner inside, disabled. */
    busy?: boolean;
    /** A line icon (16 px) before the label. */
    icon?: LucideIcon;
    ref?: React.Ref<HTMLButtonElement>;
}

export const BUTTON_VARIANT_CLASSES: Record<ButtonVariant, string> = {
    primary: 'bg-[var(--ui-primary)] text-[var(--ui-on-primary)] enabled:hover:bg-[color-mix(in_srgb,var(--ui-primary)_86%,var(--ui-bg-surface))]',
    secondary: 'border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] enabled:hover:bg-[var(--ui-bg-subtle)]',
    ghost: 'bg-transparent text-[var(--ui-text)] enabled:hover:bg-[var(--ui-bg-subtle)]',
    danger: 'bg-[var(--ui-danger)] text-[var(--ui-on-danger)] enabled:hover:bg-[color-mix(in_srgb,var(--ui-danger)_88%,var(--ui-bg-surface))]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
    md: `h-[var(--ui-height-control)] px-4 ${TEXT_MD}`,
    sm: `h-[var(--ui-height-control-sm)] px-3 ${TEXT_SM}`,
};

export function Button({ variant = 'secondary', size: ownSize, busy = false, icon: Icon, disabled, type = 'button', className, children, ref, ...rest }: ButtonProps) {
    const size = useControlSize(ownSize);
    return (
        <button
            ref={ref}
            type={type}
            disabled={disabled || busy}
            aria-busy={busy || undefined}
            className={cx(
                'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[var(--ui-radius-md)] font-medium transition-colors',
                'disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:h-[var(--ui-height-control-touch)]',
                FOCUS_RING,
                SIZE_CLASSES[size],
                BUTTON_VARIANT_CLASSES[variant],
                className,
            )}
            {...rest}
        >
            {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : Icon ? <Icon aria-hidden="true" className="size-4" /> : null}
            {children}
        </button>
    );
}
