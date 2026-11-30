/** How old a notification is, as the drawer's Updates group them. */
export type AgeGroup = 'today' | 'this_week' | 'older';

/** Today (the same calendar day), earlier in the last seven days, or older. */
export function ageGroupOf(dateStr: string | null | undefined, now = new Date()): AgeGroup {
    if (!dateStr) return 'older';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return 'older';
    const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
    if (sameDay) return 'today';
    const weekAgo = new Date(now);
    weekAgo.setDate(weekAgo.getDate() - 7);
    return date > weekAgo ? 'this_week' : 'older';
}

/** The notifications (newest first, as the inbox lists them) in runs of one age group each. */
export function groupByAge<T extends { created_at?: string | null }>(list: readonly T[], now = new Date()): Array<{ group: AgeGroup; items: T[] }> {
    const runs: Array<{ group: AgeGroup; items: T[] }> = [];
    for (const n of list) {
        const group = ageGroupOf(n.created_at, now);
        const last = runs.at(-1);
        if (last && last.group === group) last.items.push(n);
        else runs.push({ group, items: [n] });
    }
    return runs;
}
