/**
 * How fresh a model table is, in words on the table itself: "Refreshed 10 minutes ago", from the end
 * of its last refresh that ended well, in the reader's language.
 */
import { useEffect, useState } from 'react';
import type { ModelTableView } from '@/api/studioWarehouseModels';

type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;

const STEPS: Array<[Intl.RelativeTimeFormatUnit, number]> = [['second', 60], ['minute', 60], ['hour', 24], ['day', 7], ['week', 4.35], ['month', 12], ['year', Infinity]];

/** An age in milliseconds as "10 minutes ago" in `locale`. */
function agoText(ms: number, locale: string): string {
    let fmt: Intl.RelativeTimeFormat;
    try { fmt = new Intl.RelativeTimeFormat(locale || undefined, { numeric: 'auto' }); } catch { fmt = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }); }
    let n = Math.max(0, ms) / 1000;
    for (const [unit, size] of STEPS) {
        if (n < size) return fmt.format(-Math.floor(n), unit);
        n /= size;
    }
    return fmt.format(-Math.floor(n), 'year');
}

/** When the table was last refreshed well (ISO), or null. */
function refreshedAt(table: Pick<ModelTableView, 'refreshedAt' | 'lastRun'>): string | null {
    if (table.refreshedAt) return table.refreshedAt;
    return table.lastRun?.status === 'done' ? table.lastRun.endedAt : null;
}

/** "Refreshed 10 minutes ago", or "Not refreshed yet". */
export function refreshedText(table: Pick<ModelTableView, 'refreshedAt' | 'lastRun'>, now: number, locale: string, t: T): string {
    const at = refreshedAt(table);
    const when = at ? Date.parse(at) : NaN;
    if (Number.isNaN(when)) return t('studio_table.fresh.never', 'Not refreshed yet');
    return t('studio_table.fresh.ago', 'Refreshed {when}', { when: agoText(now - when, locale) });
}

/** The time now, read again every minute, so "10 minutes ago" moves on while the screen is open. */
export function useNow(everyMs = 60_000): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), everyMs);
        return () => clearInterval(id);
    }, [everyMs]);
    return now;
}
