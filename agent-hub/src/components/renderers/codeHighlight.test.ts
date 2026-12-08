import { describe, it, expect } from 'vitest';
import hljs from 'highlight.js/lib/core';
import { escapeHtml, highlightCode, isKnownLanguage } from './codeHighlight';

describe('code highlighting', () => {
    it('registers every grammar once, so auto-detection runs each only once', () => {
        const names = hljs.listLanguages();
        expect(new Set(names).size).toBe(names.length);
        expect(names).toHaveLength(17);
        for (const alias of ['py', 'js', 'ts', 'html', 'sh', 'yml', 'cs', 'rb', 'md', 'shell', 'c']) {
            expect(names).not.toContain(alias);
        }
    });

    it('still knows every short name, tsx and jsx included', () => {
        for (const alias of ['py', 'js', 'jsx', 'ts', 'tsx', 'html', 'sh', 'shell', 'yml', 'cs', 'c', 'rb', 'md']) {
            expect(isKnownLanguage(alias)).toBe(true);
        }
        expect(isKnownLanguage('')).toBe(false);
        expect(isKnownLanguage('no-such-language')).toBe(false);
    });

    it('escapes text it draws plain', () => {
        expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#x27;&amp;&#x27;&lt;/a&gt;');
    });

    it('highlights a known language with its own grammar', () => {
        expect(highlightCode('const a = 1;', 'tsx')).toContain('hljs-keyword');
    });
});
