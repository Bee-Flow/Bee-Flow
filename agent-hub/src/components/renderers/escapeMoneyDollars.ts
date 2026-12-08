/**
 * remark-math pairs any two `$` in a paragraph, so "it costs $5 or $10" would
 * be typeset as a formula. This escapes every `$` that cannot open or close
 * inline math, so the reader sees a plain dollar sign:
 * - a `$` opens inline math only when a non-space follows it;
 * - it closes only when a non-space precedes it and no digit follows it;
 * - a second `$` that could open math (space before, non-space after) ends the
 *   search for a close, so in "costs $5, and $x^2$" only `$x^2$` is math.
 * `$$…$$`, already escaped `\$` and everything after a backslash stay as
 * written. Call it on prose only: code is split off by the caller.
 *
 * A hand-written scan rather than a regex: the input is a model's answer and
 * the scan has to stay cheap on anything it is given. The search for a close
 * stays within MAX_INLINE characters of the `$`, so a pasted price list costs
 * no more than its length times that bound.
 */

/** The longest inline formula looked for; a `$` with no close this near is a dollar sign. */
const MAX_INLINE = 400;

const isSpace = (c: string | undefined) => c === undefined || c === ' ' || c === '\t' || c === '\n' || c === '\r';
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';

/** The index of the `$` that closes inline math opened at `start`, or -1. */
function inlineClose(text: string, start: number): number {
    const stop = Math.min(text.length, start + 1 + MAX_INLINE);
    for (let i = start + 1; i < stop; i += 1) {
        const c = text[i];
        if (c === '\\') {
            i += 1;
        } else if (c === '\n' && text[i + 1] === '\n') {
            return -1; // a blank line ends the paragraph, and the formula with it
        } else if (c === '$') {
            if (!isSpace(text[i - 1]) && !isDigit(text[i + 1])) return i;
            if (isSpace(text[i - 1]) && !isSpace(text[i + 1])) return -1;
        }
    }
    return -1;
}

/** The text written for the `$` at `i`, and the index after it. */
function dollarAt(text: string, i: number): [string, number] {
    if (text[i + 1] === '$') {
        // Display math runs to the next `$$`; one that is still arriving is left as it is.
        const end = text.indexOf('$$', i + 2);
        const stop = end < 0 ? text.length : end + 2;
        return [text.slice(i, stop), stop];
    }
    const end = isSpace(text[i + 1]) ? -1 : inlineClose(text, i);
    if (end < 0) return ['\\$', i + 1];
    return [text.slice(i, end + 1), end + 1];
}

export function escapeMoneyDollars(text: string): string {
    if (!text.includes('$')) return text;
    let out = '';
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === '\\') {
            out += text.slice(i, i + 2);
            i += 2;
        } else if (c === '$') {
            const [piece, next] = dollarAt(text, i);
            out += piece;
            i = next;
        } else {
            out += c;
            i += 1;
        }
    }
    return out;
}
