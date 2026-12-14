import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { measureColumnLabel, percentCellText, withMeasureColumns } from './periodCell';

// A table or grid on a measure: its headers read as the answer names its columns, and a change in %
// reads as a percentage, never with the measure's currency.

const t = ((key: string | undefined, fallback?: unknown, params?: Record<string, unknown>) => String(fallback ?? key ?? '').replace(/\{(\w+)\}/g, (_m, k: string) => String(params?.[k] ?? ''))) as TranslateFn;

const INFO = {
    closed_on_month: { kind: 'by' as const, level: 'month', name: 'Closed' },
    won: { kind: 'measure' as const, name: 'Won revenue' },
    won_pp_change_pct: { kind: 'measure' as const, name: 'Won revenue', show: 'changePct' as const },
};

describe('the columns of a measure answer', () => {
    it('inherits a saved currency for an unformatted measure and respects an explicit format', () => {
        const format = { style: 'currency', currency: 'GBP', decimals: 2 };
        const info = { won: { ...INFO.won, format } };
        const cols = withMeasureColumns([{ key: 'won' }, { key: 'won', format: 'number' }], info, t);
        expect(cols[0]).toMatchObject({ format: 'currency', measureFormat: format });
        expect(cols[1]).toEqual({ key: 'won', label: 'Won revenue', format: 'number' });
    });

    it('are headed by the field per its level and by the measure, never by their keys', () => {
        const cols = withMeasureColumns([{ key: 'closed_on_month', label: 'closed_on_month' }, { key: 'won' }, { key: 'won_pp_change_pct', label: 'Growth' }, { key: 'other', label: 'other' }], INFO, t);
        expect(cols.map((c) => c.label)).toEqual(['Closed per month', 'Won revenue', 'Growth', 'other']);
        expect(cols[0].periodLevel).toBe('month');
        expect(cols[2].measurePercent).toBe(true);
        expect(measureColumnLabel(INFO.won_pp_change_pct, t)).toBe('Won revenue · The change in %');
        // Without a description the list is handed back as it is.
        const plain = [{ key: 'a' }];
        expect(withMeasureColumns(plain, undefined, t)).toBe(plain);
    });

    it('a change in % reads as a percentage, whatever number format the column has', () => {
        expect(percentCellText(0.25, 'currency', true, 'nl-NL')).toBe('25%');
        expect(percentCellText(-0.034, undefined, true, 'en-US')).toBe('-3.4%');
        expect(percentCellText(0.25, 'currency', false, 'nl-NL')).toBeNull();
        expect(percentCellText(0.25, 'badge', true, 'nl-NL')).toBeNull();
    });
});
