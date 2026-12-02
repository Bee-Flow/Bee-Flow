/**
 * A tokenizer for Excel formulas as a workbook file stores them (A1 style, no
 * leading "="): string literals, numbers, booleans, error literals, cell and range
 * references with their sheet prefix (quoted, 3D, or naming another workbook),
 * whole-column and whole-row ranges, defined names, function names, structured
 * table references and operators. Every token carries its [start, end) offsets in
 * the formula text, so a rewrite changes only the tokens it means to.
 *
 *   tokenizeFormula('SUM(\'My Sheet\'!$A$1:A3)*Table1[Amount]')
 *   -> function SUM, paren, ref (prefix My Sheet, cell A1 absolute), operator ':', ref A3,
 *      paren, operator '*', structured Table1[Amount]
 *
 * An unterminated string, quoted name or bracket, or unbalanced parentheses throw a
 * FormulaSyntaxError: the caller refuses the formula with a plain sentence.
 */
import { columnIndex, parseCell, type CellAddress } from './cellRef.mts';

export class FormulaSyntaxError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'FormulaSyntaxError';
    }
}

/** A sheet prefix with its "!": Sheet1!, 'My Sheet'!, Jan:Mar!, [1]Sheet1!, '[Book.xlsx]Data'!. */
export interface RefPrefix {
    start: number;
    end: number;
    /** One name, or the two ends of a 3D reference. */
    sheets: string[];
    /** The prefix names another workbook ([1], [Book.xlsx]). */
    external: boolean;
}

export type RefArea =
    | { kind: 'cell'; a: CellAddress }
    | { kind: 'columns'; a: { col: number; abs: boolean }; b: { col: number; abs: boolean } }
    | { kind: 'rows'; a: { row: number; abs: boolean }; b: { row: number; abs: boolean } };

export type TokenKind =
    | 'string' | 'number' | 'bool' | 'error' | 'ref' | 'name' | 'function' | 'structured'
    | 'operator' | 'open' | 'close' | 'brace' | 'separator' | 'space';

export interface FormulaToken {
    kind: TokenKind;
    start: number;
    end: number;
    text: string;
    /** On ref, name, error (Sheet1!#REF!) and structured tokens that have one. */
    prefix?: RefPrefix;
    /** The reference without its prefix, on ref tokens. */
    area?: RefArea;
    /** Offset where the part after the prefix starts. */
    bodyStart?: number;
}

const ERRORS = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA', '#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#UNKNOWN!', '#CONNECT!', '#BUSY!', '#PYTHON!', '#EXTERNAL!'];
const OPERATOR_CHARS = '+-*/^&=<>%@:#';
const SINGLE_CHAR_KINDS: Readonly<Record<string, TokenKind>> = { '(': 'open', ')': 'close', '{': 'brace', '}': 'brace', ',': 'separator', ';': 'separator' };

function isWordChar(ch: string | undefined): boolean {
    if (ch === undefined) return false;
    const code = ch.charCodeAt(0);
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) return true;
    return ch === '_' || ch === '.' || ch === '\\' || ch === '?' || ch === '$' || code > 127;
}

function isDigitChar(ch: string | undefined): boolean {
    return ch !== undefined && ch >= '0' && ch <= '9';
}

function isSpace(ch: string | undefined): boolean {
    return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t';
}

/** The index after the quote that closes a run opened at `open` (a doubled quote is an escaped one). */
function closingQuote(text: string, open: number, quote: string): number {
    let i = open + 1;
    while (i < text.length) {
        if (text[i] === quote) {
            if (text[i + 1] === quote) {
                i += 2;
                continue;
            }
            return i + 1;
        }
        i += 1;
    }
    throw new FormulaSyntaxError('A quote in the formula is never closed.');
}

/** The index after the "]" that closes the bracket group at `open` (nested groups, ' escapes). */
export function closingBracket(text: string, open: number): number {
    let depth = 0;
    let i = open;
    while (i < text.length) {
        const ch = text[i];
        if (ch === "'") {
            i += 2;
            continue;
        }
        if (ch === '[') depth += 1;
        if (ch === ']') {
            depth -= 1;
            if (depth === 0) return i + 1;
        }
        i += 1;
    }
    throw new FormulaSyntaxError('A "[" in the formula is never closed.');
}

function wordEnd(text: string, start: number): number {
    let i = start;
    while (isWordChar(text[i])) i += 1;
    return i;
}

function splitSheets(inner: string): { sheets: string[]; external: boolean } {
    const external = inner.startsWith('[');
    const name = external ? inner.slice(inner.indexOf(']') + 1) : inner;
    const colon = name.indexOf(':');
    return { sheets: colon < 0 ? [name] : [name.slice(0, colon), name.slice(colon + 1)], external };
}

class Lexer {
    readonly text: string;
    readonly tokens: FormulaToken[] = [];
    i = 0;

    constructor(text: string) {
        this.text = text;
    }

    push(kind: TokenKind, start: number, end: number, extra: Partial<FormulaToken> = {}): void {
        this.tokens.push({ kind, start, end, text: this.text.slice(start, end), ...extra });
        this.i = end;
    }

    run(): FormulaToken[] {
        while (this.i < this.text.length) this.step();
        return this.tokens;
    }

    step(): void {
        const { text, i } = this;
        const ch = text[i] as string;
        const single = SINGLE_CHAR_KINDS[ch];
        if (single) return this.push(single, i, i + 1);
        if (isSpace(ch)) return this.push('space', i, this.spaceEnd(i));
        if (ch === '"') return this.push('string', i, closingQuote(text, i, '"'));
        if (ch === "'") return this.quotedPrefix(i);
        const error = ch === '#' ? this.errorAt(i) : undefined;
        if (error) return this.push('error', i, i + error.length);
        if (ch === '[') return this.bracket(i);
        if (isDigitChar(ch) || (ch === '.' && isDigitChar(text[i + 1]))) return this.numberOrRows(i);
        if (isWordChar(ch)) return this.word(i);
        if (OPERATOR_CHARS.includes(ch)) return this.operator(i);
        throw new FormulaSyntaxError(`The formula has a character that does not belong there: ${ch}`);
    }

    spaceEnd(start: number): number {
        let i = start;
        while (isSpace(this.text[i])) i += 1;
        return i;
    }

    errorAt(i: number): string | undefined {
        const upper = this.text.slice(i, i + 14).toUpperCase();
        return ERRORS.find((e) => upper.startsWith(e));
    }

    operator(i: number): void {
        const two = this.text.slice(i, i + 2);
        this.push('operator', i, i + (two === '<=' || two === '>=' || two === '<>' ? 2 : 1));
    }

    quotedPrefix(i: number): void {
        const close = closingQuote(this.text, i, "'");
        if (this.text[close] !== '!') throw new FormulaSyntaxError('A quoted sheet name must be followed by "!".');
        const inner = this.text.slice(i + 1, close - 1).split("''").join("'");
        this.body({ start: i, end: close + 1, ...splitSheets(inner) });
    }

    bracket(i: number): void {
        const end = closingBracket(this.text, i);
        const after = wordEnd(this.text, end);
        if (after > end && this.text[after] === '!') {
            this.body({ start: i, end: after + 1, ...splitSheets(this.text.slice(i, after)) });
            return;
        }
        this.push('structured', i, end);
    }

    numberOrRows(i: number): void {
        const rows = this.rowRange(i);
        if (rows) return this.push('ref', i, rows.end, { area: rows.area, bodyStart: i });
        let j = i;
        while (isDigitChar(this.text[j]) || this.text[j] === '.') j += 1;
        if (this.text[j] === 'E' || this.text[j] === 'e') {
            const sign = this.text[j + 1] === '+' || this.text[j + 1] === '-' ? 1 : 0;
            if (isDigitChar(this.text[j + 1 + sign])) {
                j += 1 + sign;
                while (isDigitChar(this.text[j])) j += 1;
            }
        }
        this.push('number', i, j);
    }

    /** "1:5" or "$1:$5" at `i`. */
    rowRange(i: number): { end: number; area: RefArea } | null {
        const firstEnd = wordEnd(this.text, i);
        if (this.text[firstEnd] !== ':') return null;
        const secondEnd = wordEnd(this.text, firstEnd + 1);
        const a = rowPart(this.text.slice(i, firstEnd));
        const b = rowPart(this.text.slice(firstEnd + 1, secondEnd));
        return a && b ? { end: secondEnd, area: { kind: 'rows', a, b } } : null;
    }

    columnRange(i: number, firstEnd: number): { end: number; area: RefArea } | null {
        if (this.text[firstEnd] !== ':') return null;
        const secondEnd = wordEnd(this.text, firstEnd + 1);
        const a = columnPart(this.text.slice(i, firstEnd));
        const b = columnPart(this.text.slice(firstEnd + 1, secondEnd));
        return a && b ? { end: secondEnd, area: { kind: 'columns', a, b } } : null;
    }

    word(i: number): void {
        const rows = this.text[i] === '$' && isDigitChar(this.text[i + 1]) ? this.rowRange(i) : null;
        if (rows) return this.push('ref', i, rows.end, { area: rows.area, bodyStart: i });
        const end = wordEnd(this.text, i);
        const next = this.text[end];
        if (next === '!') return this.body({ start: i, end: end + 1, sheets: [this.text.slice(i, end)], external: false });
        if (next === ':' && this.threeD(i, end)) return;
        if (next === '(') return this.push('function', i, end);
        if (next === '[') return this.push('structured', i, closingBracket(this.text, end));
        this.reference(i, end, undefined);
    }

    /** Jan:Mar!A1 */
    threeD(i: number, end: number): boolean {
        const secondEnd = wordEnd(this.text, end + 1);
        if (this.text[secondEnd] !== '!' || secondEnd === end + 1) return false;
        this.body({ start: i, end: secondEnd + 1, sheets: [this.text.slice(i, end), this.text.slice(end + 1, secondEnd)], external: false });
        return true;
    }

    /** What follows a sheet prefix: a reference, a name, or #REF!. */
    body(prefix: RefPrefix): void {
        const at = prefix.end;
        const error = this.text[at] === '#' ? this.errorAt(at) : undefined;
        if (error) return this.push('error', prefix.start, at + error.length, { prefix, bodyStart: at });
        const rows = isDigitChar(this.text[at]) || this.text[at] === '$' ? this.rowRange(at) : null;
        if (rows) return this.push('ref', prefix.start, rows.end, { prefix, area: rows.area, bodyStart: at });
        const end = wordEnd(this.text, at);
        if (end === at) throw new FormulaSyntaxError('A sheet name in the formula is not followed by a cell or a name.');
        if (this.text[end] === '[') return this.push('structured', prefix.start, closingBracket(this.text, end), { prefix, bodyStart: at });
        this.reference(at, end, prefix);
    }

    reference(at: number, end: number, prefix: RefPrefix | undefined): void {
        const start = prefix ? prefix.start : at;
        const columns = this.columnRange(at, end);
        if (columns) return this.push('ref', start, columns.end, { prefix, area: columns.area, bodyStart: at });
        const word = this.text.slice(at, end);
        const cell = parseCell(word);
        if (cell) return this.push('ref', start, end, { prefix, area: { kind: 'cell', a: cell }, bodyStart: at });
        const upper = word.toUpperCase();
        if (!prefix && (upper === 'TRUE' || upper === 'FALSE')) return this.push('bool', start, end);
        this.push('name', start, end, { prefix, bodyStart: at });
    }
}

function rowPart(text: string): { row: number; abs: boolean } | null {
    const abs = text.startsWith('$');
    const digits = abs ? text.slice(1) : text;
    if (!digits || digits[0] === '0') return null;
    for (const ch of digits) if (!isDigitChar(ch)) return null;
    const row = Number(digits);
    return row <= 1_048_576 ? { row, abs } : null;
}

function columnPart(text: string): { col: number; abs: boolean } | null {
    const abs = text.startsWith('$');
    const col = columnIndex(abs ? text.slice(1) : text);
    return col ? { col, abs } : null;
}

function checkParentheses(tokens: FormulaToken[]): void {
    let depth = 0;
    for (const t of tokens) {
        if (t.kind === 'open') depth += 1;
        if (t.kind === 'close') depth -= 1;
        if (depth < 0) throw new FormulaSyntaxError('The formula closes a parenthesis that was never opened.');
    }
    if (depth !== 0) throw new FormulaSyntaxError('The formula opens a parenthesis that is never closed.');
}

/** The tokens of a formula (without a leading "="). Throws FormulaSyntaxError. */
export function tokenizeFormula(text: string): FormulaToken[] {
    const tokens = new Lexer(text).run();
    checkParentheses(tokens);
    return tokens;
}
