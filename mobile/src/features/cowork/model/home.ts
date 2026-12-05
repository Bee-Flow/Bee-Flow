/**
 * Cowork's home as the phone shows it (GET /api/cowork/home): the organisation's budget notice from 80% (the web's
 * CoworkHomeNotices.tsx), what Cowork cost in AI this month, and today's runs and what is still to come, each with its
 * word (the `cowork.today.*` catalogue keys).
 */

import type { TranslateFn } from '@/core/i18n';

export interface TodayEntry {
    kind: 'ran' | 'next';
    itemId: string;
    title: string;
    at: string | null;
    status: string | null;
    runId: string | null;
}

export interface CoworkHome {
    today: TodayEntry[];
    cost: { byCurrency: Record<string, number>; calls: number } | null;
    /** The organisation's monthly Cowork AI budget used, in whole percent; null without one. */
    budgetPercent: number | null;
    /** Per task, how its newest finished run ended (`nothing_to_do`, `done`, ...). */
    outcomes: Record<string, string>;
}

/** The first of next month, as "1 December" in the reader's language. */
export function nextMonthStart(locale: string, now: Date = new Date()): string {
    return new Date(now.getFullYear(), now.getMonth() + 1, 1, 12).toLocaleDateString(locale, { day: 'numeric', month: 'long' });
}

/** The budget notice: red once it is used up, amber from 80%, nothing below. */
export function budgetNotice(percent: number | null, t: TranslateFn, locale: string, now: Date = new Date()): { tone: 'error' | 'warning'; text: string } | null {
    const used = percent ?? 0;
    const date = nextMonthStart(locale || 'en', now);
    if (used >= 100) {
        return { tone: 'error', text: t('cowork_home.notice.budget_over', 'Your organisation’s AI budget for this month is used up. Assignments do not run until {date}, or until an admin raises it.', { date }) };
    }
    if (used >= 80) {
        return { tone: 'warning', text: t('cowork_home.notice.budget_close', 'Your organisation has used {percent}% of this month’s AI budget. When it is used up, assignments wait until {date}.', { percent: used, date }) };
    }
    return null;
}

/** "AI this month: €1.20", in euros where the costs are; null without any cost. */
export function costLine(cost: CoworkHome['cost'], t: TranslateFn, locale: string): string | null {
    if (!cost) return null;
    const [currency, amount] = Object.entries(cost.byCurrency).sort(([a], [b]) => (a === 'EUR' ? -1 : b === 'EUR' ? 1 : a.localeCompare(b)))[0] ?? [];
    if (!currency || amount === undefined || amount <= 0) return null;
    const words = new Intl.NumberFormat(locale || 'en', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
    return t('cowork.home.cost_month', 'AI this month: {cost}', { cost: words });
}

const FAILED: ReadonlySet<string> = new Set(['error', 'failed', 'timeout', 'cancelled', 'incomplete', 'needs_reauth']);
const WAITING: ReadonlySet<string> = new Set(['waiting', 'awaiting_approval', 'needs_review']);

/** What became of one entry of today, in a word. */
export function todayWord(entry: Pick<TodayEntry, 'kind' | 'status'>, t: TranslateFn): string {
    if (entry.kind === 'next') return t('cowork.today.next', 'Still to come');
    if (entry.status === 'running') return t('cowork.today.running', 'Running now');
    if (WAITING.has(entry.status ?? '')) return t('cowork.today.waiting', 'Waits for you');
    if (FAILED.has(entry.status ?? '')) return t('cowork.today.failed', 'Did not finish');
    return t('cowork.today.done', 'Done');
}

/** "14:05" on the reader's clock; null without a time. */
export function clockTime(at: string | null, locale: string): string | null {
    const time = at ? Date.parse(at) : NaN;
    if (Number.isNaN(time)) return null;
    return new Date(time).toLocaleTimeString(locale || 'en', { hour: '2-digit', minute: '2-digit' });
}

/** The home has something to say: a run today, something still to come, a cost this month, or a budget notice. */
export function homeHasNews(home: CoworkHome | undefined): boolean {
    if (!home) return false;
    const spent = Object.values(home.cost?.byCurrency ?? {}).some((amount) => amount > 0);
    return home.today.length > 0 || spent || (home.budgetPercent ?? 0) >= 80;
}
