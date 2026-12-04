/**
 * The new text of replace_text (./pdfText.mts) in a font: the file's own font when it is seen drawing every
 * character (a subset font holds only those; a font the reader supplies has its whole encoding), else the standard
 * font closest to it.
 */
import type { PdfDocument } from './pdfMeta.mts';
import { fail, isGlyph, type At, type Detail, type FontInfo, type PageModel, type PdfFont, type PDFFont, type Written } from './pdfTextModel.mts';

export interface Proof { code: number; bytes: Buffer; width: number }

/** Per font (by reference): the characters its glyphs are seen drawing, with their code and width. */
export function proofOf(models: Iterable<PageModel>): Map<string, Map<string, Proof>> {
    const out = new Map<string, Map<string, Proof>>();
    for (const model of models) {
        for (const obj of model.objects) {
            const d = obj.detail;
            if (!d?.fontKey) continue;
            const map = out.get(d.fontKey) ?? new Map<string, Proof>();
            out.set(d.fontKey, map);
            if (d.font.info?.simple && !d.font.info.embedded) addEncoding(map, d.font);
            for (const g of d.items) if (isGlyph(g) && [...g.text].length === 1 && !map.has(g.text)) map.set(g.text, { code: g.code, bytes: g.bytes, width: d.font.glyph(g.code).width });
        }
    }
    return out;
}

/** A font the reader supplies (not in the file) has every character of its encoding. */
function addEncoding(map: Map<string, Proof>, font: PdfFont): void {
    for (let code = 32; code < 256; code += 1) {
        const g = font.glyph(code);
        if (g.text.length === 1 && g.width > 0 && !map.has(g.text)) map.set(g.text, { code, bytes: Buffer.from([code]), width: g.width });
    }
}


const advance = (d: Detail, width: number, space: boolean): number => (width * d.size + d.tc + (space ? d.tw : 0)) * d.th;

/** The new text in the hit's own font, when every character is a glyph it is seen drawing. */
export function inOwnFont(d: Detail, text: string, proof: Map<string, Proof> | undefined): Written | null {
    const parts: Proof[] = [];
    for (const ch of text) {
        const p = proof?.get(ch);
        if (!p) return null;
        parts.push(p);
    }
    const width = parts.reduce((w, p) => w + advance(d, p.width, p.bytes.length === 1 && p.code === 32), 0);
    return { hex: `<${Buffer.concat(parts.map((p) => p.bytes)).toString('hex')}>`, width, std: null, family: null };
}

type StyleInfo = Pick<FontInfo, 'baseFont' | 'flags' | 'weight' | 'italicAngle'>;

function familyOf(name: string, flags: number): 'Courier' | 'Times' | 'Helvetica' {
    if (/courier|mono|consol|menlo/.test(name) || (flags & 1) === 1) return 'Courier';
    if (/sans/.test(name)) return 'Helvetica';
    return /times|serif|georgia|garamond|cambria|palatino|minion|baskerville|caslon|book/.test(name) || (flags & 2) === 2 ? 'Times' : 'Helvetica';
}

const isBold = (name: string, info: StyleInfo): boolean => /bold|black|heavy|semibold|demi/.test(name) || info.weight >= 600 || (info.flags & 262144) !== 0;
const isItalic = (name: string, info: StyleInfo): boolean => /italic|oblique/.test(name) || info.italicAngle !== 0 || (info.flags & 64) !== 0;

/** The standard font closest to the original: family from its name and flags, bold and italic as it is. */
export function standardFontFor(info: StyleInfo): string {
    const name = info.baseFont.toLowerCase();
    const family = familyOf(name, info.flags);
    const serif = family === 'Times';
    const bold = isBold(name, info);
    const italic = isItalic(name, info);
    const style = (bold ? 'Bold' : '') + (italic ? (serif ? 'Italic' : 'Oblique') : '');
    if (family === 'Times') return style ? `Times-${style}` : 'Times-Roman';
    return style ? `${family}-${style}` : family;
}

export async function inStandardFont(doc: PdfDocument, d: Detail, text: string, embedded: Map<string, PDFFont>, at: At): Promise<Written> {
    const info = d.font.info as FontInfo;
    if (info.type3) fail(at, 'the file draws this text with its own glyph pictures (a Type 3 font) and they do not hold every character of the new text; make the page again (replace_pages).');
    const family = standardFontFor(info);
    const std = embedded.get(family) ?? await doc.embedFont(family);
    embedded.set(family, std);
    const has = new Set(std.getCharacterSet());
    const missing = [...text].filter((ch) => !has.has(ch.codePointAt(0) as number));
    if (missing.length) fail(at, `the file's own font lacks some of these characters and no standard font has ${[...new Set(missing)].join(' ')}; make the page again (replace_pages).`);
    const chars = [...text];
    const width = (std.widthOfTextAtSize(text, 1) * d.size + d.tc * chars.length + d.tw * chars.filter((c) => c === ' ').length) * d.th;
    return { hex: std.encodeText(text).toString(), width, std, family };
}
