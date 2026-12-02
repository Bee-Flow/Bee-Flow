/**
 * The text layer of a PDF page as boxes, and where a value sits in it. Pure.
 *
 *   itemBox(transform, width, toViewport, pageW, pageH)
 *       the box a pdf.js text item covers on the displayed page, as fractions (x0, y0, x1, y1)
 *       from the top left: its advance along the baseline, from a little below the baseline
 *       (descenders) to a little above the font size (accents), rotation included.
 *   pageTextOf(items)
 *       the page's text as one string (items joined by a space, or a line break after an item
 *       that ends a line), with the item every character came from.
 *   locate(text, value)
 *       every occurrence of a value as the list of items it touches. Plain string search, no
 *       regular expression: first case-insensitive with whitespace runs folded and a word
 *       boundary on both sides; when that finds nothing, letters and digits only (a value split
 *       over items, "NL91 ABNA" drawn as "NL91" + "ABNA", or with odd spacing).
 *   boxesOf(items, indexes)
 *       the boxes of those items, one per line (items on one line merged).
 *   textsNear(box, items)
 *       the texts printed around a box (for a signature label next to a picture).
 */

/** x0, y0, x1, y1 as fractions of the page, from the top left. */
export type Box = [number, number, number, number];

export interface TextItem {
    s: string;
    box: Box;
    /** The item ends a line. */
    eol?: boolean;
}

export interface PageText {
    raw: string;
    /** The item index of every character of `raw`; -1 for the separators between items. */
    owner: number[];
}

/** How far below the baseline and above it a line of text reaches, in font sizes. */
const DESCENT = 0.3;
const ASCENT = 1.0;

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

/** The box of one text item, or null for an item without size. */
export function itemBox(
    transform: readonly number[],
    width: number,
    toViewport: (x: number, y: number) => [number, number],
    pageW: number,
    pageH: number,
): Box | null {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = transform;
    const lenX = Math.hypot(a, b);
    const size = Math.hypot(c, d);
    if (!(lenX > 0) || !(size > 0) || !(width > 0) || !(pageW > 0) || !(pageH > 0)) return null;
    const ux = a / lenX;
    const uy = b / lenX;
    const vx = c / size;
    const vy = d / size;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const along of [0, width]) {
        for (const up of [-DESCENT * size, ASCENT * size]) {
            const [px, py] = toViewport(e + along * ux + up * vx, f + along * uy + up * vy);
            x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
        }
    }
    return [clamp01(x0 / pageW), clamp01(y0 / pageH), clamp01(x1 / pageW), clamp01(y1 / pageH)];
}

/** The page's text with the item of every character. */
export function pageTextOf(items: readonly TextItem[]): PageText {
    let raw = '';
    const owner: number[] = [];
    items.forEach((item, i) => {
        for (let k = 0; k < item.s.length; k += 1) owner.push(i);
        raw += item.s;
        const sep = item.eol ? '\n' : ' ';
        raw += sep;
        owner.push(-1);
    });
    return { raw, owner };
}

const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
/** A letter in any script: it has a case, or it is a digit. Scripts without case count as word characters through their code point. */
export function isWordChar(ch: string | undefined): boolean {
    if (!ch) return false;
    if (isDigit(ch) || ch.toLowerCase() !== ch.toUpperCase()) return true;
    const code = ch.codePointAt(0) ?? 0;
    return code > 0x2e7f && !(code >= 0x3000 && code <= 0x303f) && !(code >= 0xff00 && code <= 0xff0f);
}
const isSpace = (ch: string): boolean => ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r' || ch === ' ' || ch === ' ' || ch === ' ';
const lower = (ch: string): string => {
    const l = ch.toLowerCase();
    return l.length === ch.length ? l : ch;
};

interface Folded { text: string; from: number[] }

/** Lower case with whitespace runs folded to one space; `from` maps back into the source. */
function foldSpaces(source: string): Folded {
    let text = '';
    const from: number[] = [];
    let lastSpace = true;
    for (let i = 0; i < source.length; i += 1) {
        const ch = source[i] as string;
        if (isSpace(ch)) {
            if (!lastSpace) { text += ' '; from.push(i); }
            lastSpace = true;
            continue;
        }
        text += lower(ch);
        from.push(i);
        lastSpace = false;
    }
    if (text.endsWith(' ')) { text = text.slice(0, -1); from.pop(); }
    return { text, from };
}

/** Letters and digits only, lower case. */
function wordCharsOnly(source: string): Folded {
    let text = '';
    const from: number[] = [];
    for (let i = 0; i < source.length; i += 1) {
        const ch = source[i] as string;
        if (!isWordChar(ch)) continue;
        text += lower(ch);
        from.push(i);
    }
    return { text, from };
}

/** Raw offsets [start, end) of every occurrence of `needle` in `hay`, optionally only on word boundaries. */
function occurrences(hay: Folded, needle: string, wordBounded: boolean): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    if (!needle) return out;
    let at = hay.text.indexOf(needle);
    while (at >= 0) {
        const end = at + needle.length;
        const okLeft = !wordBounded || !isWordChar(hay.text[at - 1]) || !isWordChar(needle[0]);
        const okRight = !wordBounded || !isWordChar(hay.text[end]) || !isWordChar(needle[needle.length - 1]);
        if (okLeft && okRight) out.push([hay.from[at] as number, (hay.from[end - 1] as number) + 1]);
        at = hay.text.indexOf(needle, at + 1);
    }
    return out;
}

/** Shortest value (in letters and digits) the loose search looks for: shorter ones match inside other words. */
const LOOSE_MIN = 4;

/** The two folded forms of a page's text, made once per page. */
const folds = new WeakMap<PageText, { spaced: Folded; loose: Folded }>();
function foldsOf(text: PageText): { spaced: Folded; loose: Folded } {
    let f = folds.get(text);
    if (!f) {
        f = { spaced: foldSpaces(text.raw), loose: wordCharsOnly(text.raw) };
        folds.set(text, f);
    }
    return f;
}

/** The items each occurrence of `value` touches; empty when the value is not on the page. */
export function locate(text: PageText, value: string): number[][] {
    const page = foldsOf(text);
    const needle = foldSpaces(value).text;
    let spans = occurrences(page.spaced, needle, true);
    if (spans.length === 0) {
        const loose = wordCharsOnly(value).text;
        if (loose.length >= LOOSE_MIN) spans = occurrences(page.loose, loose, false);
    }
    return spans.map(([start, end]) => itemsIn(text, start, end)).filter((list) => list.length > 0);
}

/** The items of the characters [start, end) of the page text. */
export function itemsIn(text: PageText, start: number, end: number): number[] {
    const seen = new Set<number>();
    for (let i = Math.max(0, start); i < Math.min(end, text.owner.length); i += 1) {
        const owner = text.owner[i] as number;
        if (owner >= 0) seen.add(owner);
    }
    return [...seen].sort((x, y) => x - y);
}

const union = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
/** Two boxes share a line when they overlap for at least half of the lower one's height. */
function sameLine(a: Box, b: Box): boolean {
    const overlap = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return overlap > 0.5 * Math.min(a[3] - a[1], b[3] - b[1]);
}

/** The boxes of these items, items on one line merged into one box. */
export function boxesOf(items: readonly TextItem[], indexes: readonly number[]): Box[] {
    const lines: Box[] = [];
    for (const i of indexes) {
        const box = items[i]?.box;
        if (!box) continue;
        const k = lines.findIndex((line) => sameLine(line, box));
        if (k >= 0) lines[k] = union(lines[k] as Box, box);
        else lines.push(box);
    }
    return lines;
}

/** The texts printed around a picture: a band of 1.5 times its height above and below it, half its width beside it. */
export function textsNear(box: Box, items: readonly TextItem[]): string[] {
    const h = box[3] - box[1];
    const w = box[2] - box[0];
    const dy = Math.max(1.5 * h, 0.03);
    const dx = Math.max(0.5 * w, 0.03);
    const area: Box = [box[0] - dx, box[1] - dy, box[2] + dx, box[3] + dy];
    return items.filter((t) => t.s.trim() && t.box[0] < area[2] && t.box[2] > area[0] && t.box[1] < area[3] && t.box[3] > area[1]).map((t) => t.s);
}
