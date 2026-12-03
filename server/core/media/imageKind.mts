/**
 * What kind of picture a bitmap is, from its pixels alone, and whether the words around it
 * call it a signature. Pure; it reads RGBA and never decodes a file itself.
 *
 *   classifyPixels(rgba, width, height)
 *       { likely: 'logo' | 'photo' | 'artwork', hasAlpha, blankShare, inkShare, signatureInk }
 *       logo:    few colours, much blank or transparent background
 *       photo:   many colours and hardly any blank background
 *       artwork: anything else
 *       signatureInk: thin, dark, one-colour strokes on a mostly blank, wide picture (what a scanned
 *                     or drawn signature looks like); a heuristic, not a proof
 *   nearSignatureLabel(texts)
 *       true when one of the texts names a signature ("handtekening", "signature", "paraaf", …);
 *       plain lower-case substring search
 *   looksLikeSignature(facts, labelNear)
 *       the rule extract_file_images skips by: signature-like ink and either a label nearby or
 *       very little ink; or a label nearby and a wide, mostly blank picture.
 */

export type ImageLikely = 'logo' | 'photo' | 'artwork';

export interface PixelFacts {
    likely: ImageLikely;
    hasAlpha: boolean;
    /** Share of pixels that are near white or transparent. */
    blankShare: number;
    inkShare: number;
    /** Distinct colours after rounding each channel to 32 levels, counted up to 4096. */
    colours: number;
    signatureInk: boolean;
    aspect: number;
}

/** Labels that name a signature or initials, in the languages the product serves. */
const SIGNATURE_WORDS: readonly string[] = [
    'handtekening', 'ondertekening', 'ondertekend', 'paraaf', 'parafe', 'signature', 'signed', 'sign here',
    'unterschrift', 'unterzeichnet', 'signé', 'firma', 'assinatura', 'podpis',
];

const SAMPLE_TARGET = 40_000;
const BLANK_LUMA = 235;
const TRANSPARENT_ALPHA = 24;
const DARK_LUMA = 120;

interface Counts { total: number; blank: number; dark: number; transparent: number; colours: Set<number>; hues: Set<number> }

function countPixels(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Counts {
    const pixels = Math.max(0, Math.floor(rgba.length / 4));
    const step = Math.max(1, Math.floor(pixels / SAMPLE_TARGET));
    const c: Counts = { total: 0, blank: 0, dark: 0, transparent: 0, colours: new Set(), hues: new Set() };
    for (let p = 0; p < Math.min(pixels, width * height); p += step) {
        const i = p * 4;
        const r = rgba[i] ?? 0; const g = rgba[i + 1] ?? 0; const b = rgba[i + 2] ?? 0; const a = rgba[i + 3] ?? 255;
        c.total += 1;
        if (a < TRANSPARENT_ALPHA) { c.transparent += 1; c.blank += 1; continue; }
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luma >= BLANK_LUMA) { c.blank += 1; continue; }
        if (c.colours.size < 4096) c.colours.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
        if (luma < DARK_LUMA) {
            c.dark += 1;
            c.hues.add(((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6));
        }
    }
    return c;
}

/** The facts about one bitmap. */
export function classifyPixels(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): PixelFacts {
    const c = countPixels(rgba, width, height);
    const total = Math.max(1, c.total);
    const blankShare = c.blank / total;
    const inkShare = 1 - blankShare;
    const aspect = height > 0 ? width / height : 0;
    const colours = c.colours.size;
    const darkOfInk = c.total - c.blank > 0 ? c.dark / (c.total - c.blank) : 0;
    const likely: ImageLikely = colours >= 600 && blankShare < 0.35 ? 'photo'
        : (colours <= 64 || blankShare >= 0.5 || c.transparent > 0) && colours < 600 ? 'logo' : 'artwork';
    const signatureInk = aspect >= 1.4 && aspect <= 9 && blankShare >= 0.7 && inkShare >= 0.005
        && darkOfInk >= 0.5 && c.hues.size <= 6;
    return { likely, hasAlpha: c.transparent > 0, blankShare, inkShare, colours, signatureInk, aspect };
}

/** Whether any of these texts names a signature. */
export function nearSignatureLabel(texts: readonly string[]): boolean {
    return texts.some((t) => {
        const lower = t.toLowerCase();
        return SIGNATURE_WORDS.some((w) => lower.includes(w));
    });
}

/** The rule a picture is left out by, because it may be somebody's signature. */
export function looksLikeSignature(facts: Pick<PixelFacts, 'signatureInk' | 'inkShare' | 'blankShare' | 'aspect'>, labelNear: boolean): boolean {
    if (facts.signatureInk && (labelNear || facts.inkShare < 0.12)) return true;
    return labelNear && facts.blankShare >= 0.6 && facts.aspect >= 1.2;
}
