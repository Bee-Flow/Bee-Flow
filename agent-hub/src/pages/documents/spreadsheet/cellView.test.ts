import { describe, expect, it } from 'vitest';
import { viewOf } from './cellView';

/** What a grid cell shows, with and without a number format. */
describe('viewOf', () => {
    const num = (value: number) => ({ value, error: null, display: String(value) });

    it('without a format a cell shows what it always showed', () => {
        expect(viewOf('=B2/B3', num(0.1655172414))).toEqual({ display: '0.1655172414', numeric: true, negative: false, error: null });
        expect(viewOf(undefined, undefined)).toMatchObject({ display: '' });
        expect(viewOf('hello', { value: 'hello', error: null, display: 'hello' })).toMatchObject({ display: 'hello', numeric: false });
    });

    it('a percentage in a Dutch sheet: 16,55%; the same in an English one: 16.55%', () => {
        expect(viewOf('=B2/B3', num(0.1655172414), { type: 'percent', decimals: 2 }, 'nl').display).toBe('16,55%');
        expect(viewOf('=B2/B3', num(0.1655172414), { type: 'percent', decimals: 2 }, 'en').display).toBe('16.55%');
    });

    it('a negative amount with negativeRed is marked, without it is not', () => {
        const euro = { type: 'currency' as const, currency: 'EUR', decimals: 2 };
        expect(viewOf('-12.5', num(-12.5), { ...euro, negativeRed: true }, 'nl').negative).toBe(true);
        expect(viewOf('-12.5', num(-12.5), euro, 'nl').negative).toBe(false);
        expect(viewOf('-12.5', num(-12.5), euro, 'nl').display.replace(/\s/g, ' ')).toContain('12,50');
    });

    it('a date format shows an ISO date in the sheet locale, right-aligned like a number', () => {
        const v = viewOf('2026-01-31', { value: '2026-01-31', error: null, display: '2026-01-31' }, { type: 'date' }, 'nl');
        expect(v).toMatchObject({ display: '31-01-2026', numeric: true });
    });

    it('without a format, in the reader\'s notation like the Documents preview: a date in their order, their decimal sign', () => {
        expect(viewOf('2026-07-01', { value: '2026-07-01', error: null, display: '2026-07-01' }, null, 'en', 'nl').display).toBe('01-07-2026');
        expect(viewOf('1134.7', num(1134.7), null, 'en', 'nl')).toMatchObject({ display: '1134,7', numeric: true });
        expect(viewOf('=A1*1.21', num(9126.411), null, 'en', 'nl').display).toBe('9126,411');
        expect(viewOf('1134.7', num(1134.7), null, 'en', 'en-GB').display).toBe('1134.7');
        // Text typed as an amount stays as it was typed.
        expect(viewOf('€ 1.134,70', { value: '€ 1.134,70', error: null, display: '€ 1.134,70' }, null, 'nl', 'nl').display).toBe('€ 1.134,70');
    });

    it('an error stays the error, whatever the format', () => {
        expect(viewOf('=1/0', { value: null, error: '#DIV/0!', display: '#DIV/0!' }, { type: 'percent' }, 'nl')).toMatchObject({ display: '#DIV/0!', error: '#DIV/0!' });
    });
});
