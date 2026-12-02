/**
 * New cell formats derived from a cell's current one: bold, italic, underline,
 * font colour, fill, number format, alignment, wrapping and borders changed, every
 * other property of the font, fill, border and format kept. The result is an index
 * into cellXfs (./styles.mts appends only what does not exist yet).
 *
 *   validateFormat(spec)              a plain sentence for the first thing wrong, or null
 *   deriveXf(book, xfIndex, spec, sides)   the index of the derived format; `sides` are the
 *                                     border sides this cell gets (all four, or the outline
 *                                     sides of a range that this cell lies on)
 */
import { childElements, firstChild, type XmlElement } from '../xmlSpans.mts';
import { escapeAttribute } from '../xmlEscape.mts';
import type { StylesBook } from './styles.mts';

export type BorderSide = 'left' | 'right' | 'top' | 'bottom';
export const BORDER_STYLES = ['none', 'thin', 'medium', 'thick', 'dashed', 'dotted', 'double', 'hair'] as const;
const HORIZONTAL = ['general', 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'];
const VERTICAL = ['top', 'center', 'bottom', 'justify', 'distributed'];

export interface FormatSpec {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    fontColor?: string;
    /** A font name ("Arial"); the cell then shows this font instead of the theme font. */
    fontName?: string;
    /** Points, 1 to 409. */
    fontSize?: number;
    /** A colour, or "none" for no fill. */
    fill?: string;
    numberFormat?: string;
    horizontal?: string;
    vertical?: string;
    wrap?: boolean;
    border?: { style: string; color?: string; sides?: 'all' | 'outline' | BorderSide[] };
}

const NAMED_COLORS: Readonly<Record<string, string>> = {
    black: '000000', white: 'FFFFFF', red: 'FF0000', green: '00B050', blue: '0070C0', yellow: 'FFFF00', orange: 'FFC000',
    gray: '808080', grey: '808080', lightgray: 'D9D9D9', lightgrey: 'D9D9D9', lightblue: 'DDEBF7', lightgreen: 'E2EFDA',
    lightyellow: 'FFF2CC', lightred: 'FFC7CE', purple: '7030A0', darkblue: '1F4E78', darkgreen: '375623', darkred: 'C00000',
};

/** "#RRGGBB", "RRGGBB", "AARRGGBB" or a colour name as an ARGB value, or null. */
export function argbOf(color: string): string | null {
    const value = color.trim();
    const named = NAMED_COLORS[value.toLowerCase()];
    if (named) return `FF${named}`;
    const hex = value.startsWith('#') ? value.slice(1) : value;
    if (hex.length !== 6 && hex.length !== 8) return null;
    for (const ch of hex) if (!'0123456789abcdefABCDEF'.includes(ch)) return null;
    return (hex.length === 6 ? `FF${hex}` : hex).toUpperCase();
}

function colorProblem(label: string, color: string | undefined): string | null {
    if (color === undefined || argbOf(color)) return null;
    return `The ${label} "${color}" is not a colour I can use. Give it as #RRGGBB (for example #FF0000) or a plain colour name.`;
}

function borderProblem(border: FormatSpec['border']): string | null {
    if (!border) return null;
    if (!(BORDER_STYLES as readonly string[]).includes(border.style)) return `The border style "${border.style}" is not known. Use one of: ${BORDER_STYLES.join(', ')}.`;
    const sides = border.sides ?? 'all';
    const ok = sides === 'all' || sides === 'outline' || (Array.isArray(sides) && sides.every((s) => ['left', 'right', 'top', 'bottom'].includes(s)));
    return ok ? colorProblem('border colour', border.color) : 'Border sides must be "all", "outline" or a list of left, right, top and bottom.';
}

function fontProblem(spec: FormatSpec): string | null {
    if (spec.fontName !== undefined && (typeof spec.fontName !== 'string' || !spec.fontName.trim() || spec.fontName.length > 31)) return 'A font name must be a name such as Arial, at most 31 characters.';
    if (spec.fontSize !== undefined && (typeof spec.fontSize !== 'number' || !Number.isFinite(spec.fontSize) || spec.fontSize < 1 || spec.fontSize > 409)) return 'A font size must be a number of points from 1 to 409.';
    return null;
}

export function validateFormat(spec: FormatSpec): string | null {
    const font = fontProblem(spec);
    if (font) return font;
    if (spec.horizontal !== undefined && !HORIZONTAL.includes(spec.horizontal)) return `Horizontal alignment must be one of: ${HORIZONTAL.join(', ')}.`;
    if (spec.vertical !== undefined && !VERTICAL.includes(spec.vertical)) return `Vertical alignment must be one of: ${VERTICAL.join(', ')}.`;
    if (spec.numberFormat !== undefined && (typeof spec.numberFormat !== 'string' || !spec.numberFormat.trim())) return 'A number format must be a format code such as 0.00 or dd-mm-yyyy.';
    if (spec.fill !== undefined && spec.fill !== 'none') {
        const problem = colorProblem('fill colour', spec.fill);
        if (problem) return problem;
    }
    return colorProblem('font colour', spec.fontColor) ?? borderProblem(spec.border);
}

const FONT_ORDER = ['b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme'];

function rankOf(order: readonly string[], local: string): number {
    const rank = order.indexOf(local);
    return rank < 0 ? order.length : rank;
}

/** The raw XML of an element's children, minus some, plus new ones, sorted by `order`. */
function rebuiltChildren(source: string, el: XmlElement | undefined, drop: ReadonlySet<string>, add: Array<{ local: string; xml: string }>, order: readonly string[]): string {
    const kept = el ? childElements(el).filter((c) => !drop.has(c.local)).map((c) => ({ local: c.local, xml: source.slice(c.span.start, c.span.end) })) : [];
    return [...kept, ...add].map((c, i) => ({ ...c, i })).sort((a, b) => rankOf(order, a.local) - rankOf(order, b.local) || a.i - b.i).map((c) => c.xml).join('');
}

function deriveFont(book: StylesBook, fontId: number, spec: FormatSpec): number {
    const source = book.source;
    const base = book.entries('font')[fontId] ?? book.entries('font')[0];
    const p = book.prefix;
    const drop = new Set<string>();
    const add: Array<{ local: string; xml: string }> = [];
    const flag = (local: string, value: boolean | undefined): void => {
        if (value === undefined) return;
        drop.add(local);
        if (value) add.push({ local, xml: `<${p}${local}/>` });
    };
    flag('b', spec.bold);
    flag('i', spec.italic);
    flag('u', spec.underline);
    if (spec.fontColor !== undefined) {
        drop.add('color');
        add.push({ local: 'color', xml: `<${p}color rgb="${argbOf(spec.fontColor)}"/>` });
    }
    if (spec.fontSize !== undefined) {
        drop.add('sz');
        add.push({ local: 'sz', xml: `<${p}sz val="${Math.round(spec.fontSize * 2) / 2}"/>` });
    }
    if (spec.fontName !== undefined) {
        // A theme font (scheme) wins over the name in Excel, and the family belongs to the old font.
        for (const local of ['name', 'family', 'charset', 'scheme']) drop.add(local);
        add.push({ local: 'name', xml: `<${p}name val="${escapeAttribute(spec.fontName.trim())}"/>` });
    }
    const attrs = base ? source.slice(base.openTag.start + 1 + base.name.length, base.selfClosing ? base.openTag.end - 2 : base.openTag.end - 1) : '';
    return book.ensure('font', `<${p}font${attrs}>${rebuiltChildren(source, base, drop, add, FONT_ORDER)}</${p}font>`);
}

function fillXml(p: string, color: string): string {
    if (color === 'none') return `<${p}fill><${p}patternFill patternType="none"/></${p}fill>`;
    return `<${p}fill><${p}patternFill patternType="solid"><${p}fgColor rgb="${argbOf(color)}"/><${p}bgColor indexed="64"/></${p}patternFill></${p}fill>`;
}

const BORDER_ORDER = ['start', 'left', 'end', 'right', 'top', 'bottom', 'diagonal', 'vertical', 'horizontal'];

function deriveBorder(book: StylesBook, borderId: number, border: NonNullable<FormatSpec['border']>, sides: readonly BorderSide[]): number {
    const source = book.source;
    const base = book.entries('border')[borderId] ?? book.entries('border')[0];
    const p = book.prefix;
    const color = border.color ? `<${p}color rgb="${argbOf(border.color)}"/>` : `<${p}color auto="1"/>`;
    const add: Array<{ local: string; xml: string }> = sides.map((side) => ({ local: side, xml: border.style === 'none' ? `<${p}${side}/>` : `<${p}${side} style="${border.style}">${color}</${p}${side}>` }));
    const drop = new Set<string>(sides);
    for (const side of ['left', 'right', 'top', 'bottom']) if (!drop.has(side) && !(base && firstChild(base, side))) add.push({ local: side, xml: `<${p}${side}/>` });
    if (!(base && firstChild(base, 'diagonal'))) add.push({ local: 'diagonal', xml: `<${p}diagonal/>` });
    const attrs = base ? base.attributes.map((a) => ` ${a.name}="${escapeAttribute(a.value)}"`).join('') : '';
    return book.ensure('border', `<${p}border${attrs}>${rebuiltChildren(source, base, drop, add, BORDER_ORDER)}</${p}border>`);
}

const XF_ATTR_ORDER = ['numFmtId', 'fontId', 'fillId', 'borderId', 'xfId', 'quotePrefix', 'pivotButton', 'applyNumberFormat', 'applyFont', 'applyFill', 'applyBorder', 'applyAlignment', 'applyProtection'];

function alignmentXml(p: string, base: XmlElement | undefined, spec: FormatSpec): string | null {
    if (spec.horizontal === undefined && spec.vertical === undefined && spec.wrap === undefined) return null;
    const attrs = new Map<string, string>(base ? base.attributes.map((a) => [a.name, a.value]) : []);
    if (spec.horizontal !== undefined) attrs.set('horizontal', spec.horizontal);
    if (spec.vertical !== undefined) attrs.set('vertical', spec.vertical);
    if (spec.wrap !== undefined) {
        if (spec.wrap) attrs.set('wrapText', '1');
        else attrs.delete('wrapText');
    }
    return `<${p}alignment${[...attrs].map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`).join('')}/>`;
}

function xfAttributes(book: StylesBook, base: XmlElement | null, spec: FormatSpec, sides: readonly BorderSide[]): Map<string, string> {
    const attrs = new Map<string, string>(base ? base.attributes.map((a) => [a.name, a.value]) : [['numFmtId', '0'], ['fontId', '0'], ['fillId', '0'], ['borderId', '0'], ['xfId', '0']]);
    const id = (name: string): number => Number(attrs.get(name) ?? 0);
    const set = (name: string, apply: string, value: number): void => {
        attrs.set(name, String(value));
        attrs.set(apply, '1');
    };
    const font = spec.bold !== undefined || spec.italic !== undefined || spec.underline !== undefined || spec.fontColor !== undefined || spec.fontName !== undefined || spec.fontSize !== undefined;
    if (font) set('fontId', 'applyFont', deriveFont(book, id('fontId'), spec));
    if (spec.fill !== undefined) set('fillId', 'applyFill', book.ensure('fill', fillXml(book.prefix, spec.fill)));
    if (spec.numberFormat !== undefined) set('numFmtId', 'applyNumberFormat', book.ensureNumFmt(spec.numberFormat));
    if (spec.border && sides.length) set('borderId', 'applyBorder', deriveBorder(book, id('borderId'), spec.border, sides));
    return attrs;
}

/** The cellXfs index of `xfIndex` with `spec` applied. */
export function deriveXf(book: StylesBook, xfIndex: number, spec: FormatSpec, sides: readonly BorderSide[] = []): number {
    const attrs = xfAttributes(book, book.xf(xfIndex), spec, sides);
    const base = book.xf(xfIndex) ?? undefined;
    const p = book.prefix;
    const alignment = alignmentXml(p, base ? firstChild(base, 'alignment') : undefined, spec);
    if (alignment) attrs.set('applyAlignment', '1');
    const ordered = [...attrs].sort((a, b) => rankOf(XF_ATTR_ORDER, a[0]) - rankOf(XF_ATTR_ORDER, b[0]));
    const drop = new Set(alignment ? ['alignment'] : []);
    const kids = rebuiltChildren(book.source, base, drop, alignment ? [{ local: 'alignment', xml: alignment }] : [], ['alignment', 'protection', 'extLst']);
    const attrText = ordered.map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`).join('');
    return book.ensure('xf', kids ? `<${p}xf${attrText}>${kids}</${p}xf>` : `<${p}xf${attrText}/>`);
}
