// The date groups of the Meetings list: Today, Yesterday, Earlier this week, then one per month.
import { intlLocale } from '@/hooks/useLocaleFormat';
import type { TranslateFn } from '@/hooks/useTranslation';

export interface DateGroup<T> {
    key: string;
    label: string;
    items: T[];
}

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(d: Date): number {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Which group a moment belongs to, seen from `now`: today, yesterday, the six days before, else its month. */
export function groupKeyOf(value: unknown, now: Date): string {
    const ms = Date.parse(String(value ?? ''));
    if (!Number.isFinite(ms)) return 'undated';
    const d = new Date(ms);
    const days = Math.round((startOfDay(now) - startOfDay(d)) / DAY);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 7) return 'week';
    return `month:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function labelOf(group: string, t: TranslateFn, locale: string | undefined, now: Date): string {
    if (group === 'today') return t('meetings_v2.group_today', 'Today');
    if (group === 'yesterday') return t('meetings_v2.group_yesterday', 'Yesterday');
    if (group === 'week') return t('meetings_v2.group_week', 'Earlier this week');
    if (group === 'undated') return t('meetings_v2.group_undated', 'No date');
    const [y, m] = group.slice('month:'.length).split('-').map(Number);
    const sameYear = y === now.getFullYear();
    try {
        const text = new Intl.DateTimeFormat(intlLocale(locale), sameYear ? { month: 'long' } : { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
        return text.charAt(0).toUpperCase() + text.slice(1);
    } catch {
        return `${y}-${m}`;
    }
}

/** The list in date groups, keeping its order (newest or oldest first): a group starts where its first item is. */
export function groupByDate<T extends object>(items: readonly T[], t: TranslateFn, locale: string | undefined, now: Date = new Date()): DateGroup<T>[] {
    const groups: DateGroup<T>[] = [];
    for (const item of items) {
        const group = groupKeyOf((item as { createdAt?: unknown }).createdAt, now);
        const current = groups.at(-1);
        if (current && current.key === group) current.items.push(item);
        else groups.push({ key: group, label: labelOf(group, t, locale, now), items: [item] });
    }
    return groups;
}
