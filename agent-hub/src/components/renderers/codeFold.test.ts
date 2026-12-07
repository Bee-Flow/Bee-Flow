import { describe, it, expect } from 'vitest';
import { codeFold, codeLineCount, isFoldable, FOLD_AT_LINES, VISIBLE_LINES } from './codeFold';

describe('codeFold', () => {
    it.each([
        // lines, live, userExpanded, expected
        [10, false, false, 'growing'],
        [25, true, false, 'growing'],
        [25, false, false, 'growing'],
        [26, true, false, 'streaming-tail'],
        [26, false, false, 'folded'],
        [140, false, false, 'folded'],
        [140, true, true, 'expanded'],
        [140, false, true, 'expanded'],
        // A short block ignores a stale "expanded": there is nothing to fold.
        [10, false, true, 'growing'],
    ] as const)('%i lines, live=%s, expanded=%s → %s', (lines, live, userExpanded, expected) => {
        expect(codeFold({ lines, live, userExpanded })).toBe(expected);
    });

    it('folds from the same length on the phone, with a smaller window', () => {
        expect(codeFold({ lines: 26, live: false, userExpanded: false, visibleLines: 12 })).toBe('folded');
        expect(codeFold({ lines: 25, live: false, userExpanded: false, visibleLines: 12 })).toBe('growing');
    });

    it('never offers a fold that hides fewer than six lines', () => {
        expect(isFoldable(FOLD_AT_LINES + 1)).toBe(true);
        expect(FOLD_AT_LINES + 1 - VISIBLE_LINES).toBeGreaterThanOrEqual(6);
        expect(isFoldable(30, 26)).toBe(false);
        expect(isFoldable(32, 26)).toBe(true);
    });

    it('counts lines without the newline that ends a fence', () => {
        expect(codeLineCount('a')).toBe(1);
        expect(codeLineCount('a\nb\n')).toBe(2);
        expect(codeLineCount('a\n\nb')).toBe(3);
    });
});
