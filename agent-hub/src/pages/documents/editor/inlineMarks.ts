// The marks inside a line of a presentation (**bold**, `code`), kept out of the
// fields the line is edited in: the field shows the words, the stored line
// keeps its marks. The rules are those of the server's slide renderer
// (server: core/documents/deckBase.js stripInlineMarkdown).

/** Each rule: the marked stretch, with the marker's length on both sides. */
const RULES: Array<[RegExp, number]> = [
    [/\*\*(.+?)\*\*/g, 2],
    [/__(.+?)__/g, 2],
    [/(?<![\w*])\*(?!\*)([^*\n]+?)\*(?![\w*])/g, 1],
    [/(?<!\w)_([^_\n]+?)_(?!\w)/g, 1],
    [/`([^`]+)`/g, 1],
];

/** The places in `raw` that are words, not marks. */
function wordPlaces(raw: string): number[] {
    let places = Array.from({ length: raw.length }, (_, i) => i);
    for (const [rule, size] of RULES) {
        const text = places.map((i) => raw[i]).join('');
        const marks = new Set<number>();
        for (const m of text.matchAll(rule)) {
            const end = m.index + m[0].length;
            for (let n = 0; n < size; n += 1) { marks.add(m.index + n); marks.add(end - 1 - n); }
        }
        if (marks.size) places = places.filter((_, at) => !marks.has(at));
    }
    return places;
}

/** The line as a reader sees it. */
export const plainLine = (raw: string): string => wordPlaces(raw).map((i) => raw[i]).join('');

/** How many characters two lines share, from the start (or, reversed, from the end). */
function shared(a: string, b: string, max: number, at: (s: string, n: number) => string): number {
    let n = 0;
    while (n < max && at(a, n) === at(b, n)) n += 1;
    return n;
}

/**
 * The stored line after its plain text was edited to `next`: only the part that
 * changed is replaced. When the marks no longer fit around it, the line
 * becomes what was typed, without them.
 */
export function editPlainLine(raw: string, next: string): string {
    const places = wordPlaces(raw);
    const plain = places.map((i) => raw[i]).join('');
    if (plain === next) return raw;
    const start = shared(plain, next, Math.min(plain.length, next.length), (s, n) => s[n]);
    const tail = shared(plain, next, Math.min(plain.length, next.length) - start, (s, n) => s[s.length - 1 - n]);
    const last = plain.length - tail;
    // Typed right behind a marked word: inside its marks, like a text editor.
    const from = start < last ? places[start] : (start > 0 ? places[start - 1] + 1 : (places[0] ?? raw.length));
    const to = start < last ? places[last - 1] + 1 : from;
    const edited = raw.slice(0, from) + next.slice(start, next.length - tail) + raw.slice(to);
    return plainLine(edited) === next ? edited : next;
}
