// Cell addresses as a workbook writes them: columns A, B … Z, AA …; "B2", "B2:D9", whole columns
// "B:D", whole rows "3:5"; on a sheet "Sheet1!B2:D9", or "'Q1 2026'!A1" when the name needs quotes.
// The grid of the file panel selects in these terms, and the chips and the server read the same refs.

export const MAX_ROW = 1_048_576;
export const MAX_COL = 16_384;

/** A block of cells, 1-based and inclusive; a whole column runs to MAX_ROW, a whole row to MAX_COL. */
export interface CellRange { top: number; left: number; bottom: number; right: number }
export interface Cell { row: number; col: number }

/** 1 → "A", 27 → "AA". */
export function columnName(n: number): string {
    let out = '';
    for (let c = n; c > 0; c = Math.floor((c - 1) / 26)) out = String.fromCharCode(65 + ((c - 1) % 26)) + out;
    return out;
}

/** "AA" → 27; 0 for anything that is not a column. */
export function columnIndex(name: string): number {
    if (!name || name.length > 3) return 0;
    let n = 0;
    for (const ch of name.toUpperCase()) {
        const code = ch.charCodeAt(0);
        if (code < 65 || code > 90) return 0;
        n = n * 26 + (code - 64);
    }
    return n <= MAX_COL ? n : 0;
}

const isDigits = (s: string) => s.length > 0 && [...s].every((c) => c >= '0' && c <= '9');

/** One end of a range: "B2", "B" (a column) or "2" (a row). */
function endOf(text: string): { row: number; col: number } | null {
    let i = 0;
    while (i < text.length && !(text[i] as string >= '0' && text[i] as string <= '9')) i += 1;
    const letters = text.slice(0, i);
    const digits = text.slice(i);
    const col = letters ? columnIndex(letters) : 0;
    const row = digits ? (isDigits(digits) ? Number(digits) : -1) : 0;
    if ((letters && !col) || row < 0 || row > MAX_ROW || (!col && !row)) return null;
    return { row, col };
}

/** "B2", "B2:D9", "B:D" or "3:5" as a range, ordered; null when it is not one. */
export function parseRange(text: string): CellRange | null {
    const [a, b = a, extra] = text.split(':');
    if (extra !== undefined || !a || !b) return null;
    const p = endOf(a);
    const q = endOf(b);
    if (!p || !q || (p.row === 0) !== (q.row === 0) || (p.col === 0) !== (q.col === 0)) return null;
    const rows = p.row ? [p.row, q.row] : [1, MAX_ROW];
    const cols = p.col ? [p.col, q.col] : [1, MAX_COL];
    return { top: Math.min(...rows), bottom: Math.max(...rows), left: Math.min(...cols), right: Math.max(...cols) };
}

/** A range as text: "B2", "B2:D9", "B:D", "3:5". */
export function rangeText(r: CellRange): string {
    if (r.top === 1 && r.bottom === MAX_ROW) return `${columnName(r.left)}:${columnName(r.right)}`;
    if (r.left === 1 && r.right === MAX_COL) return `${r.top}:${r.bottom}`;
    const a = `${columnName(r.left)}${r.top}`;
    const b = `${columnName(r.right)}${r.bottom}`;
    return a === b ? a : `${a}:${b}`;
}

const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;

/** The sheet as a ref writes it: bare when it can be, else in quotes with '' for a quote. */
function sheetPrefix(name: string): string {
    return PLAIN_NAME.test(name) && !parseRange(name) ? name : `'${name.split("'").join("''")}'`;
}

/** "Sheet1!B2:D9". */
export const cellRef = (sheet: string, r: CellRange): string => `${sheetPrefix(sheet)}!${rangeText(r)}`;

/** A whole sheet as a ref: its name alone, quoted when it needs to be ("'Q3'": Q3 reads as a cell). */
export const sheetRef = (sheet: string): string => sheetPrefix(sheet);

const WHOLE_SHEET: Readonly<CellRange> = Object.freeze({ top: 1, left: 1, bottom: MAX_ROW, right: MAX_COL });

export const isWholeSheet = (r: CellRange): boolean => r.top === 1 && r.left === 1 && r.bottom === MAX_ROW && r.right === MAX_COL;

/** A ref split into its sheet and range (quotes removed), or null. */
export function parseCellRef(ref: string): { sheet: string; range: CellRange } | null {
    const bang = ref.lastIndexOf('!');
    if (bang <= 0) return null;
    let sheet = ref.slice(0, bang);
    if (sheet.length >= 2 && sheet.startsWith("'") && sheet.endsWith("'")) sheet = sheet.slice(1, -1).split("''").join("'");
    const range = parseRange(ref.slice(bang + 1));
    return range ? { sheet, range } : null;
}

/** A ref of cells or of a whole sheet ("Sheet1", "'Q3'") split into its sheet and range, or null. */
export function parseSheetRef(ref: string): { sheet: string; range: CellRange } | null {
    if (ref.includes('!')) return parseCellRef(ref);
    if (ref.length >= 2 && ref.startsWith("'") && ref.endsWith("'")) return { sheet: ref.slice(1, -1).split("''").join("'"), range: { ...WHOLE_SHEET } };
    return ref && PLAIN_NAME.test(ref) && !parseRange(ref) ? { sheet: ref, range: { ...WHOLE_SHEET } } : null;
}

export const cellRange = (c: Cell): CellRange => ({ top: c.row, bottom: c.row, left: c.col, right: c.col });

export const rangeBetween = (a: Cell, b: Cell): CellRange => ({
    top: Math.min(a.row, b.row), bottom: Math.max(a.row, b.row), left: Math.min(a.col, b.col), right: Math.max(a.col, b.col),
});

export const inRange = (r: CellRange, row: number, col: number): boolean => row >= r.top && row <= r.bottom && col >= r.left && col <= r.right;

export const sameRange = (a: CellRange, b: CellRange): boolean => a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;
