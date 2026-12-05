/**
 * The small figures the Overview, Adoption, Spend and Quality tabs share:
 * money in the subscription's currency, whole counts, shares, the change
 * against the previous period and "how long ago". Ported from agent-hub
 * `pages/settings/usage/{format,adoption/format,spend/spendFormat,shell/delta}`;
 * `format.lockstep.test.ts` runs the web's own functions beside these.
 */

import { currentLocale, type TranslateFn } from '@/core/i18n';

/** Symbol for an ISO currency code (usage/format.ts currencySym). */
export function currencySym(code?: string | null): string {
    const known: Partial<Record<string, string>> = { EUR: '€', USD: '$', GBP: '£' };
    return known[String(code || 'EUR').toUpperCase()] || code || '€';
}

/** `€ 12.30` style: two decimals with the symbol (adoption/format.ts fMoney). */
export function fMoney(cost: number | null | undefined, sym = '€'): string {
    return `${sym}${(cost || 0).toFixed(2)}`;
}

/** A whole count with the locale's group separator; null reads "—". */
export function fInt(n: number | null | undefined): string {
    if (n == null || !Number.isFinite(Number(n))) return '—';
    return new Intl.NumberFormat().format(Math.round(Number(n)));
}

/** A share of a total as a whole percentage (0 when the total is 0). */
export function sharePct(part: number, total: number): number {
    if (!total) return 0;
    return Math.round((part / total) * 100);
}

/** Percentage change from `prev` to `cur`; null without a positive previous figure. */
export function pctChange(cur: number, prev: number | null | undefined): number | null {
    if (prev == null || !(prev > 0)) return null;
    return ((cur - prev) / prev) * 100;
}

/** A per-day average over the period; the row count stands in for the "all" preset. */
export function perDay(total: number, days: number | null | undefined, rows: readonly unknown[]): number {
    const n = days ?? rows.length;
    return n > 0 ? total / n : 0;
}

/** A model row without a usable name: it cannot be priced and is listed as "unknown". */
export function isUnknownModel(model: string | null | undefined): boolean {
    const m = String(model ?? '').trim().toLowerCase();
    return m === '' || m === 'unknown';
}

export type DeltaUnit = 'pct' | 'pts' | 'abs';
export type DeltaDirection = 'up' | 'down' | 'same';

export interface FormattedDelta {
    direction: DeltaDirection;
    text: string;
}

export interface DeltaLabels {
    same: string;
    pts: string;
}

/** "↓ 51%", "↑ 50 pts", "↑ 3" or "same"; null without a previous figure to compare with. */
export function formatDelta(
    delta: number | null | undefined,
    unit: DeltaUnit,
    labels: DeltaLabels = { same: 'same', pts: 'pts' },
): FormattedDelta | null {
    if (delta == null || !Number.isFinite(delta)) return null;
    const magnitude = Math.round(Math.abs(delta));
    if (magnitude === 0) return { direction: 'same', text: labels.same };
    const direction: DeltaDirection = delta > 0 ? 'up' : 'down';
    const arrow = direction === 'up' ? '↑' : '↓';
    const suffix = unit === 'pct' ? '%' : unit === 'pts' ? ` ${labels.pts}` : '';
    return { direction, text: `${arrow} ${magnitude}${suffix}` };
}

const DAY = 86_400_000;

/** Days since a timestamp, or null. */
export function daysSince(ts: string | null | undefined): number | null {
    if (!ts) return null;
    const then = new Date(ts).getTime();
    return Number.isFinite(then) ? Math.floor((Date.now() - then) / DAY) : null;
}

/** "today" / "yesterday" / "5 d ago" / "never" for a last-seen timestamp. */
export function fAgo(ts: string | null | undefined, t: TranslateFn): string {
    if (!ts) return t('adoption.ago_never', 'never');
    const days = daysSince(ts);
    if (days === null) return '—';
    if (days <= 0) return t('adoption.ago_today', 'today');
    if (days === 1) return t('adoption.ago_yesterday', 'yesterday');
    return t('adoption.ago_days', '{n} d ago', { n: days });
}

/** "5 Jun – 5 Jul 2026" style range from two ISO timestamps; empty without both. */
export function formatDateRange(startIso?: string | null, endIso?: string | null): string {
    const a = startIso ? new Date(startIso) : null;
    const b = endIso ? new Date(endIso) : null;
    if (!a || !b || Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return '';
    const locale = currentLocale();
    const fmt = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short', year: 'numeric' });
    return `${fmt.format(a)} – ${fmt.format(b)}`;
}

/** The moment a reveal was recorded, for the banner. */
export function formatRevealTime(ms: number | null): string {
    if (!ms) return '';
    return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
