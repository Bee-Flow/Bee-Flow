/**
 * CountBadge: how many there are, after the label of a tab, a filter chip or a filter button ("Tasks 3",
 * "Approved 2"). One look everywhere (member round 2026-12-04: there were three, a small raised figure, "· 2" and
 * "(1)"): the label's own size, normal weight, the quiet ink, tabular figures, a real space before it so a screen
 * reader says "Tasks 3", not "Tasks3". No fill and no border: a count is not a status.
 *
 * Nothing at all while the count is zero or unknown: a "0" next to every empty filter reads as noise.
 */
export function shownCount(count: unknown): number | null {
    if (typeof count !== 'number' || !Number.isFinite(count)) return null;
    const n = Math.floor(count);
    return n > 0 ? n : null;
}

export const COUNT_BADGE = 'ml-0.5 font-normal tabular-nums text-[var(--ui-text-subtle)]';

export function CountBadge({ count, testId }: { count?: number | null; testId?: string }) {
    const n = shownCount(count);
    if (n === null) return null;
    return <>{' '}<span className={COUNT_BADGE} data-testid={testId} data-count-badge="">{n}</span></>;
}
