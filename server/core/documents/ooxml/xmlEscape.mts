/**
 * Escaping text for XML and decoding the character references in raw XML text,
 * with plain string operations (no regular expression runs over file text).
 *
 *   escapeText(s)        for element content: & < > escaped
 *   escapeAttribute(s)   for an attribute value in double or single quotes: & < > " '
 *                        escaped, and tab, newline and carriage return written as
 *                        character references so attribute normalisation keeps them
 *   decodeXmlText(raw)   the predefined entities (&amp; &lt; &gt; &quot; &apos;) and
 *                        numeric references (&#10; &#x1F600;) decoded, and line ends
 *                        normalised (CR LF and lone CR become LF) as an XML reader does
 *
 * Parts with a DOCTYPE are refused before parsing, so no other entity can be
 * declared; decodeXmlText leaves an unknown reference as written.
 * Characters XML 1.0 does not allow (most C0 controls, U+FFFE, U+FFFF, lone
 * surrogates) cannot be written at all, escaped or not; stripInvalidXmlChars
 * removes them from a value before it is escaped.
 */

const TEXT_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const ATTRIBUTE_ESCAPES: Readonly<Record<string, string>> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;',
};
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function escapeWith(value: string, table: Readonly<Record<string, string>>): string {
    let out = '';
    let from = 0;
    for (let i = 0; i < value.length; i += 1) {
        const replacement = table[value[i] as string];
        if (replacement === undefined) continue;
        out += value.slice(from, i) + replacement;
        from = i + 1;
    }
    return from === 0 ? value : out + value.slice(from);
}

/** Text for element content. */
export function escapeText(value: string): string {
    return escapeWith(value, TEXT_ESCAPES);
}

/** Text for an attribute value (safe inside either quote style). */
export function escapeAttribute(value: string): string {
    return escapeWith(value, ATTRIBUTE_ESCAPES);
}

function isXmlChar(code: number): boolean {
    if (code === 0x9 || code === 0xa || code === 0xd) return true;
    if (code < 0x20) return false;
    if (code >= 0xd800 && code <= 0xdfff) return false;
    return code !== 0xfffe && code !== 0xffff;
}

/** The value without the characters XML 1.0 cannot hold (lone surrogates included). */
export function stripInvalidXmlChars(value: string): string {
    let out = '';
    for (const ch of value) {
        const code = ch.codePointAt(0) as number;
        if (code > 0xffff || isXmlChar(code)) out += ch;
    }
    return out;
}

const DECIMAL = '0123456789';
const HEX = '0123456789abcdefABCDEF';

function allOf(digits: string, alphabet: string): boolean {
    for (const ch of digits) if (!alphabet.includes(ch)) return false;
    return digits.length > 0;
}

/** The code point of a numeric reference body ("#10", "#x1F600"), or null. */
function codePointOf(ref: string): number | null {
    const hex = ref.startsWith('#x');
    const digits = ref.slice(hex ? 2 : 1);
    if (!allOf(digits, hex ? HEX : DECIMAL)) return null;
    const n = hex ? Number.parseInt(digits, 16) : Number(digits);
    return Number.isSafeInteger(n) && n <= 0x10ffff ? n : null;
}

function decodeReference(ref: string): string | null {
    if (ref.startsWith('#')) {
        const n = codePointOf(ref);
        return n === null ? null : String.fromCodePoint(n);
    }
    return NAMED[ref] ?? null;
}

/**
 * Decoded character data of a raw slice of element content or of an attribute
 * value (attribute-value whitespace normalisation is applied by the caller that
 * knows it reads an attribute).
 */
export function decodeXmlText(raw: string): string {
    let out = '';
    let i = 0;
    while (i < raw.length) {
        const ch = raw[i] as string;
        if (ch === '&') {
            const semi = raw.indexOf(';', i + 1);
            const decoded = semi > i ? decodeReference(raw.slice(i + 1, semi)) : null;
            if (decoded !== null) {
                out += decoded;
                i = semi + 1;
                continue;
            }
        }
        if (ch === '\r') {
            out += '\n';
            i += raw[i + 1] === '\n' ? 2 : 1;
            continue;
        }
        out += ch;
        i += 1;
    }
    return out;
}
