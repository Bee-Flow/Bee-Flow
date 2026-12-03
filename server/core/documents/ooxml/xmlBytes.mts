/**
 * The bytes of an XML part and its text.
 *
 * A part is read in UTF-8 (with or without a byte-order mark) or UTF-16 (little
 * or big endian, by its byte-order mark or its first "<"). The text is only
 * handed out when encoding it again gives the very same bytes: that is what
 * keeps every byte outside an edited span unchanged. A part in another
 * encoding (one that declares windows-1252 and uses it, say) fails that check
 * and is refused with 'unsupported_encoding'; a byte-order mark stays in the
 * text as U+FEFF and is written back.
 *
 * hasDoctypeOrEntity looks for "<!DOCTYPE" and "<!ENTITY" in the raw bytes in
 * each of those encodings, before any XML reader sees the part.
 */
import { officeError } from './errors.mts';
import { extensionOf } from './partNames.mts';

export type TextEncoding = 'utf8' | 'utf16le' | 'utf16be';

const NEEDLES = ['<!DOCTYPE', '<!ENTITY'].flatMap((s) => {
    const le = Buffer.from(s, 'utf16le');
    return [Buffer.from(s, 'utf8'), le, Buffer.from(le).swap16()];
});

export function hasDoctypeOrEntity(bytes: Buffer): boolean {
    return NEEDLES.some((needle) => bytes.includes(needle));
}

export function sniffEncoding(bytes: Buffer): TextEncoding {
    const [a, b] = [bytes[0], bytes[1]];
    if ((a === 0xff && b === 0xfe) || (a === 0x3c && b === 0x00)) return 'utf16le';
    if ((a === 0xfe && b === 0xff) || (a === 0x00 && b === 0x3c)) return 'utf16be';
    return 'utf8';
}

export function encodeText(text: string, encoding: TextEncoding): Buffer {
    if (encoding === 'utf8') return Buffer.from(text, 'utf8');
    const le = Buffer.from(text, 'utf16le');
    return encoding === 'utf16le' ? le : le.swap16();
}

function decodeBytes(bytes: Buffer, encoding: TextEncoding): string {
    if (encoding === 'utf8') return bytes.toString('utf8');
    if (bytes.length % 2 !== 0) return '';
    return encoding === 'utf16le' ? bytes.toString('utf16le') : Buffer.from(bytes).swap16().toString('utf16le');
}

/** The part's text and encoding; throws 'unsupported_encoding' when the text would not give the same bytes back. */
export function decodePart(bytes: Buffer, partName: string): { text: string; encoding: TextEncoding } {
    const encoding = sniffEncoding(bytes);
    const text = decodeBytes(bytes, encoding);
    if (!encodeText(text, encoding).equals(bytes)) throw officeError('unsupported_encoding', partName);
    return { text, encoding };
}

const XML_TYPES = new Set(['application/xml', 'text/xml']);

/** True for a part read as XML: by its content type, or by its extension (.xml, .rels, .vml). */
export function isXmlPart(partName: string, contentType: string | undefined): boolean {
    if (contentType && (contentType.endsWith('+xml') || XML_TYPES.has(contentType))) return true;
    const ext = extensionOf(partName);
    return ext === 'xml' || ext === 'rels' || ext === 'vml';
}
