/**
 * The styles part (xl/styles.xml) of a workbook whose sheets carry number formats, a styled header and conditional
 * formatting (xlsxSheetLook.mts). A "style book" hands out cell-style (cellXfs) and differential-style (dxfs)
 * indexes and writes the part at the end, each distinct combination once.
 *
 * The first three cell styles are the fixed ones of xlsxXml.js CELL_STYLE (plain, bold header, highlighted row),
 * so a sheet styled the older way (`style`) can sit in the same workbook.
 *
 * Number format codes are written the way the file format defines them: "," groups thousands and "." marks the
 * decimals, whatever the language of the person who opens it. Excel and LibreOffice show them with the opener's
 * own separators (1.234,56 in Dutch, 1,234.56 in English). Dates use built-in format 14, the opener's short date.
 *
 * Pure, no I/O.
 */

export type NumberFormatType = 'currency' | 'percent' | 'integer' | 'decimal' | 'date';
export const NUMBER_FORMAT_TYPES: readonly NumberFormatType[] = ['currency', 'percent', 'integer', 'decimal', 'date'];

/** `grouping: false` drops the thousands separator, `negativeRed` shows a negative number in red (a spreadsheet document's formats, shared/expr/sheetFormat.mjs). */
export interface NumberFormatSpec { type: NumberFormatType; currency?: string; decimals?: number; grouping?: boolean; negativeRed?: boolean }

/** A number format: a built-in id, or a custom code that gets an id of its own (164 and up). */
interface NumFmt { id?: number; code?: string }

const CURRENCY_SYMBOLS: Record<string, string> = { EUR: '€', USD: '$', GBP: '£', JPY: '¥', CHF: 'CHF', SEK: 'kr', NOK: 'kr', DKK: 'kr', PLN: 'zł' };
const SYMBOL_CODES: Record<string, string> = { '€': 'EUR', '$': 'USD', '£': 'GBP', '¥': 'JPY' };

/** The ISO code of a currency given as a code or a symbol (EUR by default); null when it is neither. */
export function currencyCode(raw: unknown): string | null {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return 'EUR';
    if (SYMBOL_CODES[text]) return SYMBOL_CODES[text];
    const upper = text.toUpperCase();
    return upper.length === 3 && [...upper].every((ch) => ch >= 'A' && ch <= 'Z') ? upper : null;
}

const clampDecimals = (n: unknown, fallback: number): number => (typeof n === 'number' && Number.isInteger(n) ? Math.min(6, Math.max(0, n)) : fallback);
const fraction = (decimals: number): string => (decimals > 0 ? `.${'0'.repeat(decimals)}` : '');

/** The positive section of a spec's code, for the variants no built-in id covers. */
function positiveCode(spec: NumberFormatSpec): string {
    const whole = spec.grouping === false ? '0' : '#,##0';
    switch (spec.type) {
        case 'integer': return whole;
        case 'percent': return `0${fraction(clampDecimals(spec.decimals, 0))}%`;
        case 'decimal': return `${whole}${fraction(clampDecimals(spec.decimals, 2))}`;
        default: {
            const code = currencyCode(spec.currency) || 'EUR';
            return `"${CURRENCY_SYMBOLS[code] || code} "${whole}${fraction(clampDecimals(spec.decimals, 2))}`;
        }
    }
}

/** The number format of a spec. Currency symbols stand before the amount, separated by a space. */
export function numFmtOf(spec: NumberFormatSpec): NumFmt {
    if (spec.type !== 'date' && (spec.grouping === false || spec.negativeRed === true)) {
        const positive = positiveCode(spec);
        return { code: spec.negativeRed === true ? `${positive};[Red]-${positive}` : positive };
    }
    switch (spec.type) {
        case 'date': return { id: 14 };
        case 'integer': return { id: 3 };
        case 'percent': {
            const d = clampDecimals(spec.decimals, 0);
            return d === 0 ? { id: 9 } : d === 2 ? { id: 10 } : { code: `0${fraction(d)}%` };
        }
        case 'decimal': {
            const d = clampDecimals(spec.decimals, 2);
            return d === 0 ? { id: 3 } : d === 2 ? { id: 4 } : { code: `#,##0${fraction(d)}` };
        }
        default: {
            const code = currencyCode(spec.currency) || 'EUR';
            const symbol = CURRENCY_SYMBOLS[code] || code;
            return { code: `"${symbol} "#,##0${fraction(clampDecimals(spec.decimals, 2))}` };
        }
    }
}

const NAMED_COLOURS: Record<string, { fill: string; font: string }> = {
    red: { fill: 'FFC7CE', font: '9C0006' },
    green: { fill: 'C6EFCE', font: '006100' },
    yellow: { fill: 'FFEB9C', font: '9C5700' },
    orange: { fill: 'FCD5B4', font: '974706' },
    blue: { fill: 'DDEBF7', font: '1F4E78' },
    grey: { fill: 'EDEDED', font: '404040' },
    gray: { fill: 'EDEDED', font: '404040' },
};
export const COLOUR_NAMES = Object.keys(NAMED_COLOURS).filter((n) => n !== 'gray');

const isHex = (s: string): boolean => s.length === 6 && [...s].every((ch) => '0123456789ABCDEF'.includes(ch));

/** "#FFC7CE", "ffc7ce" or a colour name → RRGGBB, as a fill (`font` false) or as a text colour; null when unknown. */
export function colourOf(raw: unknown, font = false): string | null {
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    const named = NAMED_COLOURS[text.toLowerCase()];
    if (named) return font ? named.font : named.fill;
    const hex = (text.startsWith('#') ? text.slice(1) : text).toUpperCase();
    return isHex(hex) ? hex : null;
}

/** The text colour that reads well on a named fill ("red" → dark red), or null for a hex fill. */
export function fontForFill(raw: unknown): string | null {
    return typeof raw === 'string' ? NAMED_COLOURS[raw.trim().toLowerCase()]?.font ?? null : null;
}

const FONT_PLAIN = '<font><sz val="11"/><name val="Calibri"/></font>';
const FONT_BOLD = '<font><b/><sz val="11"/><name val="Calibri"/></font>';
const solidFill = (rgb: string): string => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
/** A light header fill for the bold header row. */
export const HEADER_FILL = 'DDEBF7';

export interface StyleBook {
    /** The cell-style index of a combination; 0 for a plain cell. */
    cellXf(spec: { bold?: boolean; fill?: string; numFmt?: NumFmt }): number;
    /** The differential-style index of a conditional rule's look. */
    dxf(spec: { fill?: string | null; font?: string | null }): number;
    xml(): string;
}

/** A new style book, seeded with the fixed styles of xlsxXml.js CELL_STYLE. */
export function createStyleBook(): StyleBook {
    const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', solidFill('FFE699')];
    const fillIds = new Map<string, number>([['FFE699', 2]]);
    const customFormats = new Map<string, number>();
    const xfs = [
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
        '<xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/>',
    ];
    const xfIds = new Map<string, number>([['0|0|0', 0], ['0|1|0', 1], ['0|0|2', 2]]);
    const dxfs: string[] = [];
    const dxfIds = new Map<string, number>();

    const fillId = (rgb: string | undefined): number => {
        if (!rgb) return 0;
        if (!fillIds.has(rgb)) { fillIds.set(rgb, fills.length); fills.push(solidFill(rgb)); }
        return fillIds.get(rgb) as number;
    };
    const numFmtId = (fmt: NumFmt | undefined): number => {
        if (!fmt) return 0;
        if (typeof fmt.id === 'number') return fmt.id;
        const code = fmt.code || 'General';
        if (!customFormats.has(code)) customFormats.set(code, 164 + customFormats.size);
        return customFormats.get(code) as number;
    };

    return {
        cellXf({ bold = false, fill, numFmt }) {
            const nf = numFmtId(numFmt);
            const font = bold ? 1 : 0;
            const fl = fillId(fill);
            const key = `${nf}|${font}|${fl}`;
            const known = xfIds.get(key);
            if (known !== undefined) return known;
            const apply = `${nf ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fl ? ' applyFill="1"' : ''}`;
            xfs.push(`<xf numFmtId="${nf}" fontId="${font}" fillId="${fl}" borderId="0" xfId="0"${apply}/>`);
            xfIds.set(key, xfs.length - 1);
            return xfs.length - 1;
        },
        dxf({ fill, font }) {
            const key = `${fill || ''}|${font || ''}`;
            const known = dxfIds.get(key);
            if (known !== undefined) return known;
            // The order inside a dxf is fixed: font before fill. A conditional fill carries its colour as bgColor.
            dxfs.push(`<dxf>${font ? `<font><color rgb="FF${font}"/></font>` : ''}${fill ? `<fill><patternFill><bgColor rgb="FF${fill}"/></patternFill></fill>` : ''}</dxf>`);
            dxfIds.set(key, dxfs.length - 1);
            return dxfs.length - 1;
        },
        xml() {
            const numFmts = customFormats.size
                ? `<numFmts count="${customFormats.size}">${[...customFormats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${escapeAttr(code)}"/>`).join('')}</numFmts>`
                : '';
            return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                + numFmts
                + `<fonts count="2">${FONT_PLAIN}${FONT_BOLD}</fonts>`
                + `<fills count="${fills.length}">${fills.join('')}</fills>`
                + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
                + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
                + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
                + (dxfs.length ? `<dxfs count="${dxfs.length}">${dxfs.join('')}</dxfs>` : '')
                + '</styleSheet>';
        },
    };
}

function escapeAttr(v: string): string {
    return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
