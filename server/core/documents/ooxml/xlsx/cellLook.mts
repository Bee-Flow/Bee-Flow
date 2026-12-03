/**
 * How a cell format (a cellXfs index) looks: font, colours, fill, alignment, wrapping,
 * indent, borders and number format, resolved from styles.xml (theme and indexed colours
 * included). One CellLooks per workbook read caches every index it was asked for.
 *
 *   const looks = new CellLooks(book, theme)
 *   looks.of(xfIndex)       Look (only what differs from a plain cell is set)
 *   looks.defaultFont       { name, size } of the workbook's default font (fonts[0])
 *   lookWords(look)         'bold italic fill #FFFF00 "€ "#,##0.00' for a compact text line
 */
import type { StylesBook } from './styles.mts';
import { colorOf } from './themeColors.mts';
import { attributeValue, childElements, firstChild, type XmlElement } from '../xmlSpans.mts';

export interface Edge { style: string; color: string }

export interface Look {
    bold?: true;
    italic?: true;
    underline?: true;
    strike?: true;
    font?: string;
    size?: number;
    color?: string;
    fill?: string;
    horizontal?: string;
    vertical?: string;
    wrap?: true;
    indent?: number;
    border?: Partial<Record<'top' | 'right' | 'bottom' | 'left', Edge>>;
    /** The number format code when it is not General. */
    numberFormat?: string;
    numFmtId: number;
}

const on = (el: XmlElement | undefined): boolean => {
    if (!el) return false;
    const val = attributeValue(el, 'val');
    return val === undefined || (val !== '0' && val !== 'false' && val !== 'none');
};

function fontPart(look: Look, font: XmlElement | undefined, theme: readonly string[], base: { name: string; size: number }): void {
    if (!font) return;
    if (on(firstChild(font, 'b'))) look.bold = true;
    if (on(firstChild(font, 'i'))) look.italic = true;
    if (on(firstChild(font, 'u'))) look.underline = true;
    if (on(firstChild(font, 'strike'))) look.strike = true;
    const name = attributeValue(firstChild(font, 'name') ?? font, 'val');
    if (name && name !== base.name) look.font = name;
    const size = Number(attributeValue(firstChild(font, 'sz') ?? font, 'val'));
    if (size > 0 && size !== base.size) look.size = size;
    const color = colorOf(firstChild(font, 'color'), theme);
    if (color && color !== '#000000') look.color = color;
}

function fillPart(look: Look, fill: XmlElement | undefined, theme: readonly string[]): void {
    const pattern = fill ? firstChild(fill, 'patternFill') : undefined;
    if (pattern) {
        const type = attributeValue(pattern, 'patternType');
        if (!type || type === 'none') return;
        const color = colorOf(firstChild(pattern, 'fgColor'), theme) ?? (type === 'solid' ? null : colorOf(firstChild(pattern, 'bgColor'), theme));
        if (color) look.fill = color;
        return;
    }
    const gradient = fill ? firstChild(fill, 'gradientFill') : undefined;
    const stop = gradient ? childElements(gradient, 'stop')[0] : undefined;
    const color = stop ? colorOf(firstChild(stop, 'color'), theme) : null;
    if (color) look.fill = color;
}

function borderPart(look: Look, border: XmlElement | undefined, theme: readonly string[]): void {
    if (!border) return;
    const out: NonNullable<Look['border']> = {};
    for (const [side, names] of [['left', ['left', 'start']], ['right', ['right', 'end']], ['top', ['top']], ['bottom', ['bottom']]] as const) {
        const el = names.map((n) => firstChild(border, n)).find(Boolean);
        const style = el ? attributeValue(el, 'style') : undefined;
        if (!el || !style || style === 'none') continue;
        out[side] = { style, color: colorOf(firstChild(el, 'color'), theme) ?? '#000000' };
    }
    if (Object.keys(out).length) look.border = out;
}

function alignmentPart(look: Look, xf: XmlElement): void {
    const al = firstChild(xf, 'alignment');
    if (!al) return;
    const h = attributeValue(al, 'horizontal');
    if (h && h !== 'general') look.horizontal = h;
    const v = attributeValue(al, 'vertical');
    if (v && v !== 'bottom') look.vertical = v;
    const wrap = attributeValue(al, 'wrapText');
    if (wrap === '1' || wrap === 'true') look.wrap = true;
    const indent = Number(attributeValue(al, 'indent') ?? 0);
    if (indent > 0) look.indent = indent;
}

export class CellLooks {
    readonly #book: StylesBook | null;
    readonly #theme: readonly string[];
    readonly #cache = new Map<number, Look>();
    readonly defaultFont: { name: string; size: number };

    constructor(book: StylesBook | null, theme: readonly string[]) {
        this.#book = book;
        this.#theme = theme;
        const font = book?.entries('font')[0];
        this.defaultFont = {
            name: (font && attributeValue(firstChild(font, 'name') ?? font, 'val')) || 'Calibri',
            size: Number(font && attributeValue(firstChild(font, 'sz') ?? font, 'val')) || 11,
        };
    }

    of(xfIndex: number | null): Look {
        const index = xfIndex ?? 0;
        const cached = this.#cache.get(index);
        if (cached) return cached;
        const look: Look = { numFmtId: 0 };
        const book = this.#book;
        const xf = book?.xf(index);
        if (book && xf) {
            const id = (name: string): number => Number(attributeValue(xf, name) ?? 0);
            fontPart(look, book.entries('font')[id('fontId')], this.#theme, this.defaultFont);
            fillPart(look, book.entries('fill')[id('fillId')], this.#theme);
            borderPart(look, book.entries('border')[id('borderId')], this.#theme);
            alignmentPart(look, xf);
            look.numFmtId = id('numFmtId');
            const code = book.numFmtCode(look.numFmtId);
            if (look.numFmtId !== 0 && code !== 'General') look.numberFormat = code ?? `#${look.numFmtId}`;
        }
        this.#cache.set(index, look);
        return look;
    }
}

/** The look as short words for a text line ('' for a plain cell). */
const WORDS: ReadonlyArray<(look: Look) => string | false | undefined> = [
    (l) => l.bold && 'bold',
    (l) => l.italic && 'italic',
    (l) => l.underline && 'underline',
    (l) => l.strike && 'strike',
    (l) => l.font && `font=${JSON.stringify(l.font)}`,
    (l) => l.size !== undefined && `${l.size}pt`,
    (l) => l.color && `color${l.color}`,
    (l) => l.fill && `fill${l.fill}`,
    (l) => l.horizontal,
    (l) => l.vertical && `v-${l.vertical}`,
    (l) => l.wrap && 'wrap',
    (l) => l.border && `border ${Object.entries(l.border).map(([side, e]) => `${side[0]}:${e?.style}`).join(',')}`,
];

export function lookWords(look: Look, options: { numberFormat?: boolean } = {}): string {
    const words = WORDS.map((word) => word(look)).filter((w): w is string => Boolean(w));
    if (options.numberFormat !== false && look.numberFormat) words.push(`fmt ${JSON.stringify(look.numberFormat)}`);
    return words.join(' ');
}
