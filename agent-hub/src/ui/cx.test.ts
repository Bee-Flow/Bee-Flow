import { describe, expect, it } from 'vitest';
import { cx, FOCUS_RING, TEXT_XS } from './cx';

describe('cx', () => {
    it('joins the class names that are set and skips the rest', () => {
        expect(cx('a', false, null, undefined, '', 'b')).toBe('a b');
    });

    it('draws focus and the smallest text from the tokens, never a fixed colour or a size under 12', () => {
        expect(FOCUS_RING).toContain('var(--ui-focus)');
        expect(TEXT_XS).toContain('var(--ui-text-xs)');
        expect(`${FOCUS_RING} ${TEXT_XS}`).not.toMatch(/#[0-9a-f]{3,8}|text-\[(?:[0-9]|1[01])px\]/i);
    });
});
