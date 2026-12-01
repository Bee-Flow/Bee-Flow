import { useEffect, useRef } from 'react';

/**
 * The label of an icon on the collapsed sidebar, shown beside it on hover and
 * on keyboard focus. A native `title` only appears after a long pause and
 * never on focus; this one appears after a short wait under the pointer (so it
 * does not flash over the panel while the pointer passes), at once on focus, and
 * is announced with its button (the button keeps its own aria-label). The button
 * carries `group`. It is placed on the window, not in the rail: the rail scrolls
 * on a low screen and would cut it off.
 */
export default function RailTooltip({ label }: { label: string }) {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const tip = ref.current;
        const button = tip?.parentElement;
        if (!tip || !button) return undefined;
        const putBeside = () => {
            const box = button.getBoundingClientRect();
            tip.style.left = `${Math.round(box.right + 10)}px`;
            tip.style.top = `${Math.round(box.top + box.height / 2)}px`;
        };
        button.addEventListener('pointerenter', putBeside);
        button.addEventListener('focus', putBeside);
        return () => {
            button.removeEventListener('pointerenter', putBeside);
            button.removeEventListener('focus', putBeside);
        };
    }, []);
    return (
        <span
            ref={ref}
            aria-hidden="true"
            data-testid="rail-tooltip"
            className="pointer-events-none fixed left-0 top-0 z-50 -translate-y-1/2 whitespace-nowrap rounded-[var(--ui-radius-sm)] bg-[var(--text-primary)] px-2 py-1 text-xs font-medium text-[var(--bg-primary)] opacity-0 shadow-md transition-opacity duration-[var(--ui-motion-fast)] group-hover:opacity-100 group-hover:delay-300 group-focus-visible:opacity-100 group-focus-visible:delay-0"
        >
            {label}
        </span>
    );
}
