import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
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

const EDGE = 8;

/** Keyboard focus only: a control that took the focus because something opened (a drawer, a dialog) says nothing. */
function focusedByKeyboard(target: EventTarget): boolean {
    try {
        return !(target instanceof Element) || target.matches(':focus-visible');
    } catch {
        return true;
    }
}

interface Nudge {
    flip: boolean;
    dx: number;
}

/** Where a tooltip that would leave the window goes instead: below its trigger, and slid back inside. */
function nudgeWithin(tip: DOMRect, side: NonNullable<TooltipProps['side']>): Nudge {
    const flip = side === 'top' ? tip.top < EDGE : tip.bottom > window.innerHeight - EDGE;
    const dx = tip.left < EDGE ? EDGE - tip.left : Math.min(0, window.innerWidth - EDGE - tip.right);
    return { flip, dx };
}

export function Tooltip({ content, children, side = 'top', describes = true, delay = 400 }: TooltipProps) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [flip, setFlip] = useState(false);
    const tipRef = useRef<HTMLSpanElement | null>(null);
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
        setFlip(false);
    };
    useEffect(() => clear, []);

    // Measured before paint, from its centred position (the -50%, which the slide keeps), so a tooltip never shows cut off by the window.
    useLayoutEffect(() => {
        const tip = tipRef.current;
        if (!open || !tip) return;
        const { flip: flipped, dx } = nudgeWithin(tip.getBoundingClientRect(), side);
        tip.style.translate = dx ? `calc(-50% + ${dx}px) 0` : '';
        setFlip(flipped);
    }, [open, side]);

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); setFlip(false); } };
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
            onFocus={(e) => { if (focusedByKeyboard(e.target)) show(true); }}
            onBlur={hide}
        >
            {trigger}
            {open && (
                <span
                    id={id}
                    ref={tipRef}
                    role="tooltip"
                    className={cx(
                        'pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-[var(--ui-radius-sm)] px-2 py-1',
                        'bg-[var(--ui-text)] text-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)]',
                        TEXT_XS,
                        SIDE[flip ? (side === 'top' ? 'bottom' : 'top') : side],
                    )}
                >
                    {content}
                </span>
            )}
        </span>
    );
}
