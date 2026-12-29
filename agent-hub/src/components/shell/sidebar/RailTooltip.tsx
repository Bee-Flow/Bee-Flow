import { useEffect, useRef } from 'react';
import { positionRailTooltip, RAIL_TOOLTIP } from './railTooltipStyle';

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
        button.addEventListener('pointerenter', positionRailTooltip);
        button.addEventListener('focus', positionRailTooltip);
        return () => {
            button.removeEventListener('pointerenter', positionRailTooltip);
            button.removeEventListener('focus', positionRailTooltip);
        };
    }, []);
    return (
        <span
            ref={ref}
            aria-hidden="true"
            data-testid="rail-tooltip"
            data-rail-tooltip=""
            className={RAIL_TOOLTIP}
        >
            {label}
        </span>
    );
}
