/**
 * Colours of a workbook as a person sees them: an rgb value, a theme slot (with its
 * tint), or one of the 64 legacy indexed colours, resolved to '#RRGGBB'.
 *
 *   readThemeColors(draft, wb)       the 12 theme colours in Excel's index order
 *                                    (lt1, dk1, lt2, dk2, accent1..6, hlink, folHlink)
 *   colorOf(el, theme)               a <color>/<fgColor>/<bgColor> element as '#RRGGBB', or null
 *                                    (auto, or a theme slot the workbook does not define)
 */
import type { XlsxDraft } from './draft.mts';
import { relTypeIs, type WorkbookInfo } from './workbook.mts';
import { attributeValue, childElements, descendants, firstChild, type XmlElement } from '../xmlSpans.mts';

/** The legacy palette, index 0..63 (64 and 65 are the system foreground and background). */
const INDEXED = (
    '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF '
    + '800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF '
    + '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 '
    + '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'
).split(' ');

const SCHEME_ORDER = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];

/** The theme colours of the workbook ('RRGGBB' per Excel theme index); empty when it has no theme. */
export function readThemeColors(draft: XlsxDraft, wb: WorkbookInfo): string[] {
    const rel = draft.relationships(wb.part).find((r) => !r.external && r.partName && relTypeIs(r.type, 'theme'));
    if (!rel?.partName || !draft.hasPart(rel.partName)) return [];
    const scheme = [...descendants(draft.xml(rel.partName).root, 'clrScheme')][0];
    if (!scheme) return [];
    const bySlot = new Map<string, string>();
    for (const slot of childElements(scheme)) {
        const srgb = firstChild(slot, 'srgbClr');
        const sys = firstChild(slot, 'sysClr');
        const value = srgb ? attributeValue(srgb, 'val') : sys ? (attributeValue(sys, 'lastClr') ?? (attributeValue(sys, 'val') === 'window' ? 'FFFFFF' : '000000')) : undefined;
        if (value) bySlot.set(slot.local, value.toUpperCase());
    }
    return SCHEME_ORDER.map((slot) => bySlot.get(slot) ?? '');
}

function toHsl(r: number, g: number, b: number): [number, number, number] {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
}

function channel(p: number, q: number, t: number): number {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
}

function fromHsl(h: number, s: number, l: number): [number, number, number] {
    if (s === 0) return [l, l, l];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [channel(p, q, h + 1 / 3), channel(p, q, h), channel(p, q, h - 1 / 3)];
}

const hex2 = (v: number): string => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0').toUpperCase();

/** 'RRGGBB' lightened (tint > 0) or darkened (tint < 0) the way Excel applies a tint. */
export function applyTint(rgb: string, tint: number): string {
    if (!tint) return rgb;
    const [h, s, l] = toHsl(parseInt(rgb.slice(0, 2), 16) / 255, parseInt(rgb.slice(2, 4), 16) / 255, parseInt(rgb.slice(4, 6), 16) / 255);
    const lum = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
    return fromHsl(h, s, lum).map(hex2).join('');
}

/** A colour element as '#RRGGBB', or null for auto or an unknown slot. */
export function colorOf(el: XmlElement | undefined | null, theme: readonly string[]): string | null {
    if (!el) return null;
    const tint = Number(attributeValue(el, 'tint') ?? 0) || 0;
    const rgb = attributeValue(el, 'rgb');
    let base: string | undefined;
    if (rgb && (rgb.length === 8 || rgb.length === 6)) base = rgb.slice(-6).toUpperCase();
    const themeIndex = attributeValue(el, 'theme');
    if (!base && themeIndex !== undefined) base = theme[Number(themeIndex)] || undefined;
    const indexed = attributeValue(el, 'indexed');
    if (!base && indexed !== undefined) {
        const i = Number(indexed);
        base = i === 64 ? '000000' : i === 65 ? 'FFFFFF' : INDEXED[i];
    }
    return base ? `#${applyTint(base, tint)}` : null;
}
