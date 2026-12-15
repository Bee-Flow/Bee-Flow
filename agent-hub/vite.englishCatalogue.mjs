/**
 * The fallback catalogue and the public demo both include the lessons.
 * Reuse the generated lesson module in production so these strings ship
 * once. Vitest can still load the plain catalogue natively, without Vite.
 */
export function shareEnglishLessons() {
    return {
        name: 'share-english-lessons',
        apply: 'build',
        enforce: 'pre',
        transform(source, id) {
            if (!id.endsWith('/src/i18n/en-defaults.js')) return null;
            // The generator emits one JSON key/value per line. Preserve the
            // position of the first lesson and the order of the other keys.
            const lines = source.split('\n');
            const lesson = line => line.startsWith('    "learn.');
            const first = lines.findIndex(lesson);
            if (first < 0) return null;
            const body = lines.filter(line => !lesson(line));
            body.splice(first, 0, '    ...lessons,');
            return {
                code: "import lessons from './en/learn.generated.mjs';\n" + body.join('\n'),
                map: null,
            };
        },
    };
}
