/**
 * The usage figures run beside the web's own functions
 * (agent-hub pages/settings/usage/{format,adoption/format,spend/spendFormat,shell/delta}).
 */

import type { TranslateFn } from '@/core/i18n';
import { loadWebModule } from '@/shared/testing/webModule';

import { currencySym, daysSince, fAgo, formatDateRange, fInt, fMoney, formatDelta, isUnknownModel, pctChange, perDay, sharePct } from './format';

const WEB = 'pages/settings/usage';
const webFormat = loadWebModule<{ currencySym: (c?: string | null) => string; formatDateRange: typeof formatDateRange }>(`${WEB}/format.ts`);
const webAdoption = loadWebModule<{
    fMoney: (c: number | null | undefined, sym?: string) => string;
    fInt: (n: number | null | undefined) => string;
    sharePct: (p: number, t: number) => number;
    fAgo: (ts: string | null | undefined, t: TranslateFn) => string;
    daysSince: (ts: string | null | undefined) => number | null;
}>(`${WEB}/adoption/format.ts`);
const webSpend = loadWebModule<{
    pctChange: (cur: number, prev: number | null | undefined) => number | null;
    perDay: (total: number, days: number | null | undefined, rows: readonly unknown[]) => number;
    isUnknownModel: (m: string | null | undefined) => boolean;
}>(`${WEB}/spend/spendFormat.ts`);
const webDelta = loadWebModule<{ formatDelta: typeof formatDelta }>(`${WEB}/shell/delta.ts`);

const t: TranslateFn = (_key, fallback, params) =>
    fallback.replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? ''));

describe('usage figures agree with the web', () => {
    it('names the currency symbol and formats money', () => {
        for (const code of ['EUR', 'usd', 'GBP', 'CHF', '', null, undefined]) {
            expect(currencySym(code)).toBe(webFormat.currencySym(code));
        }
        for (const cost of [0, null, undefined, 12.3, 0.004, 1234.5678]) {
            expect(fMoney(cost)).toBe(webAdoption.fMoney(cost));
            expect(fMoney(cost, '£')).toBe(webAdoption.fMoney(cost, '£'));
        }
    });

    it('writes a date range', () => {
        const pairs: [string | null, string | null][] = [
            ['2026-10-06T08:00:00.000Z', '2026-11-05T08:00:00.000Z'],
            [null, '2026-11-05T08:00:00.000Z'],
            ['2026-10-06T08:00:00.000Z', null],
            [null, null],
        ];
        for (const [a, b] of pairs) expect(formatDateRange(a, b)).toBe(webFormat.formatDateRange(a, b));
    });

    it('formats counts and shares', () => {
        for (const n of [null, undefined, 0, 7.6, 1234567, Number.NaN]) expect(fInt(n)).toBe(webAdoption.fInt(n));
        for (const [p, total] of [[1, 3], [0, 0], [5, 5], [2, 7]] as const) expect(sharePct(p, total)).toBe(webAdoption.sharePct(p, total));
    });

    it('computes changes and per-day averages', () => {
        for (const [cur, prev] of [[10, 5], [5, 10], [3, 0], [3, null], [3, undefined], [0, 4]] as const) {
            expect(pctChange(cur, prev)).toBe(webSpend.pctChange(cur, prev));
        }
        for (const [total, days, rows] of [[30, 30, []], [30, null, [1, 2, 3]], [5, 0, []], [9, undefined, [1]]] as const) {
            expect(perDay(total, days, rows)).toBe(webSpend.perDay(total, days, rows));
        }
        for (const m of ['', ' ', 'unknown', 'Unknown', null, undefined, 'gpt-5']) expect(isUnknownModel(m)).toBe(webSpend.isUnknownModel(m));
    });

    it('formats a delta', () => {
        for (const unit of ['pct', 'pts', 'abs'] as const) {
            for (const d of [null, undefined, Number.NaN, 0, 0.2, -0.4, 50, -51.4, 3]) {
                expect(formatDelta(d, unit)).toEqual(webDelta.formatDelta(d, unit));
            }
        }
    });

    it('says how long ago', () => {
        const now = Date.now();
        const ago = (days: number) => new Date(now - days * 86_400_000 - 1000).toISOString();
        for (const ts of [null, undefined, '', 'nonsense', ago(0), ago(1), ago(12)]) {
            expect(fAgo(ts, t)).toBe(webAdoption.fAgo(ts, t));
            expect(daysSince(ts)).toBe(webAdoption.daysSince(ts));
        }
    });
});
