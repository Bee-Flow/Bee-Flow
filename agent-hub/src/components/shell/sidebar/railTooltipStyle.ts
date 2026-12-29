export const RAIL_TOOLTIP = 'pointer-events-none fixed left-0 top-0 z-50 -translate-y-1/2 whitespace-nowrap rounded-[var(--ui-radius-sm)] bg-[var(--text-primary)] px-2 py-1 text-xs font-medium text-[var(--bg-primary)] opacity-0 shadow-md transition-opacity duration-[var(--ui-motion-fast)] group-hover:opacity-100 group-hover:delay-300 group-focus-visible:opacity-100 group-focus-visible:delay-0';

/** The rail scrolls on short screens, so the tip uses window coordinates. */
export function positionRailTooltip(event: Event) {
    const button = event.currentTarget;
    if (!(button instanceof HTMLElement)) return;
    const tip = button.querySelector<HTMLElement>('[data-rail-tooltip]');
    if (!tip) return;
    const box = button.getBoundingClientRect();
    tip.style.left = `${Math.round(box.right + 10)}px`;
    tip.style.top = `${Math.round(box.top + box.height / 2)}px`;
}
