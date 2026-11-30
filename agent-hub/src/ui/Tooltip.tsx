import React, { useEffect, useId, useRef, useState } from 'react';
import { cx, TEXT_XS } from './cx';

/**
 * Tooltip: a short label that appears on hover and on keyboard focus, and
 * goes away on Escape, blur or when the pointer leaves.
 *
 * The trigger is the one child element. By default the tooltip DESCRIBES it
 * (aria-describedby); an icon-only button that already carries the same words
 * as its name passes `describes={false}` so a screen reader does not read
 * them twice.
 */
interface TooltipProps {
    content: string;
    children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
    side?: 'top' | 'bottom';
    describes?: boolean;
    /** Milliseconds before it shows on hover (focus shows it at once). */
    delay?: number;
}

const SIDE: Record<NonNullable<TooltipProps['side']>, string> = {
    top: 'bottom-full mb-2',
    bottom: 'top-full mt-2',
};

export function Tooltip({ content, children, side = 'top', describes = true, delay = 400 }: TooltipProps) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clear = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    };
    const show = (now: boolean) => {
        clear();
        if (now) setOpen(true);
        else timer.current = setTimeout(() => setOpen(true), delay);
    };
    const hide = () => {
        clear();
        setOpen(false);
    };
    useEffect(() => clear, []);

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open]);

    const trigger = React.cloneElement(children, {
        'aria-describedby': describes && open ? id : children.props['aria-describedby'],
    });

    return (
        <span
            className="relative inline-flex"
            onPointerEnter={() => show(false)}
            onPointerLeave={hide}
            onFocus={() => show(true)}
            onBlur={hide}
        >
            {trigger}
            {open && (
                <span
                    id={id}
                    role="tooltip"
                    className={cx(
                        'pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-[var(--ui-radius-sm)] px-2 py-1',
                        'bg-[var(--ui-text)] text-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)]',
                        TEXT_XS,
                        SIDE[side],
                    )}
                >
                    {content}
                </span>
            )}
        </span>
    );
}
