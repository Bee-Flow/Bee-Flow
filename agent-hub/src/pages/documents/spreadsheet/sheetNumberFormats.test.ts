import { describe, expect, it } from 'vitest';
import { choiceOf, formatRangeOf } from './sheetNumberFormats';

describe('the range a number format is set on', () => {
    it('whole columns run to the last row, whole rows over every column, a range as it is', () => {
        expect(formatRangeOf({ c1: 2, r1: 0, c2: 3, r2: 49 }, 'columns')).toBe('C1:D2000');
        expect(formatRangeOf({ c1: 0, r1: 4, c2: 25, r2: 5 }, 'rows')).toBe('A5:Z6');
        expect(formatRangeOf({ c1: 1, r1: 1, c2: 1, r2: 1 }, 'cell')).toBe('B2');
        expect(formatRangeOf({ c1: 1, r1: 1, c2: 2, r2: 3 }, 'range')).toBe('B2:C4');
    });

    it('reads a stored format as one of the choices', () => {
        expect([choiceOf(null), choiceOf({ type: 'decimal', decimals: 1 }), choiceOf({ type: 'integer' }), choiceOf({ type: 'date' })]).toEqual(['none', 'number', 'thousands', 'date']);
    });
});
