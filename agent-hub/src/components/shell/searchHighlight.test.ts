// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { highlightSnippet } from './searchHighlight';

describe('highlightSnippet', () => {
    it('keeps markup as plain text with or without a query', () => {
        const text = '<script>alert(1)</script> hello';
        expect(highlightSnippet(text, '')).toEqual([text]);
        expect(highlightSnippet(text, 'hello')).toEqual(['<script>alert(1)</script> ', 'hello', '']);
        expect(highlightSnippet('a <b> tag', '<b>')).toEqual(['a ', '<b>', ' tag']);
    });

    it('preserves casing and matches adjacent hits and punctuation literally', () => {
        expect(highlightSnippet('Foxfox FOX', 'fox')).toEqual(['', 'Fox', '', 'fox', ' ', 'FOX', '']);
        expect(highlightSnippet('cost is 3+4 euro', '3+4')).toEqual(['cost is ', '3+4', ' euro']);
        expect(highlightSnippet('A & B', 'amp')).toEqual(['A & B']);
        expect(highlightSnippet('A & B', '&')).toEqual(['A ', '&', ' B']);
    });

    it('handles null and undefined snippets', () => {
        expect(highlightSnippet(null, 'x')).toEqual(['']);
        expect(highlightSnippet(undefined, '')).toEqual(['']);
    });
});
