/**
 * An Excel formula as a workbook file stores it (no leading "="), written for the product's
 * own formula engine (shared/expr/sheet.mjs), or null when that engine cannot compute it the
 * way Excel does.
 *
 *   engineFormula('SUM(\'Q1 data\'!B:B)*21%', sheets)   '=SUM(WS_1!B1:B40)*21%'
 *
 * On the way: a sheet prefix becomes the sheet's alias (the engine reads plain names only),
 * whole columns and rows become the used part of their sheet, and the "_xlfn." / "_xlws."
 * prefixes of newer functions are dropped. Refused (null): a function outside the engine's
 * list, a defined name, a structured table reference, another workbook, a 3D reference, an
 * array constant, an error literal, the "@" and "#" operators, and the date functions in a
 * workbook that counts dates from 1904.
 */
import { SHEET_FUNCTIONS } from '../../../../shared/expr/sheet.mjs';
import { columnLetters } from './cellRef.mts';
import { FormulaSyntaxError, tokenizeFormula, type FormulaToken } from './formulaLexer.mts';

export interface EngineSheets {
    /** The engine alias of the sheet called `name` (any case); null when there is no such worksheet. */
    alias(name: string): string | null;
    /** The last used row and column of the sheet called `name`, or of the formula's own sheet (null). */
    extent(name: string | null): { rows: number; cols: number };
    date1904: boolean;
}

const FUNCTIONS: ReadonlySet<string> = new Set(SHEET_FUNCTIONS);
const DATE_FUNCTIONS: ReadonlySet<string> = new Set(['TODAY', 'NOW', 'DATE', 'YEAR', 'MONTH', 'DAY']);
const FUNCTION_PREFIXES = ['_xlfn.', '_xlws.'];
const PASSED: ReadonlySet<FormulaToken['kind']> = new Set(['string', 'number', 'bool', 'open', 'close', 'separator', 'space']);

function functionName(text: string, date1904: boolean): string | null {
    let name = text;
    for (const prefix of FUNCTION_PREFIXES) if (name.toLowerCase().startsWith(prefix)) name = name.slice(prefix.length);
    const upper = name.toUpperCase();
    if (!FUNCTIONS.has(upper) || (date1904 && DATE_FUNCTIONS.has(upper))) return null;
    return upper;
}

function refText(t: FormulaToken, sheets: EngineSheets): string | null {
    const prefix = t.prefix;
    if (prefix && (prefix.external || prefix.sheets.length !== 1)) return null;
    const sheetName = prefix?.sheets[0] ?? null;
    const alias = sheetName === null ? null : sheets.alias(sheetName);
    if (sheetName !== null && !alias) return null;
    const lead = alias ? `${alias}!` : '';
    const area = t.area;
    if (!area) return null;
    if (area.kind === 'cell') return `${lead}${t.text.slice((t.bodyStart ?? t.start) - t.start)}`;
    const extent = sheets.extent(sheetName);
    if (area.kind === 'columns') {
        const left = Math.min(area.a.col, area.b.col);
        const right = Math.max(area.a.col, area.b.col);
        return `${lead}${columnLetters(left)}1:${columnLetters(right)}${Math.max(1, extent.rows)}`;
    }
    const top = Math.min(area.a.row, area.b.row);
    const bottom = Math.max(area.a.row, area.b.row);
    return `${lead}A${top}:${columnLetters(Math.max(1, extent.cols))}${bottom}`;
}

function piece(t: FormulaToken, sheets: EngineSheets): string | null {
    if (PASSED.has(t.kind)) return t.text;
    if (t.kind === 'operator') return t.text === '@' || t.text === '#' ? null : t.text;
    if (t.kind === 'function') return functionName(t.text, sheets.date1904);
    if (t.kind === 'ref') return refText(t, sheets);
    return null;
}

/** The formula in the engine's terms ("=…"), or null when the engine cannot compute it. */
export function engineFormula(formula: string, sheets: EngineSheets): string | null {
    let tokens: FormulaToken[];
    try {
        tokens = tokenizeFormula(formula);
    } catch (err) {
        if (err instanceof FormulaSyntaxError) return null;
        throw err;
    }
    let out = '=';
    for (const t of tokens) {
        const text = piece(t, sheets);
        if (text === null) return null;
        out += text;
    }
    return out;
}
