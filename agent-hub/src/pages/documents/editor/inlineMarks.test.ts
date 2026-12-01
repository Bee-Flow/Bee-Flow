import { describe, expect, it } from 'vitest';
import { editPlainLine, plainLine } from './inlineMarks';

describe('a line of a presentation without its marks', () => {
    it('shows the words', () => {
        expect(plainLine('**Faster**: from *ten* to `two` days, in snake_case')).toBe('Faster: from ten to two days, in snake_case');
        expect(plainLine('2 * 3 = 6')).toBe('2 * 3 = 6');
    });

    it('keeps the marks around what is typed', () => {
        expect(editPlainLine('**Faster**: ten days', 'Faster: two days')).toBe('**Faster**: two days');
        expect(editPlainLine('**Faster**: ten days', 'Faster: ten days!')).toBe('**Faster**: ten days!');
        expect(editPlainLine('**Faster** now', 'Fastest now')).toBe('**Fastest** now');
        expect(editPlainLine('plain', 'plain text')).toBe('plain text');
        expect(editPlainLine('', 'a')).toBe('a');
    });

    it('lets the marks go when the edit no longer fits them', () => {
        expect(editPlainLine('a **b** c', 'a')).toBe('a');
        expect(editPlainLine('**Faster** now', '')).toBe('');
        expect(plainLine(editPlainLine('a **bold** b', 'a boX b'))).toBe('a boX b');
    });

    it('is safe with letters outside the basic plane', () => {
        expect(editPlainLine('🙂 **ok**', '🙂 ok!')).toBe('🙂 **ok!**');
    });
});
