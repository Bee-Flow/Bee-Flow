// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { shareEnglishLessons } from './vite.englishCatalogue.mjs';

describe('production English fallback', () => {
    const plugin = shareEnglishLessons();
    const id = import.meta.dirname + '/src/i18n/en-defaults.js';
    it('keeps every generated key and value when it shares the lesson module', () => {
        const source = readFileSync(id, 'utf8');
        const lessons = readFileSync(import.meta.dirname + '/src/i18n/en/learn.generated.mjs', 'utf8');
        const output = plugin.transform(source, id)?.code;
        expect(output).toBeDefined();
        const rows = (text: string) => text.split('\n').filter(line => line.startsWith('    "'));
        const remaining = rows(output!);
        expect(remaining.length).toBeLessThan(rows(source).length);
        expect([...remaining, ...rows(lessons)].sort()).toEqual(rows(source).sort());
        expect(output).toContain("import lessons from './en/learn.generated.mjs'");
        expect(output).toContain('...lessons,');
    });
    it('leaves other files and catalogues without lessons untouched', () => {
        expect(plugin.apply).toBe('build');
        expect(plugin.transform('    "learn.example": "Lesson",', '/other.js')).toBeNull();
        expect(plugin.transform('    "learning.example": "Sample",', id)).toBeNull();
    });
});
