import { describe, expect, it } from 'vitest';
import { chartAppFormat, chartFormatters } from './measureChartFormat';

// A chart on a measure shown as a change in % reads as a percentage on its axis and in its tooltip,
// never in the currency the chart kept from the measure it showed before; and a chart on measures
// writes its numbers in the person's language.

const COLUMNS = {
    closed_on_month: { kind: 'by' as const, level: 'month' },
    won: { kind: 'measure' as const, name: 'Won revenue' },
    won_pp_change_pct: { kind: 'measure' as const, name: 'Won revenue', show: 'changePct' as const },
};
const EUROS = { currency: 'EUR' };

describe('a chart on measures', () => {
    it('uses the single measure’s currency and precision unless the chart sets its own', () => {
        const appFormat = { language: 'nl', currency: 'USD' };
        const columns = { won: { ...COLUMNS.won, format: { style: 'currency', currency: 'EUR', decimals: 2 } } };
        const input = { appFormat, columns, seriesKeys: ['won'], formatOptions: undefined, unit: null };
        const report = chartFormatters(input);
        expect(report.axis(7900)).toMatch(/€\s?7\.900,00/);
        expect(report.tooltip(7900, 'won', undefined)).toBe(report.axis(7900));
        expect(chartFormatters({ ...input, valueFormat: 'auto' }).axis(7900)).toBe(report.axis(7900));
        expect(chartFormatters({ ...input, columns: undefined, valueFormat: 'auto' }).axis(7900)).toBe('7.900');
        expect(chartFormatters({ ...input, valueFormat: 'number' }).axis(7900)).toBe('7.900');
    });

    it('a change in % reads as a percentage, not in euros', () => {
        const appFormat = chartAppFormat(EUROS, COLUMNS, 'nl');
        const only = chartFormatters({ valueFormat: 'currency', appFormat, formatOptions: undefined, unit: null, columns: COLUMNS, seriesKeys: ['won_pp_change_pct'] });
        expect(only.axis(-0.4)).toBe('-40%');
        expect(only.axis(0.125)).toBe('12,5%');
        expect(only.tooltip(-0.4, 'x', { dataKey: 'won_pp_change_pct' })).toBe('-40%');
        // Beside the value itself the axis keeps the amounts; each tooltip line is written its own way.
        const mixed = chartFormatters({ valueFormat: 'currency', appFormat, formatOptions: undefined, unit: null, columns: COLUMNS, seriesKeys: ['won', 'won_pp_change_pct'] });
        expect(mixed.axis(120000)).toMatch(/€\s?120\.000/);
        expect(mixed.tooltip(0.25, 'x', { dataKey: 'won_pp_change_pct' })).toBe('25%');
        expect(mixed.tooltip(120000, 'x', { dataKey: 'won' })).toMatch(/€\s?120\.000/);
    });

    it('writes its numbers in the person\'s language; a chart on anything else as before', () => {
        const dutch = chartFormatters({ valueFormat: 'number', appFormat: chartAppFormat({ language: 'en' }, COLUMNS, 'nl'), formatOptions: undefined, unit: null, columns: COLUMNS, seriesKeys: ['won'] });
        expect(dutch.axis(212300)).toBe('212.300');
        expect(chartAppFormat({ language: 'en' }, undefined, 'nl')).toEqual({ language: 'en' });
    });
});

describe('a combo chart with a count on its second axis', () => {
    it('the amounts keep the currency, the count beside them reads as a plain number on its axis and in its tooltip', () => {
        const appFormat = chartAppFormat(EUROS, COLUMNS, 'nl');
        const f = chartFormatters({ valueFormat: 'currency', appFormat, formatOptions: undefined, unit: null, columns: undefined, seriesKeys: ['revenue', 'deals'], secondKeys: ['deals'] });
        expect(f.axis(120000)).toMatch(/€\s?120\.000/);
        expect(f.second?.(12000)).toBe('12.000');
        expect(f.tooltip(7, 'Deals', { dataKey: 'deals' })).toBe('7');
        expect(f.tooltip(120000, 'Revenue', { dataKey: 'revenue' })).toMatch(/€\s?120\.000/);
    });

    it('a chart without a second axis, or not in currency, has no second format', () => {
        const appFormat = chartAppFormat(EUROS, COLUMNS, 'nl');
        expect(chartFormatters({ valueFormat: 'currency', appFormat, formatOptions: undefined, unit: null, columns: undefined, seriesKeys: ['a'], secondKeys: [] }).second).toBeUndefined();
        expect(chartFormatters({ valueFormat: 'number', appFormat, formatOptions: undefined, unit: null, columns: undefined, seriesKeys: ['a', 'b'], secondKeys: ['b'] }).second).toBeUndefined();
    });
});
