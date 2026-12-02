/**
 * The one ref grammar for cells of a workbook, shared by the selection, the inspect
 * output and the edit targets:
 *
 *   Data!B2:D9   a range          Data!B:D   whole columns     Data   the whole sheet
 *   Data!B2      one cell         Data!3:5   whole rows
 *
 * A sheet name that is not plain letters, digits, underscores and dots (or that starts
 * with a digit) is quoted the way Excel writes it: 'My Sheet'!A1, with a quote inside
 * doubled ('Q1 ''24'!A1).
 *
 *   parseSheetRef(text)            { sheet, range, kind } or null
 *   sheetRef(sheet, range?)        the ref text
 *   quoteSheet(name)               the sheet part of a ref
 */
import { MAX_COL, MAX_ROW, parseRange, rangeName, type CellRange } from './cellRef.mts';

export type RefKind = 'sheet' | 'columns' | 'rows' | 'range' | 'cell';

export interface SheetRef {
    /** The sheet name as written (unquoted); null when the ref names no sheet ("B2:D9"). */
    sheet: string | null;
    /** null for a whole sheet. */
    range: CellRange | null;
    kind: RefKind;
}

function plainChar(code: number, first: boolean): boolean {
    const letter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code > 127;
    if (first) return letter;
    return letter || (code >= 48 && code <= 57) || code === 46;
}

/** The sheet name as the sheet part of a ref: bare when plain, else in single quotes. */
export function quoteSheet(name: string): string {
    let plain = name.length > 0 && !parseRange(name);
    for (let i = 0; plain && i < name.length; i += 1) plain = plainChar(name.charCodeAt(i), i === 0);
    return plain ? name : `'${name.split("'").join("''")}'`;
}

export function kindOf(range: CellRange | null): RefKind {
    if (!range) return 'sheet';
    if (range.top === 1 && range.bottom === MAX_ROW) return 'columns';
    if (range.left === 1 && range.right === MAX_COL) return 'rows';
    return range.top === range.bottom && range.left === range.right ? 'cell' : 'range';
}

/** "B:D" and "3:5" for whole lines, else the range's own name. */
export function rangeText(range: CellRange): string {
    const kind = kindOf(range);
    if (kind === 'columns') {
        const left = rangeName({ top: 1, left: range.left, bottom: 1, right: range.left }).slice(0, -1);
        const right = rangeName({ top: 1, left: range.right, bottom: 1, right: range.right }).slice(0, -1);
        return `${left}:${right}`;
    }
    if (kind === 'rows') return `${range.top}:${range.bottom}`;
    return rangeName(range);
}

/** A whole-column or whole-row range limited to `data` (the used part of the sheet); other ranges as they are. */
export function usedPart(range: CellRange, data: CellRange | null): CellRange {
    if (!data) return range;
    return {
        top: range.top === 1 && range.bottom === MAX_ROW ? Math.max(1, data.top) : range.top,
        left: range.left === 1 && range.right === MAX_COL ? Math.max(1, data.left) : range.left,
        bottom: range.bottom === MAX_ROW ? Math.min(range.bottom, data.bottom) : range.bottom,
        right: range.right === MAX_COL ? Math.min(range.right, data.right) : range.right,
    };
}

export function sheetRef(sheet: string, range?: CellRange | null): string {
    return range ? `${quoteSheet(sheet)}!${rangeText(range)}` : quoteSheet(sheet);
}

/** A quoted sheet name at the start of `text`: [name, index after the closing quote], or null. */
function quotedName(text: string): [string, number] | null {
    let name = '';
    let i = 1;
    while (i < text.length) {
        const ch = text[i] as string;
        if (ch === "'") {
            if (text[i + 1] === "'") {
                name += "'";
                i += 2;
                continue;
            }
            return name ? [name, i + 1] : null;
        }
        name += ch;
        i += 1;
    }
    return null;
}

/** A ref in the grammar above, or null when it is not one. */
export function parseSheetRef(raw: unknown): SheetRef | null {
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    if (!text) return null;
    if (text.startsWith("'")) {
        const quoted = quotedName(text);
        if (!quoted) return null;
        const [name, end] = quoted;
        if (end === text.length || (end === text.length - 1 && text[end] === '!')) return { sheet: name, range: null, kind: 'sheet' };
        if (text[end] !== '!') return null;
        const range = parseRange(text.slice(end + 1));
        return range ? { sheet: name, range, kind: kindOf(range) } : null;
    }
    const bang = text.lastIndexOf('!');
    if (bang < 0) {
        const range = parseRange(text);
        return range ? { sheet: null, range, kind: kindOf(range) } : { sheet: text, range: null, kind: 'sheet' };
    }
    const sheet = text.slice(0, bang);
    if (!sheet) return null;
    const rest = text.slice(bang + 1);
    if (!rest) return { sheet, range: null, kind: 'sheet' };
    const range = parseRange(rest);
    return range ? { sheet, range, kind: kindOf(range) } : null;
}
