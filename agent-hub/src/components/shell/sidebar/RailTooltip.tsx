/**
 * The label of an icon on the collapsed sidebar, shown beside it on hover and
 * on keyboard focus. A native `title` only appears after a long pause and
 * never on focus; this one appears after a short wait under the pointer (so it
 * does not flash over the panel while the pointer passes), at once on focus, and
 * is announced with its button (the button keeps its own aria-label). The button
 * carries `group relative`. `below` hangs it under the button (the switch in the menu's header) instead of beside it.
 */
export default function RailTooltip({ label, below = false }: { label: string; below?: boolean }) {
    return (
        <span
            aria-hidden="true"
            data-testid="rail-tooltip"
            className={`pointer-events-none absolute z-50 whitespace-nowrap ${below ? 'top-full left-1/2 -translate-x-1/2 mt-1.5' : 'left-full top-1/2 -translate-y-1/2 ml-2.5'} rounded-[var(--ui-radius-sm)] px-2 py-1 text-xs font-medium shadow-md bg-[var(--text-primary)] text-[var(--bg-primary)] opacity-0 transition-opacity duration-[var(--ui-motion-fast)] group-hover:opacity-100 group-hover:delay-300 group-focus-visible:opacity-100 group-focus-visible:delay-0`}
        >
            {label}
        </span>
    );
}
