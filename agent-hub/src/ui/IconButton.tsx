import type React from 'react';
import type { LucideIcon } from 'lucide-react';
import { useControlSize } from './controlSize';
import { Tooltip } from './Tooltip';
import { cx, FOCUS_RING } from './cx';

/**
 * IconButton: a button with only an icon, for collapse, close, more, send,
 * microphone and search (4.5). It always has a name and a tooltip with the
 * same words, so a mouse user and a screen reader both learn what it does.
 */
interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'style' | 'children' | 'aria-label'> {
    icon: LucideIcon;
    /** What the button does, in a few words: its name and its tooltip. */
    label: string;
    size?: 'md' | 'sm';
    /** Pressed state, for a toggle such as the microphone. */
    pressed?: boolean;
    ref?: React.Ref<HTMLButtonElement>;
}

export function IconButton({ icon: Icon, label, size: ownSize, pressed, type = 'button', className, ref, ...rest }: IconButtonProps) {
    const size = useControlSize(ownSize);
    return (
        <Tooltip content={label} describes={false}>
            <button
                ref={ref}
                type={type}
                aria-label={label}
                aria-pressed={pressed}
                className={cx(
                    'inline-flex shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] text-[var(--ui-text-muted)] transition-colors',
                    'enabled:hover:bg-[var(--ui-bg-subtle)] enabled:hover:text-[var(--ui-text)] aria-pressed:bg-[var(--ui-bg-selected)] aria-pressed:text-[var(--ui-text)]',
                    'disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:size-[var(--ui-height-control-touch)]',
                    size === 'sm' ? 'size-[var(--ui-height-control-sm)]' : 'size-[var(--ui-height-control)]',
                    FOCUS_RING,
                    className,
                )}
                {...rest}
            >
                <Icon aria-hidden="true" className="size-4" />
            </button>
        </Tooltip>
    );
}
