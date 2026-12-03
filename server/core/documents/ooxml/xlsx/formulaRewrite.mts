/**
 * Rewrites of Excel formula text on top of the tokenizer (./formulaLexer.mts):
 * only the tokens a rewrite is about change, every other character stays as written.
 *
 *   shiftFormula(f, rows, cols)                 relative references moved, as when a formula is
 *                                               filled down or right ($-parts stay; a reference
 *                                               pushed off the sheet becomes #REF!)
 *   renameSheetInFormula(f, from, to)           sheet prefixes naming `from` (any case, quoted or
 *                                               not, either end of a 3D reference) name `to`, quoted
 *                                               when the name needs it; prefixes naming another
 *                                               workbook are left alone
 *   renameTableColumnInFormula(f, t, from, to)  structured references of table `t` to column `from`
 *   quoteSheetName(name)                        the name as a formula writes it before "!"
 *   formulaReferences(f)                        { sheet, ref } of every reference, for reports
 * Each returns null when nothing changed, so a caller can leave the text alone.
 */
import { columnLetters, MAX_COL, MAX_ROW, parseCell } from './cellRef.mts';
import { closingBracket, tokenizeFormula, type FormulaToken, type RefArea, type RefPrefix } from './formulaLexer.mts';

function replaceTokens(text: string, tokens: FormulaToken[], rewrite: (t: FormulaToken) => string | null): string | null {
    let out = '';
    let at = 0;
    let changed = false;
    for (const t of tokens) {
        const next = rewrite(t);
        if (next === null || next === t.text) continue;
        out += text.slice(at, t.start) + next;
        at = t.end;
        changed = true;
    }
    return changed ? out + text.slice(at) : null;
}

function shiftPart(value: number, abs: boolean, by: number, max: number): number | null {
    if (abs) return value;
    const next = value + by;
    return next >= 1 && next <= max ? next : null;
}

function shiftedBody(area: RefArea, rows: number, cols: number): string | null {
    if (area.kind === 'cell') {
        const row = shiftPart(area.a.row, area.a.absRow, rows, MAX_ROW);
        const col = shiftPart(area.a.col, area.a.absCol, cols, MAX_COL);
        if (row === null || col === null) return null;
        return `${area.a.absCol ? '$' : ''}${columnLetters(col)}${area.a.absRow ? '$' : ''}${row}`;
    }
    if (area.kind === 'columns') {
        const a = shiftPart(area.a.col, area.a.abs, cols, MAX_COL);
        const b = shiftPart(area.b.col, area.b.abs, cols, MAX_COL);
        if (a === null || b === null) return null;
        return `${area.a.abs ? '$' : ''}${columnLetters(a)}:${area.b.abs ? '$' : ''}${columnLetters(b)}`;
    }
    const a = shiftPart(area.a.row, area.a.abs, rows, MAX_ROW);
    const b = shiftPart(area.b.row, area.b.abs, rows, MAX_ROW);
    if (a === null || b === null) return null;
    return `${area.a.abs ? '$' : ''}${a}:${area.b.abs ? '$' : ''}${b}`;
}

/** The formula with its relative references moved by `rows` and `cols`; null when nothing moved. */
export function shiftFormula(formula: string, rows: number, cols: number): string | null {
    if (rows === 0 && cols === 0) return null;
    return replaceTokens(formula, tokenizeFormula(formula), (t) => {
        if (t.kind !== 'ref' || !t.area) return null;
        const prefixText = t.prefix ? formula.slice(t.prefix.start, t.prefix.end) : '';
        return prefixText + (shiftedBody(t.area, rows, cols) ?? '#REF!');
    });
}

function isAsciiLetter(ch: string): boolean {
    return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');
}

function isPlainNameChar(ch: string): boolean {
    return isAsciiLetter(ch) || (ch >= '0' && ch <= '9') || ch === '_' || ch === '.';
}

/** Letters then digits, or R/C forms: names Excel would read as a reference. */
function looksLikeReference(name: string): boolean {
    if (parseCell(name)) return true;
    const upper = name.toUpperCase();
    if (upper === 'R' || upper === 'C') return true;
    const first = upper[0];
    if (first !== 'R' && first !== 'C') return false;
    for (const ch of upper.slice(1)) if (!(ch >= '0' && ch <= '9') && ch !== 'R' && ch !== 'C') return false;
    return true;
}

function needsQuotes(name: string): boolean {
    if (name === '' || !(isAsciiLetter(name[0] as string) || name[0] === '_')) return true;
    for (const ch of name) if (!isPlainNameChar(ch)) return true;
    const upper = name.toUpperCase();
    return upper === 'TRUE' || upper === 'FALSE' || looksLikeReference(name);
}

/** The sheet name as a formula writes it in front of "!" (without the "!"). */
export function quoteSheetName(name: string): string {
    return needsQuotes(name) ? `'${name.split("'").join("''")}'` : name;
}

function prefixText(sheets: string[]): string {
    const plain = sheets.join(':');
    return sheets.some(needsQuotes) ? `'${plain.split("'").join("''")}'!` : `${plain}!`;
}

function sameName(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

function renamedPrefix(prefix: RefPrefix, from: string, to: string): string | null {
    if (prefix.external || !prefix.sheets.some((s) => sameName(s, from))) return null;
    return prefixText(prefix.sheets.map((s) => (sameName(s, from) ? to : s)));
}

/** Sheet prefixes naming `from` rewritten to `to`; null when the formula names no such sheet. */
export function renameSheetInFormula(formula: string, from: string, to: string): string | null {
    if (!formula.toLowerCase().includes(from.toLowerCase())) return null;
    return replaceTokens(formula, tokenizeFormula(formula), (t) => {
        if (!t.prefix) return null;
        const next = renamedPrefix(t.prefix, from, to);
        return next === null ? null : next + formula.slice(t.prefix.end, t.end);
    });
}

const SPECIAL_ESCAPED = "[]#'";

/** A column name as a structured reference writes it ([ ] # ' escaped with '). */
export function escapeColumnName(name: string): string {
    let out = '';
    for (const ch of name) out += SPECIAL_ESCAPED.includes(ch) ? `'${ch}` : ch;
    return out;
}

function unescapeColumnName(raw: string): string {
    let out = '';
    for (let i = 0; i < raw.length; i += 1) {
        if (raw[i] === "'" && i + 1 < raw.length) i += 1;
        out += raw[i];
    }
    return out;
}

/** The bracket groups directly inside `[...]`, or the whole content when there are none. */
function columnItems(inner: string): Array<{ start: number; end: number }> {
    const items: Array<{ start: number; end: number }> = [];
    let i = 0;
    while (i < inner.length) {
        if (inner[i] === "'") {
            i += 2;
            continue;
        }
        if (inner[i] === '[') {
            const end = closingBracket(inner, i);
            items.push({ start: i + 1, end: end - 1 });
            i = end;
            continue;
        }
        i += 1;
    }
    return items.length ? items : [{ start: 0, end: inner.length }];
}

function renamedStructured(token: string, open: number, from: string, to: string): string | null {
    const inner = token.slice(open + 1, token.length - 1);
    let out = '';
    let at = 0;
    let changed = false;
    for (const item of columnItems(inner)) {
        const raw = inner.slice(item.start, item.end);
        const at1 = raw.startsWith('@') ? 1 : 0;
        if (raw.startsWith('#') || !sameName(unescapeColumnName(raw.slice(at1)), from)) continue;
        out += inner.slice(at, item.start) + raw.slice(0, at1) + escapeColumnName(to);
        at = item.end;
        changed = true;
    }
    if (!changed) return null;
    return `${token.slice(0, open + 1)}${out}${inner.slice(at)}]`;
}

/** Structured references of `table` to column `from` renamed to `to`; null when none. */
export function renameTableColumnInFormula(formula: string, table: string, from: string, to: string): string | null {
    if (!formula.includes('[')) return null;
    return replaceTokens(formula, tokenizeFormula(formula), (t) => {
        if (t.kind !== 'structured') return null;
        const body = t.bodyStart ?? t.start;
        const open = t.text.indexOf('[', body - t.start);
        if (!sameName(t.text.slice(body - t.start, open), table)) return null;
        return renamedStructured(t.text, open, from, to);
    });
}

export interface FormulaReference {
    /** The sheet named in the prefix, '' when the reference has none; external references are left out. */
    sheet: string;
    /** The reference after the prefix, as written ($ kept), with the second corner of a range. */
    ref: string;
}

function areaText(formula: string, t: FormulaToken): string {
    return formula.slice(t.bodyStart ?? t.start, t.end);
}

/** The references of a formula, a range's two corners joined ("$A$2:$A$4"). */
export function formulaReferences(formula: string): FormulaReference[] {
    const tokens = tokenizeFormula(formula).filter((t) => t.kind !== 'space');
    const out: FormulaReference[] = [];
    for (let k = 0; k < tokens.length; k += 1) {
        const t = tokens[k] as FormulaToken;
        if (t.kind !== 'ref' || t.prefix?.external) continue;
        let ref = areaText(formula, t);
        const colon = tokens[k + 1];
        const second = tokens[k + 2];
        if (colon?.text === ':' && second?.kind === 'ref' && !second.prefix && second.area?.kind === 'cell') {
            ref += `:${areaText(formula, second)}`;
            k += 2;
        }
        out.push({ sheet: t.prefix ? (t.prefix.sheets[0] as string) : '', ref });
    }
    return out;
}
