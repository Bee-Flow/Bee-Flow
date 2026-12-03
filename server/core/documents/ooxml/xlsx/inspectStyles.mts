/**
 * The "styles" view of a workbook: every cell format (the style index a cell's
 * "style" names in the cells view) in plain terms: number format, font (bold,
 * italic, underline, colour, size, name), fill colour, borders, alignment, wrap,
 * and whether the cell is locked. Paged by format index.
 */
import type { StylesBook } from './styles.mts';
import { attributeValue, childElements, firstChild, type XmlElement } from '../xmlSpans.mts';

export interface CellFormatView {
    index: number;
    numberFormat: string;
    font: { bold?: true; italic?: true; underline?: true; color?: string; size?: number; name?: string };
    fill?: string;
    borders?: Record<string, string>;
    horizontal?: string;
    vertical?: string;
    wrap?: true;
    locked: boolean;
}

export interface StylesView {
    cellFormats: CellFormatView[];
    total: number;
    nextCursor?: string;
}

function colorOf(el: XmlElement | undefined): string | undefined {
    if (!el) return undefined;
    const rgb = attributeValue(el, 'rgb');
    if (rgb) return `#${rgb.length === 8 ? rgb.slice(2) : rgb}`;
    const theme = attributeValue(el, 'theme');
    if (theme !== undefined) return `theme ${theme}`;
    const indexed = attributeValue(el, 'indexed');
    return indexed !== undefined ? `indexed ${indexed}` : undefined;
}

function isOn(el: XmlElement | undefined): boolean {
    if (!el) return false;
    const val = attributeValue(el, 'val');
    return val === undefined || (val !== '0' && val !== 'false' && val !== 'none');
}

function fontView(book: StylesBook, id: number): CellFormatView['font'] {
    const font = book.entries('font')[id];
    if (!font) return {};
    const out: CellFormatView['font'] = {};
    if (isOn(firstChild(font, 'b'))) out.bold = true;
    if (isOn(firstChild(font, 'i'))) out.italic = true;
    if (isOn(firstChild(font, 'u'))) out.underline = true;
    const color = colorOf(firstChild(font, 'color'));
    if (color) out.color = color;
    const size = firstChild(font, 'sz');
    if (size) out.size = Number(attributeValue(size, 'val'));
    const name = firstChild(font, 'name');
    if (name) out.name = attributeValue(name, 'val');
    return out;
}

function fillView(book: StylesBook, id: number): string | undefined {
    const fill = book.entries('fill')[id];
    const pattern = fill ? firstChild(fill, 'patternFill') : undefined;
    const type = pattern ? attributeValue(pattern, 'patternType') : undefined;
    if (!pattern || type === 'none' || type === undefined) return undefined;
    return colorOf(firstChild(pattern, 'fgColor')) ?? attributeValue(pattern, 'patternType');
}

function bordersView(book: StylesBook, id: number): Record<string, string> | undefined {
    const border = book.entries('border')[id];
    if (!border) return undefined;
    const out: Record<string, string> = {};
    for (const side of childElements(border)) {
        const style = attributeValue(side, 'style');
        if (style && style !== 'none') out[side.local] = style;
    }
    return Object.keys(out).length ? out : undefined;
}

function formatView(book: StylesBook, el: XmlElement, index: number): CellFormatView {
    const num = (name: string): number => Number(attributeValue(el, name) ?? 0);
    const alignment = firstChild(el, 'alignment');
    const protection = firstChild(el, 'protection');
    const locked = protection ? attributeValue(protection, 'locked') : undefined;
    const view: CellFormatView = {
        index,
        numberFormat: book.numFmtCode(num('numFmtId')) ?? `#${num('numFmtId')}`,
        font: fontView(book, num('fontId')),
        locked: !(locked === '0' || locked === 'false'),
    };
    const fill = fillView(book, num('fillId'));
    if (fill) view.fill = fill;
    const borders = bordersView(book, num('borderId'));
    if (borders) view.borders = borders;
    const horizontal = alignment ? attributeValue(alignment, 'horizontal') : undefined;
    const vertical = alignment ? attributeValue(alignment, 'vertical') : undefined;
    if (horizontal) view.horizontal = horizontal;
    if (vertical) view.vertical = vertical;
    if (alignment && attributeValue(alignment, 'wrapText') === '1') view.wrap = true;
    return view;
}

export function stylesView(book: StylesBook | null, cursor: unknown, maxRows: number, maxChars: number): StylesView {
    const list = book ? book.entries('xf') : [];
    const start = Math.max(0, Number.isInteger(Number(cursor)) ? Number(cursor) : 0);
    const out: CellFormatView[] = [];
    let chars = 0;
    let i = start;
    for (; i < list.length; i += 1) {
        if (maxRows > 0 && out.length >= maxRows) break;
        const view = formatView(book as StylesBook, list[i] as XmlElement, i);
        const size = JSON.stringify(view).length;
        if (maxChars > 0 && out.length && chars + size > maxChars) break;
        out.push(view);
        chars += size;
    }
    const result: StylesView = { cellFormats: out, total: list.length };
    if (i < list.length) result.nextCursor = String(i);
    return result;
}
