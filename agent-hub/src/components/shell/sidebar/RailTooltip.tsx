/**
 * The label of an icon on the collapsed sidebar, shown beside it on hover and
 * on keyboard focus. A native `title` only appears after a long pause and
 * never on focus; this one appears at once and is announced with its button
 * (the button keeps its own aria-label). The button carries `group relative`.
 */
export default function RailTooltip({ label }: { label: string }) {
    return (
        <span
            aria-hidden="true"
            data-testid="rail-tooltip"
            className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 z-50 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium shadow-md bg-[var(--text-primary)] text-[var(--bg-primary)] opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-visible:opacity-100"
        >
            {label}
        </span>
    );
}
