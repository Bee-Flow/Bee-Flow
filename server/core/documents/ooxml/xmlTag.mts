/**
 * The attributes of one start tag with their source spans, read by a character
 * scan of the tag's own text. Only runs on a tag the XML tokenizer has already
 * accepted as well-formed, so it only has to find where things are: names,
 * the "=", and the quoted values (a value cannot hold its own quote character).
 */

interface TagSpan {
    start: number;
    end: number;
}

export interface RawAttribute {
    name: string;
    /** name="value", quotes included. */
    span: TagSpan;
    /** The raw value between the quotes. */
    valueSpan: TagSpan;
    quote: '"' | "'";
}

function isSpace(ch: string | undefined): boolean {
    return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function skipSpace(source: string, at: number, end: number): number {
    let i = at;
    while (i < end && isSpace(source[i])) i += 1;
    return i;
}

/** The end of a name starting at `at`. */
function nameEnd(source: string, at: number, end: number): number {
    let i = at;
    while (i < end) {
        const ch = source[i];
        if (isSpace(ch) || ch === '=' || ch === '/' || ch === '>') break;
        i += 1;
    }
    return i;
}

/** One attribute starting at `at`, or null at the end of the tag. */
function readAttribute(source: string, at: number, end: number): RawAttribute | null {
    const ch = source[at];
    if (at >= end || ch === '/' || ch === '>') return null;
    const stop = nameEnd(source, at, end);
    const eq = skipSpace(source, stop, end);
    const open = skipSpace(source, eq + 1, end);
    const quote = source[open] === "'" ? "'" : '"';
    const close = source.indexOf(quote, open + 1);
    if (stop === at || source[eq] !== '=' || close < 0 || close >= end) return null;
    return { name: source.slice(at, stop), span: { start: at, end: close + 1 }, valueSpan: { start: open + 1, end: close }, quote };
}

/** The attributes of the start tag at `tag` (from "<" to ">"), in source order. */
export function scanStartTag(source: string, tag: TagSpan): RawAttribute[] {
    const out: RawAttribute[] = [];
    let i = nameEnd(source, tag.start + 1, tag.end);
    for (;;) {
        i = skipSpace(source, i, tag.end);
        const attribute = readAttribute(source, i, tag.end);
        if (!attribute) return out;
        out.push(attribute);
        i = attribute.span.end;
    }
}
