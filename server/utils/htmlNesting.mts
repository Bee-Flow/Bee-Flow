/**
 * How much there is in a piece of HTML, counted without parsing it.
 *
 * The HTML parsers and the sanitiser take time that grows with the square of
 * the depth, and one thread serves everybody: a body is measured here, in one
 * pass over its tags, before it is handed to them.
 */

/** Elements that never hold others, and those HTML closes by itself: a row of unclosed ones is no depth. */
const FLAT: ReadonlySet<string> = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
    'p', 'li', 'dt', 'dd', 'td', 'th', 'tr', 'thead', 'tbody', 'tfoot', 'colgroup', 'option', 'optgroup', 'rt', 'rp',
]);

/** The element name at `at`, in lower case; '' when no name starts there. */
function nameAt(html: string, at: number): string {
    let end = at;
    while (end < html.length && end - at < 32) {
        const c = html.charCodeAt(end) | 32;
        const digit = html.charCodeAt(end) >= 48 && html.charCodeAt(end) <= 57;
        if (!(c >= 97 && c <= 122) && !(digit && end > at)) break;
        end += 1;
    }
    return html.slice(at, end).toLowerCase();
}

/** The number of opening tags and how deep they go. Counting stops at `maxTags` or `maxDepth`: more is all the same. */
export function measureHtml(html: string, { maxTags = Infinity, maxDepth = Infinity } = {}): { tags: number; depth: number } {
    let tags = 0;
    let open = 0;
    let depth = 0;
    for (let at = html.indexOf('<'); at >= 0 && tags <= maxTags && depth <= maxDepth; at = html.indexOf('<', at + 1)) {
        const closes = html[at + 1] === '/';
        const name = nameAt(html, closes ? at + 2 : at + 1);
        if (!name) continue;
        if (!closes) tags += 1;
        if (FLAT.has(name)) continue;
        open = closes ? Math.max(0, open - 1) : open + 1;
        depth = Math.max(depth, open);
    }
    return { tags, depth };
}
