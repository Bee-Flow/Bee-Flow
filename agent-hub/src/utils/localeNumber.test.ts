import { describe, expect, it } from 'vitest';

import { numberDraft, numberExample, readNumber } from './localeNumber';

describe('readNumber', () => {
    it('reads a Dutch decimal comma as a decimal, never as ten times the number', () => {
        expect(readNumber('12,5', 'nl')).toEqual({ ok: true, value: 12.5 });
        expect(readNumber('1.250,75', 'nl')).toEqual({ ok: true, value: 1250.75 });
        expect(readNumber('1.250.000', 'nl')).toEqual({ ok: true, value: 1250000 });
        expect(readNumber('-0,5', 'nl')).toEqual({ ok: true, value: -0.5 });
        expect(readNumber(' 12 500,5 ', 'nl')).toEqual({ ok: true, value: 12500.5 });
    });

    it('in Dutch reads a point as a decimal point when it can be nothing else, and 1.250 the Dutch way', () => {
        expect(readNumber('12.5', 'nl')).toEqual({ ok: true, value: 12.5 });
        expect(readNumber('0.5', 'nl')).toEqual({ ok: true, value: 0.5 });
        expect(readNumber('.5', 'nl')).toEqual({ ok: true, value: 0.5 });
        expect(readNumber('1.2345', 'nl')).toEqual({ ok: true, value: 1.2345 });
        expect(readNumber('-12.75', 'nl')).toEqual({ ok: true, value: -12.75 });
        expect(readNumber('1.250', 'nl')).toEqual({ ok: true, value: 1250 });
    });

    it('in English the mirror: a lone comma with other than three digits after it is a decimal comma', () => {
        expect(readNumber('12.5', 'en')).toEqual({ ok: true, value: 12.5 });
        expect(readNumber('1,250.75', 'en')).toEqual({ ok: true, value: 1250.75 });
        expect(readNumber('12,5', 'en')).toEqual({ ok: true, value: 12.5 });
        expect(readNumber('1,250', 'en')).toEqual({ ok: true, value: 1250 });
    });

    it('refuses only what cannot be read: another language\'s signs throughout, no number at all', () => {
        expect(readNumber('1,250.5', 'nl')).toEqual({ ok: false, problem: 'other_signs' });
        expect(readNumber('1.250,5', 'en')).toEqual({ ok: false, problem: 'other_signs' });
        expect(readNumber('twaalf', 'nl')).toEqual({ ok: false, problem: 'not_number' });
        expect(readNumber('1,2,3', 'nl')).toEqual({ ok: false, problem: 'not_number' });
        expect(readNumber('12.', 'nl')).toEqual({ ok: false, problem: 'not_number' });
    });

    it('refuses decimals where only whole numbers go, and a whole number too long to keep exactly', () => {
        expect(readNumber('12,5', 'nl', { integer: true })).toEqual({ ok: false, problem: 'not_whole' });
        expect(readNumber(12.5, 'nl', { integer: true })).toEqual({ ok: false, problem: 'not_whole' });
        expect(readNumber('12', 'nl', { integer: true })).toEqual({ ok: true, value: 12 });
        expect(readNumber('99999999999999999999', 'nl')).toEqual({ ok: false, problem: 'too_long' });
        expect(readNumber('1000000000000000000000', 'nl')).toEqual({ ok: true, value: 1e21 });
    });

    it('an empty text is no value', () => {
        expect(readNumber('', 'nl')).toEqual({ ok: true, value: null });
        expect(readNumber(null, 'nl')).toEqual({ ok: true, value: null });
    });
});

describe('numberDraft and numberExample', () => {
    it('show a stored number the way the person types it, without an exponent, and read it back as itself', () => {
        expect(numberDraft(1250.75, 'nl')).toBe('1250,75');
        expect(numberDraft(1250.75, 'en')).toBe('1250.75');
        expect(numberDraft(null, 'nl')).toBe('');
        expect(numberDraft(1e-7, 'nl')).toBe('0,0000001');
        expect(numberDraft(1e21, 'en')).toBe('1000000000000000000000');
        for (const n of [0.125, 1e-7, 1e21, -0.5, 123456789.12345679]) {
            expect(readNumber(numberDraft(n, 'nl'), 'nl')).toEqual({ ok: true, value: n });
        }
        expect(numberExample('nl')).toBe('1.234,5');
    });
});
