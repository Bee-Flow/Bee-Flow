/**
 * CSS from the AI, made unable to fetch anything: what a `<style>` element or a `style` attribute of a show_visual
 * frame may keep (./visualHtml.mts).
 *
 * The frame's own Content-Security-Policy already blocks every request (img-src data:, font-src data:, no style
 * sources); this is the second wall, so a stored visual holds no address of another host either.
 *
 *   url(...)          kept only for a data: image (png, jpeg, gif, webp, svg+xml) or a `#fragment`; else `none`
 *   @import, @namespace, @charset   dropped up to their `;`
 *   image-set(), image(), cross-fade(), element(), paint(), attr(), expression()   replaced by `none`
 *   a backslash outside a string    the whole text is dropped (an escape can spell any of the above)
 *   comments          removed
 *
 * String scanning only, linear in the length: no regular expression runs over the model's text.
 */

const FETCHING_FUNCTIONS = new Set(['image-set', '-webkit-image-set', 'image', 'cross-fade', '-webkit-cross-fade', 'element', '-moz-element', 'paint', 'attr', 'expression']);
const URL_FUNCTIONS = new Set(['url', 'src']);
const DROPPED_AT_RULES = new Set(['import', 'namespace', 'charset']);
const DATA_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];

export interface CleanCss {
    css: string;
    /** What was taken out, as short labels for the note to the model ("external url", "@import"). */
    dropped: string[];
}

function isIdentChar(ch: string): boolean {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch === '-' || ch === '_';
}

/** The index just past the string that starts at `i` (a quote), or the end. */
function stringEnd(css: string, i: number): number {
    const quote = css[i];
    let j = i + 1;
    while (j < css.length && css[j] !== quote && css[j] !== '\n') j += css[j] === '\\' ? 2 : 1;
    return Math.min(j + 1, css.length);
}

/** The index of the `)` that closes the `(` at `open`, skipping strings and nested parentheses; the end when none. */
function closingParen(css: string, open: number): number {
    let depth = 0;
    for (let j = open; j < css.length; j++) {
        const ch = css[j];
        if (ch === '"' || ch === '\'') { j = stringEnd(css, j) - 1; continue; }
        if (ch === '(') depth++;
        else if (ch === ')' && --depth === 0) return j;
    }
    return css.length;
}

/** A data: image with nothing but base64 (or a percent-encoded SVG) after the comma. */
export function isDataImageUrl(value: string): boolean {
    const v = value.trim();
    if (!v.toLowerCase().startsWith('data:')) return false;
    const comma = v.indexOf(',');
    if (comma < 0) return false;
    const head = v.slice(5, comma).toLowerCase();
    return DATA_IMAGE_TYPES.some((type) => head === type || head === `${type};base64` || head === `${type};charset=utf-8`);
}

function unquote(raw: string): string {
    const v = raw.trim();
    const first = v[0];
    return (first === '"' || first === '\'') && v.endsWith(first) && v.length >= 2 ? v.slice(1, -1) : v;
}

/** The value of `url(...)`: kept as a quoted url() when harmless, else `none`. */
function urlReplacement(argument: string, dropped: string[]): string {
    const value = unquote(argument);
    if (value.startsWith('#') || isDataImageUrl(value)) {
        if (!value.includes('"') && !value.includes('\n')) return `url("${value}")`;
    }
    dropped.push('external url() in CSS');
    return 'none';
}

/** Scans past the comment starting at `i`; the index after it. */
function commentEnd(css: string, i: number): number {
    const end = css.indexOf('*/', i + 2);
    return end < 0 ? css.length : end + 2;
}

/** The index after the `;` (outside strings) that ends an at-rule, or the end. */
function statementEnd(css: string, i: number): number {
    for (let j = i; j < css.length; j++) {
        if (css[j] === '"' || css[j] === '\'') { j = stringEnd(css, j) - 1; continue; }
        if (css[j] === ';') return j + 1;
        if (css[j] === '{') return closingBrace(css, j);
    }
    return css.length;
}

function closingBrace(css: string, open: number): number {
    let depth = 0;
    for (let j = open; j < css.length; j++) {
        if (css[j] === '{') depth++;
        else if (css[j] === '}' && --depth === 0) return j + 1;
    }
    return css.length;
}

/** An identifier at `i`, and what it becomes (a function call may be replaced whole). */
function identifierAt(css: string, i: number, dropped: string[]): { text: string; next: number } {
    let j = i;
    while (j < css.length && isIdentChar(css[j])) j++;
    const name = css.slice(i, j);
    if (css[j] !== '(') return { text: name, next: j };
    const lower = name.toLowerCase();
    const close = closingParen(css, j);
    if (URL_FUNCTIONS.has(lower)) return { text: urlReplacement(css.slice(j + 1, close), dropped), next: close + 1 };
    if (FETCHING_FUNCTIONS.has(lower)) {
        dropped.push(`${lower}() in CSS`);
        return { text: 'none', next: close + 1 };
    }
    return { text: name, next: j };
}

/** CSS (a stylesheet or a declaration list) without anything that could load from elsewhere. */
export function sanitizeVisualCss(css: string): CleanCss {
    const dropped: string[] = [];
    let out = '';
    let i = 0;
    while (i < css.length) {
        const ch = css[i];
        if (ch === '\\') return { css: '', dropped: ['CSS with an escape'] };
        if (ch === '/' && css[i + 1] === '*') { i = commentEnd(css, i); continue; }
        if (ch === '"' || ch === '\'') {
            const end = stringEnd(css, i);
            out += css.slice(i, end);
            i = end;
            continue;
        }
        if (ch === '@') {
            let j = i + 1;
            while (j < css.length && isIdentChar(css[j])) j++;
            const rule = css.slice(i + 1, j).toLowerCase();
            if (DROPPED_AT_RULES.has(rule)) {
                dropped.push(`@${rule}`);
                i = statementEnd(css, j);
                continue;
            }
            out += css.slice(i, j);
            i = j;
            continue;
        }
        if (isIdentChar(ch)) {
            const ident = identifierAt(css, i, dropped);
            out += ident.text;
            i = ident.next;
            continue;
        }
        out += ch;
        i++;
    }
    return { css: out, dropped };
}
