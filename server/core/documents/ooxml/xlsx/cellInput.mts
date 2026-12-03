/**
 * What an operation may write into a cell, checked and normalised before anything
 * changes, and the <c> element that holds it.
 *
 *   readCellInput(raw, address)   a CellInput, or a plain sentence saying what is wrong:
 *       "text" | 12.5 | true | null          a value (null empties the cell, its format stays)
 *       { formula: "=B2*C2" }                a formula; Excel computes it when the file opens
 *       { value: 12.5, numberFormat: "0.00" } a value shown with a number format
 *       { date: "2026-01-31" }               a date (or "2026-01-31T14:30"), stored as Excel's
 *                                            serial number, shown as a date
 *   cellXml(prefix, address, style, input, strings)   the <c> element
 */
import { stripInvalidXmlChars } from '../xmlEscape.mts';
import { escapeText } from '../xmlSpans.mts';
import { FormulaSyntaxError, tokenizeFormula } from './formulaLexer.mts';
import { isoToSerial } from './numFmt.mts';
import { tElement, type SharedStringsWriter } from './sharedStrings.mts';

export type CellContent =
    | { kind: 'number'; value: number }
    | { kind: 'string'; value: string }
    | { kind: 'bool'; value: boolean }
    | { kind: 'empty' }
    | { kind: 'formula'; formula: string }
    | { kind: 'date'; iso: string };

export interface CellInput {
    content: CellContent;
    numberFormat?: string;
}

const MAX_TEXT = 32_767;
const MAX_FORMULA = 8_192;

/** True when the text still holds a privacy placeholder such as [person_1]. */
export function containsShieldToken(text: string): boolean {
    let open = text.indexOf('[');
    while (open >= 0) {
        const close = text.indexOf(']', open + 1);
        if (close < 0) return false;
        const inner = text.slice(open + 1, close);
        const underscore = inner.lastIndexOf('_');
        const word = inner.slice(0, underscore);
        const digits = inner.slice(underscore + 1);
        if (underscore > 0 && isLowerWord(word) && isDigits(digits)) return true;
        open = text.indexOf('[', open + 1);
    }
    return false;
}

function isLowerWord(text: string): boolean {
    for (const ch of text) if (!((ch >= 'a' && ch <= 'z') || ch === '_')) return false;
    return text.length > 0;
}

function isDigits(text: string): boolean {
    for (const ch of text) if (ch < '0' || ch > '9') return false;
    return text.length > 0;
}

function shieldProblem(address: string, text: string): string | null {
    return containsShieldToken(text)
        ? `The value for ${address} still contains a privacy placeholder (such as [person_1]) instead of the real text, so it was not written.`
        : null;
}

export function readFormula(address: string, raw: unknown): { formula: string } | { problem: string } {
    if (typeof raw !== 'string' || !raw.trim()) return { problem: `The formula for ${address} is empty.` };
    const formula = stripInvalidXmlChars(raw.trim().startsWith('=') ? raw.trim().slice(1) : raw.trim());
    if (formula.length > MAX_FORMULA) return { problem: `The formula for ${address} is longer than Excel allows (${MAX_FORMULA} characters).` };
    const shield = shieldProblem(address, formula);
    if (shield) return { problem: shield };
    try {
        tokenizeFormula(formula);
    } catch (err) {
        if (err instanceof FormulaSyntaxError) return { problem: `The formula for ${address} cannot be read: ${err.message}` };
        throw err;
    }
    return { formula };
}

function readScalar(address: string, raw: unknown): CellContent | string {
    if (raw === null || raw === undefined || raw === '') return { kind: 'empty' };
    if (typeof raw === 'boolean') return { kind: 'bool', value: raw };
    if (typeof raw === 'number') return Number.isFinite(raw) ? { kind: 'number', value: raw } : `The value for ${address} is not a usable number.`;
    if (typeof raw !== 'string') return `The value for ${address} must be text, a number, true/false, a formula or a date.`;
    const text = stripInvalidXmlChars(raw);
    if (text.length > MAX_TEXT) return `The text for ${address} is longer than a cell can hold (${MAX_TEXT} characters).`;
    return shieldProblem(address, text) ?? { kind: 'string', value: text };
}

function readNumberFormat(address: string, raw: unknown): string | undefined | { problem: string } {
    if (raw === undefined) return undefined;
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 255) return { problem: `The number format for ${address} must be a format code such as 0.00 or dd-mm-yyyy.` };
    return raw;
}

function readObject(address: string, raw: Record<string, unknown>): CellInput | string {
    const numberFormat = readNumberFormat(address, raw.numberFormat);
    if (typeof numberFormat === 'object') return numberFormat.problem;
    if ('formula' in raw) {
        const f = readFormula(address, raw.formula);
        return 'problem' in f ? f.problem : { content: { kind: 'formula', formula: f.formula }, numberFormat };
    }
    if ('date' in raw) {
        if (typeof raw.date !== 'string' || isoToSerial(raw.date, false) === null) return `The date for ${address} must be written as YYYY-MM-DD (optionally with THH:MM), on or after 1900-01-01.`;
        return { content: { kind: 'date', iso: raw.date.trim() }, numberFormat };
    }
    if ('value' in raw) {
        const content = readScalar(address, raw.value);
        return typeof content === 'string' ? content : { content, numberFormat };
    }
    return `The value for ${address} must be text, a number, true/false, { formula }, { date } or { value, numberFormat }.`;
}

/** A checked cell input, or the sentence that says why it cannot be written. */
export function readCellInput(raw: unknown, address: string): CellInput | string {
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) return readObject(address, raw as Record<string, unknown>);
    const content = readScalar(address, raw);
    return typeof content === 'string' ? content : { content };
}

function formatNumber(n: number): string {
    return Object.is(n, -0) ? '0' : String(n);
}

export interface CellXmlOptions {
    prefix: string;
    address: string;
    style: number | null;
    /** Other attributes of the cell to keep, raw (` ph="1"`). */
    extra?: string;
    strings: SharedStringsWriter | null;
    date1904: boolean;
}

function contentXml(o: CellXmlOptions, content: CellContent): { type: string; inner: string } {
    const p = o.prefix;
    switch (content.kind) {
        case 'number': return { type: '', inner: `<${p}v>${formatNumber(content.value)}</${p}v>` };
        case 'bool': return { type: 'b', inner: `<${p}v>${content.value ? 1 : 0}</${p}v>` };
        case 'formula': return { type: '', inner: `<${p}f>${escapeText(content.formula)}</${p}f>` };
        case 'date': return { type: '', inner: `<${p}v>${formatNumber(isoToSerial(content.iso, o.date1904) as number)}</${p}v>` };
        case 'empty': return { type: '', inner: '' };
        default: break;
    }
    if (o.strings) return { type: 's', inner: `<${p}v>${o.strings.reference(content.value)}</${p}v>` };
    return { type: 'inlineStr', inner: `<${p}is>${tElement(p, content.value)}</${p}is>` };
}

/** The <c> element for `content` at `address` with cellXfs index `style`. */
export function cellXml(o: CellXmlOptions, content: CellContent): string {
    const { type, inner } = contentXml(o, content);
    const s = o.style !== null && o.style !== 0 ? ` s="${o.style}"` : '';
    const t = type ? ` t="${type}"` : '';
    const tag = `${o.prefix}c`;
    return inner ? `<${tag} r="${o.address}"${s}${t}${o.extra ?? ''}>${inner}</${tag}>` : `<${tag} r="${o.address}"${s}${t}${o.extra ?? ''}/>`;
}
