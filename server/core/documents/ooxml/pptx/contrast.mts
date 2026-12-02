/**
 * Whether text stays readable on a new background or picture, computed from
 * plain data: the text colour the read side resolves, and the pixels behind
 * the text box (a small sample of the new image the tool layer passes, mapped
 * through the picture's crop), or the new fill colour. No image library and no
 * rendering: the mean colour behind the box against the text colour, by the
 * WCAG contrast ratio, needing 4.5:1, or 3:1 for large text (18 pt, or 14 pt
 * bold). Only text above the new picture counts.
 *
 * textContrastIssues does the same for text whose colour changed (or whose slide got a plain
 * new background), against the plain colour right behind it: its own fill, a solid layout or
 * master band, or a solid slide background.
 */
import type { Deck, DeckShape, Frac } from './deck.mts';
import type { LookChange } from './editContext.mts';
import type { PixelSample } from './media.mts';

export interface ContrastIssue { ref: string; kind: 'contrast'; detail: string }

const CLR_MAP: Readonly<Record<string, string>> = Object.freeze({ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' });

function channel(v: number): number {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance (0..1) of an RGB colour. */
export function luminance(rgb: readonly [number, number, number]): number {
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

export function hexToRgb(hex: string): [number, number, number] {
    const h = hex.startsWith('#') ? hex.slice(1) : hex;
    return [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)) as [number, number, number];
}

const rgbToHex = (rgb: readonly number[]): string => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** The WCAG contrast ratio of two colours. */
export function contrastRatio(a: readonly [number, number, number], b: readonly [number, number, number]): number {
    const [la, lb] = [luminance(a), luminance(b)];
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Mean colour of a region [u0, v0, u1, v1] (fractions of the image), transparent pixels over white. */
export function meanColor(sample: PixelSample, region: readonly [number, number, number, number]): [number, number, number] | undefined {
    const { width, height, rgba } = sample;
    const x0 = Math.max(0, Math.floor(region[0] * width));
    const y0 = Math.max(0, Math.floor(region[1] * height));
    const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil(region[2] * width)));
    const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil(region[3] * height)));
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
            const k = (y * width + x) * 4;
            const alpha = (rgba[k + 3] ?? 255) / 255;
            for (let c = 0; c < 3; c += 1) sum[c] = (sum[c] as number) + (rgba[k + c] ?? 0) * alpha + 255 * (1 - alpha);
            n += 1;
        }
    }
    return n ? sum.map((v) => v / n) as [number, number, number] : undefined;
}

function intersect(a: Frac, b: readonly [number, number, number, number]): Frac | undefined {
    const x0 = Math.max(a[0], b[0]);
    const y0 = Math.max(a[1], b[1]);
    const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
    const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
    return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : undefined;
}

/** The colour behind a part of the slide after `look`, or undefined when it cannot be told. */
function behind(look: LookChange, part: Frac, deck: Deck): [number, number, number] | undefined {
    if (look.fill) {
        const hex = 'hex' in look.fill ? look.fill.hex : deck.theme.colors[CLR_MAP[look.fill.scheme] ?? look.fill.scheme];
        return hex ? hexToRgb(hex) : undefined;
    }
    const sample = look.image?.sample;
    if (!sample) return undefined;
    const crop = look.crop ?? { l: 0, t: 0, r: 0, b: 0 };
    const [lx, ly, lw, lh] = look.box;
    const u = (fx: number): number => crop.l + ((fx - lx) / lw) * (1 - crop.l - crop.r);
    const v = (fy: number): number => crop.t + ((fy - ly) / lh) * (1 - crop.t - crop.b);
    const mean = meanColor(sample, [u(part[0]), v(part[1]), u(part[0] + part[2]), v(part[1] + part[3])]);
    const t = look.transparency ?? 0;
    return mean ? mean.map((c) => c * (1 - t) + 255 * t) as [number, number, number] : undefined;
}

function isLarge(s: DeckShape): boolean {
    const size = s.look?.size ?? 18;
    return size >= 18 || (Boolean(s.look?.bold) && size >= 14);
}

/** Text below the contrast it needs, on the slides a look changed. */
export function contrastIssues(deck: Deck, looks: readonly LookChange[]): ContrastIssue[] {
    const out: ContrastIssue[] = [];
    const seen = new Set<string>();
    for (const look of looks) {
        for (const s of deck.slides[look.slide - 1]?.shapes ?? []) {
            const issue = seen.has(s.ref) ? null : pictureIssue(deck, look, s);
            if (!issue) continue;
            seen.add(s.ref);
            out.push(issue);
        }
    }
    return out;
}

/** Whether a text shape above a new picture reads poorly on it. */
function pictureIssue(deck: Deck, look: LookChange, s: DeckShape): ContrastIssue | null {
    const box = s.bbox ?? s.box;
    const color = s.look?.color;
    if (!box || !color || !s.text.trim() || s.role === 'background' || (s.fill && s.fill.startsWith('#'))) return null;
    if (look.z !== undefined && s.z <= look.z) return null;
    const part = intersect(box, look.box);
    const back = part ? behind(look, part, deck) : undefined;
    return back ? issueOf(s, color, back) : null;
}

function issueOf(s: DeckShape, color: string, back: [number, number, number]): ContrastIssue | null {
    const ratio = contrastRatio(hexToRgb(color), back);
    const need = isLarge(s) ? 3 : 4.5;
    if (ratio >= need) return null;
    return { ref: s.ref, kind: 'contrast', detail: `text ${color} on about ${rgbToHex(back)}: ${Math.round(ratio * 10) / 10}:1, needs ${need}:1` };
}

const isHex = (v: string | undefined): v is string => typeof v === 'string' && v.startsWith('#') && v.length === 7;

/**
 * The solid colour right behind a text shape, when the file says it plainly: its own fill, else a
 * solid layout or master shape under at least half of it, else a solid slide background without a
 * picture over it. Undefined otherwise (a picture or gradient behind it cannot be told here).
 */
function solidBehind(deck: Deck, s: DeckShape): string | undefined {
    if (isHex(s.fill)) return s.fill;
    const slide = deck.slides[s.slide - 1];
    const box = s.bbox ?? s.box;
    if (!slide || !box) return undefined;
    for (const u of [...slide.under].reverse()) {
        const part = intersect(box, u.box);
        if (part && part[2] * part[3] >= 0.5 * box[2] * box[3]) return isHex(u.fill) ? u.fill : undefined;
    }
    const bg = slide.background;
    return !bg.cover && bg.fill.kind === 'solid' && isHex(bg.fill.color) ? bg.fill.color : undefined;
}

/** Text whose colour, or what is behind it, changed and now reads poorly on a plain colour (`refs` of changed shapes and slides with a new background). */
export function textContrastIssues(deck: Deck, refs: ReadonlySet<string>, backgrounds: ReadonlySet<number>, skip: ReadonlySet<string>): ContrastIssue[] {
    const out: ContrastIssue[] = [];
    for (const slide of deck.slides) {
        for (const s of slide.shapes) {
            if (skip.has(s.ref) || !(refs.has(s.ref) || backgrounds.has(slide.number)) || !s.text.trim() || !isHex(s.look?.color) || s.role === 'background') continue;
            const back = solidBehind(deck, s);
            const issue = back ? issueOf(s, s.look.color, hexToRgb(back)) : null;
            if (issue) out.push(issue);
        }
    }
    return out;
}
