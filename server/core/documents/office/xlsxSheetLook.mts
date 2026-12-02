/**
 * The look of one worksheet built by the chat (create_spreadsheet): a bold, filled and frozen header row, column
 * widths that fit the content, number formats per range, and conditional formatting rules. Resolved against the
 * sheet's cell matrix and a style book (xlsxStyles.mts); xlsxWorkbook.js writes what this returns.
 *
 * Ranges are A1 text: "B2:D6", one cell "B2", or columns "F" / "F:G", which mean the data rows of those columns
 * (row 2 to the last row; the header keeps its own style).
 *
 * Pure, no I/O.
 */
import { createRequire } from 'node:module';
import { numFmtOf, HEADER_FILL, type NumberFormatSpec, type StyleBook } from './xlsxStyles.mts';

const nodeRequire = createRequire(import.meta.url);
const { colLetter, xmlEscape } = nodeRequire('./xlsxXml') as { colLetter: (n: number) => string; xmlEscape: (v: string) => string };

/** 0-based, inclusive. */
export interface CellRange { c0: number; r0: number; c1: number; r1: number }

export const RULE_OPERATORS = ['lessThan', 'lessThanOrEqual', 'greaterThan', 'greaterThanOrEqual', 'between', 'notBetween', 'equal', 'notEqual'] as const;
export type RuleWhen = typeof RULE_OPERATORS[number] | 'formula';

export interface FormatRange extends NumberFormatSpec { range: CellRange }
export interface ConditionalRule { range: CellRange; when: RuleWhen; value?: number; value2?: number; formula?: string; fill: string | null; font: string | null }
export interface SheetLook { header: boolean; formats: FormatRange[]; rules: ConditionalRule[] }

const MAX_COL = 16383;
const MAX_ROW = 1048575;

/** "F", "AB12", "$F$12" → { col, row } (row null for a bare column), or null. */
function parsePart(text: string): { col: number; row: number | null } | null {
    const s = text.split('$').join('');
    let i = 0;
    let col = 0;
    while (i < s.length && s[i] >= 'A' && s[i] <= 'Z') { col = col * 26 + (s.charCodeAt(i) - 64); i += 1; }
    if (i === 0 || i > 3 || col - 1 > MAX_COL) return null;
    const digits = s.slice(i);
    if (!digits) return { col: col - 1, row: null };
    if (![...digits].every((ch) => ch >= '0' && ch <= '9') || digits.startsWith('0')) return null;
    const row = Number(digits) - 1;
    return row <= MAX_ROW ? { col: col - 1, row } : null;
}

/**
 * A range of a sheet whose last row (0-based) is `lastRow`; null when it is not A1 text. Bare columns cover rows 2
 * to `lastRow`, at least row 2.
 */
export function parseA1Range(text: unknown, lastRow: number): CellRange | null {
    if (typeof text !== 'string') return null;
    const parts = text.trim().toUpperCase().split(':');
    if (parts.length > 2 || !parts[0]) return null;
    const a = parsePart(parts[0]);
    const b = parts.length === 2 ? parsePart(parts[1]) : a;
    if (!a || !b || (a.row === null) !== (b.row === null)) return null;
    const columnsOnly = a.row === null;
    const r0 = columnsOnly ? 1 : Math.min(a.row as number, b.row as number);
    const r1 = columnsOnly ? Math.max(1, lastRow) : Math.max(a.row as number, b.row as number);
    return { c0: Math.min(a.col, b.col), r0, c1: Math.max(a.col, b.col), r1 };
}

export function rangeText(r: CellRange): string {
    const a = `${colLetter(r.c0)}${r.r0 + 1}`;
    const b = `${colLetter(r.c1)}${r.r1 + 1}`;
    return a === b ? a : `${a}:${b}`;
}

const covers = (r: CellRange, ri: number, ci: number): boolean => ri >= r.r0 && ri <= r.r1 && ci >= r.c0 && ci <= r.c1;

/** 2026-12-01 → its spreadsheet serial (days since 1899-12-30), or null when it is not a real ISO date. */
export function isoDateSerial(v: unknown): number | null {
    if (typeof v !== 'string' || v.length !== 10 || v[4] !== '-' || v[7] !== '-') return null;
    const [y, m, d] = [v.slice(0, 4), v.slice(5, 7), v.slice(8, 10)].map(Number);
    if (![y, m, d].every(Number.isInteger) || y < 1900) return null;
    const ms = Date.UTC(y, m - 1, d);
    const back = new Date(ms);
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
    return ms / 86_400_000 + 25_569;
}

/** The matrix with ISO date text in a date-formatted range written as a date serial, so the date format applies. */
export function withDateSerials(matrix: unknown[][], formats: FormatRange[]): unknown[][] {
    const dates = formats.filter((f) => f.type === 'date');
    if (!dates.length) return matrix;
    return matrix.map((row, ri) => row.map((v, ci) => {
        if (!dates.some((f) => covers(f.range, ri, ci))) return v;
        return isoDateSerial(v) ?? v;
    }));
}

/** A column width (in characters) that fits the column's text. */
function widthOf(matrix: unknown[][], ci: number, formats: FormatRange[]): number {
    let longest = 0;
    matrix.forEach((row, ri) => {
        const v = row[ci];
        if (v === null || v === undefined || v === '') return;
        const f = formats.find((x) => covers(x.range, ri, ci));
        let len: number;
        if (typeof v === 'number') len = String(Math.round(v)).length + (f ? 5 : 1);
        else if (typeof v === 'object') len = 12;
        else len = String(v).length;
        if (ri === 0) len += 2;
        longest = Math.max(longest, len);
    });
    return Math.min(60, Math.max(9, longest + 2));
}

function colsXml(matrix: unknown[][], formats: FormatRange[]): string {
    const count = matrix.reduce((n, row) => Math.max(n, row.length), 0);
    if (!count) return '';
    const cols = Array.from({ length: count }, (_, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${widthOf(matrix, ci, formats)}" customWidth="1"/>`);
    return `<cols>${cols.join('')}</cols>`;
}

function ruleXml(rule: ConditionalRule, dxfId: number, priority: number): string {
    const sqref = rangeText(rule.range);
    if (rule.when === 'formula') {
        const f = xmlEscape(String(rule.formula || '').replace(/^=/, ''));
        return `<conditionalFormatting sqref="${sqref}"><cfRule type="expression" dxfId="${dxfId}" priority="${priority}"><formula>${f}</formula></cfRule></conditionalFormatting>`;
    }
    const two = rule.when === 'between' || rule.when === 'notBetween';
    const formulas = `<formula>${rule.value}</formula>${two ? `<formula>${rule.value2}</formula>` : ''}`;
    return `<conditionalFormatting sqref="${sqref}"><cfRule type="cellIs" dxfId="${dxfId}" priority="${priority}" operator="${rule.when}">${formulas}</cfRule></conditionalFormatting>`;
}

export interface ResolvedLook {
    /** The cell-style index of cell (ri, ci), 0 for a plain cell. */
    styleAt(ri: number, ci: number): number;
    cols: string;
    conditional: string;
    frozenHeader: boolean;
}

/** The look of one sheet against its matrix, with its styles registered in `book`. */
export function resolveLook(matrix: unknown[][], look: SheetLook, book: StyleBook): ResolvedLook {
    const header = look.header && matrix.length > 0 ? book.cellXf({ bold: true, fill: HEADER_FILL }) : 0;
    const formatXfs = look.formats.map((f) => ({ range: f.range, xf: book.cellXf({ numFmt: numFmtOf(f) }) }));
    const conditional = look.rules.map((r, i) => ruleXml(r, book.dxf({ fill: r.fill, font: r.font }), i + 1)).join('');
    return {
        styleAt(ri, ci) {
            if (ri === 0 && header) return header;
            // a later format wins where two overlap
            for (let k = formatXfs.length - 1; k >= 0; k--) if (covers(formatXfs[k].range, ri, ci)) return formatXfs[k].xf;
            return 0;
        },
        cols: colsXml(matrix, look.formats),
        conditional,
        frozenHeader: look.header && matrix.length > 1,
    };
}
