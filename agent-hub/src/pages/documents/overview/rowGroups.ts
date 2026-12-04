// How the overview orders and groups what it lists: the period filter (any time, today, this week, this month,
// this year), the time groups shown while the list is sorted by date (Today, This week, Earlier), and the folding
// of rows with the same name and family under the newest one (retries of the same file), done on the rows loaded.
import type { Family } from './families';

export type Period = 'any' | 'today' | 'week' | 'month' | 'year';
export const PERIODS: readonly Period[] = ['any', 'today', 'week', 'month', 'year'];
export type TimeGroup = 'today' | 'week' | 'earlier';

/** What every row of the overview has, whatever it is. */
export interface Dated { id: string; name: string; family: Family; updatedAt?: string | null }

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(now: Date): number {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

/** Monday of this week, at midnight. */
function startOfWeek(now: Date): number {
    const day = (now.getDay() + 6) % 7;
    return startOfDay(now) - day * DAY;
}

/** The first moment that still falls in the period; null for any time. */
export function periodStart(period: Period, now: Date = new Date()): number | null {
    if (period === 'today') return startOfDay(now);
    if (period === 'week') return startOfWeek(now);
    if (period === 'month') return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    if (period === 'year') return new Date(now.getFullYear(), 0, 1).getTime();
    return null;
}

const timeOf = (row: Dated): number => (row.updatedAt ? Date.parse(row.updatedAt) || 0 : 0);

export function inPeriod(row: Dated, period: Period, now: Date = new Date()): boolean {
    const start = periodStart(period, now);
    return start === null || timeOf(row) >= start;
}

function timeGroupOf(row: Dated, now: Date = new Date()): TimeGroup {
    const at = timeOf(row);
    if (at >= startOfDay(now)) return 'today';
    if (at >= startOfWeek(now)) return 'week';
    return 'earlier';
}

/** The rows by when they changed, the latest first. */
export function newestFirst<T extends Dated>(rows: readonly T[]): T[] {
    return [...rows].sort((a, b) => timeOf(b) - timeOf(a));
}

/**
 * Rows in an order of their own (each made at `madeAt`) with `others` placed among them by when they changed, newest
 * first; after them all where an ordered row carries no time.
 */
export function amongNewest<T extends Dated>(ordered: readonly T[], others: readonly T[], madeAt: (row: T) => number | null): T[] {
    const rest = newestFirst(others);
    const out: T[] = [];
    let next = 0;
    for (const row of ordered) {
        const at = madeAt(row);
        while (at !== null && next < rest.length && timeOf(rest[next] as T) > at) out.push(rest[next++] as T);
        out.push(row);
    }
    return [...out, ...rest.slice(next)];
}

/** Consecutive rows of the same time group, in the order given. */
export function byTimeGroup<T extends Dated>(rows: readonly T[], now: Date = new Date()): Array<{ group: TimeGroup; rows: T[] }> {
    const out: Array<{ group: TimeGroup; rows: T[] }> = [];
    for (const row of rows) {
        const group = timeGroupOf(row, now);
        const last = out[out.length - 1];
        if (last && last.group === group) last.rows.push(row);
        else out.push({ group, rows: [row] });
    }
    return out;
}

/** One row of the list and the rows with the same name and family folded under it (newest first). */
export interface Folded<T> { row: T; same: T[] }

const sameKey = (row: Dated) => `${row.family}:${row.name.trim().toLowerCase()}`;

/**
 * Rows with the same name and family fold under the newest one, which keeps the place of the first of them in
 * the list. Storage is not touched: each folded row is still its own document.
 */
export function foldSameName<T extends Dated>(rows: readonly T[]): Array<Folded<T>> {
    const groups = new Map<string, T[]>();
    const order: string[] = [];
    for (const row of rows) {
        const key = sameKey(row);
        const group = groups.get(key);
        if (group) group.push(row);
        else { groups.set(key, [row]); order.push(key); }
    }
    return order.map((key) => {
        const group = [...(groups.get(key) as T[])].sort((a, b) => timeOf(b) - timeOf(a));
        return { row: group[0] as T, same: group.slice(1) };
    });
}
