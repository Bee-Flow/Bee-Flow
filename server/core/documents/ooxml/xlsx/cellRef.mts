/**
 * A1 cell addresses and ranges of a worksheet, read and written with plain string
 * operations.
 *
 *   columnIndex('C') = 3, columnLetters(3) = 'C'        1-based, A..XFD
 *   parseCell('$B$7')        { row: 7, col: 2, absRow: true, absCol: true }, or null
 *   parseRange('A1:C9')      { top: 1, left: 1, bottom: 9, right: 3 }; a single cell is a 1x1
 *                            range, 'B:D' whole columns, '3:5' whole rows; null when not a range
 *   cellName(row, col)       'C9'
 *   rangeName(range)         'A1:C9' ('A1' for one cell)
 *   parseSqref('A1:B2 D4')   the ranges of a space-separated list
 *   inRange(range, row, col) / rangesOverlap(a, b)
 */

export const MAX_ROW = 1_048_576;
export const MAX_COL = 16_384;

export interface CellAddress {
    row: number;
    col: number;
    absRow: boolean;
    absCol: boolean;
}

/** Inclusive bounds, 1-based. */
export interface CellRange {
    top: number;
    left: number;
    bottom: number;
    right: number;
}

function isLetter(code: number): boolean {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isDigit(code: number): boolean {
    return code >= 48 && code <= 57;
}

/** 1-based column number of letters ('A' = 1, 'XFD' = 16384); 0 when not column letters in range. */
export function columnIndex(letters: string): number {
    if (letters.length === 0 || letters.length > 3) return 0;
    let n = 0;
    for (let i = 0; i < letters.length; i += 1) {
        const code = letters.charCodeAt(i);
        if (!isLetter(code)) return 0;
        n = n * 26 + ((code & 0xdf) - 64);
    }
    return n <= MAX_COL ? n : 0;
}

export function columnLetters(col: number): string {
    let out = '';
    let n = col;
    while (n > 0) {
        const rem = (n - 1) % 26;
        out = String.fromCharCode(65 + rem) + out;
        n = Math.floor((n - 1) / 26);
    }
    return out;
}

function parseRowNumber(digits: string): number {
    if (digits.length === 0 || digits.length > 7 || digits[0] === '0') return 0;
    for (let i = 0; i < digits.length; i += 1) if (!isDigit(digits.charCodeAt(i))) return 0;
    const n = Number(digits);
    return n <= MAX_ROW ? n : 0;
}

/** '$B$7', 'b7' or 'B$7' as a cell address; null for anything else. */
export function parseCell(text: string): CellAddress | null {
    let i = 0;
    const absCol = text[i] === '$';
    if (absCol) i += 1;
    const colStart = i;
    while (i < text.length && isLetter(text.charCodeAt(i))) i += 1;
    const col = columnIndex(text.slice(colStart, i));
    const absRow = text[i] === '$';
    if (absRow) i += 1;
    const row = parseRowNumber(text.slice(i));
    if (!col || !row) return null;
    return { row, col, absRow, absCol };
}

function parseColumnOnly(text: string): number {
    return columnIndex(text.startsWith('$') ? text.slice(1) : text);
}

function parseRowOnly(text: string): number {
    return parseRowNumber(text.startsWith('$') ? text.slice(1) : text);
}

function wholeLines(first: string, second: string): CellRange | null {
    const left = parseColumnOnly(first);
    const right = parseColumnOnly(second);
    if (left && right) return { top: 1, left: Math.min(left, right), bottom: MAX_ROW, right: Math.max(left, right) };
    const top = parseRowOnly(first);
    const bottom = parseRowOnly(second);
    if (top && bottom) return { top: Math.min(top, bottom), left: 1, bottom: Math.max(top, bottom), right: MAX_COL };
    return null;
}

/** 'A1:C9', 'A1', 'B:D' or '3:5' as bounds (corners in any order); null for anything else. */
export function parseRange(text: string): CellRange | null {
    const trimmed = text.trim();
    const colon = trimmed.indexOf(':');
    if (colon < 0) {
        const cell = parseCell(trimmed);
        return cell ? { top: cell.row, left: cell.col, bottom: cell.row, right: cell.col } : null;
    }
    const first = trimmed.slice(0, colon);
    const second = trimmed.slice(colon + 1);
    const a = parseCell(first);
    const b = parseCell(second);
    if (!a || !b) return wholeLines(first, second);
    return { top: Math.min(a.row, b.row), left: Math.min(a.col, b.col), bottom: Math.max(a.row, b.row), right: Math.max(a.col, b.col) };
}

export function cellName(row: number, col: number): string {
    return `${columnLetters(col)}${row}`;
}

export function rangeName(range: CellRange): string {
    const first = cellName(range.top, range.left);
    if (range.top === range.bottom && range.left === range.right) return first;
    return `${first}:${cellName(range.bottom, range.right)}`;
}

/** The ranges of a space-separated sqref list; unreadable entries are left out. */
export function parseSqref(sqref: string): CellRange[] {
    const out: CellRange[] = [];
    for (const piece of sqref.split(' ')) {
        if (!piece) continue;
        const range = parseRange(piece);
        if (range) out.push(range);
    }
    return out;
}

export function inRange(range: CellRange, row: number, col: number): boolean {
    return row >= range.top && row <= range.bottom && col >= range.left && col <= range.right;
}

export function rangesOverlap(a: CellRange, b: CellRange): boolean {
    return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
}

export function rangeCellCount(range: CellRange): number {
    return (range.bottom - range.top + 1) * (range.right - range.left + 1);
}
