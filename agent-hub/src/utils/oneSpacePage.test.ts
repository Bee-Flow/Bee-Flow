// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { plainOneSpaceText } from './oneSpacePage';

describe('plain OneSpace text', () => {
    it('rejects embedded control, zero-width, separator and direction characters', () => {
        for (const [first, last] of [[0, 31], [127, 159], [0x200b, 0x200b], [0x2028, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]]) {
            for (let code = first; code <= last; code++) {
                expect(plainOneSpaceText('a' + String.fromCharCode(code) + 'b', 3)).toBe(false);
            }
        }
    });

    it('blocks schemes, link prefixes and tags regardless of case', () => {
        for (const value of [
            'A1+.-://host', '//host', 'see\u00a0//host', 'WWW.site', '(MAILTO:name)', 'data:text',
            'JavaScript:void', 'java\u017fcript:void', 'blob:id', 'File:path', 'Tel:123',
            '<TAG attr>', '</tag>', '<!>', '<\u212a>', 'left <a and b > right',
        ]) expect(plainOneSpaceText(value, 100), value).toBe(false);
    });

    it('keeps ordinary punctuation, word boundaries and length limits', () => {
        for (const value of [
            'a//b', '3://4', 'metadata: table', 'hotel: open', '_www.', '2data:', 'a < b > c',
            '2 <3>', '<tag', '<\u0130>', 'a\u2027b', 'a\u206ab', 'Résumé 🐝',
        ]) expect(plainOneSpaceText(value, value.length), value).toBe(true);
        expect(plainOneSpaceText('abc', 2)).toBe(false);
        expect(plainOneSpaceText(' ', 2)).toBe(false);
        expect(plainOneSpaceText(123, 3)).toBe(false);
    });
});
