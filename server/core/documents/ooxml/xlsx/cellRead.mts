/**
 * The value of a scanned cell (./sheetScan.mts) as a person would read it: shared
 * and inline strings resolved, booleans, error values, numbers, and (with the
 * styles) dates through the cell's number format in the workbook's date system.
 * The formula comes with it: a shared formula as the text it has in this very
 * cell, an array formula marked with its range.
 */
import { cellName } from './cellRef.mts';
import { shiftFormula } from './formulaRewrite.mts';
import { FormulaSyntaxError } from './formulaLexer.mts';
import { isDateFormat, serialToIso } from './numFmt.mts';
import type { CellInfo, SharedGroup } from './sheetScan.mts';
import type { StylesBook } from './styles.mts';
import { attributeValue, firstChild, textContent, type XmlElement, type XmlNode } from '../xmlSpans.mts';

export type CellKind = 'string' | 'number' | 'boolean' | 'error' | 'date' | 'empty';

export interface CellReading {
    address: string;
    kind: CellKind;
    value: string | number | boolean | null;
    formula?: string;
    /** 'array' for part of an array formula (with arrayRange), 'shared' for one cell of a shared formula. */
    formulaKind?: 'normal' | 'shared' | 'array';
    arrayRange?: string;
    numberFormat?: string;
    style: number;
}

export interface ReadEnv {
    stringAt: (index: number) => string | undefined;
    styles: StylesBook | null;
    date1904: boolean;
    shared: ReadonlyMap<string, SharedGroup>;
}

/** Text of the <t> elements below `el`, phonetic runs left out. */
export function runText(el: XmlElement): string {
    let out = '';
    const visit = (node: XmlNode): void => {
        if (node.kind !== 'element' || node.local === 'rPh') return;
        if (node.local === 't') {
            out += textContent(node);
            return;
        }
        for (const child of node.children) visit(child);
    };
    visit(el);
    return out;
}

export type RawValue = { kind: CellKind; value: string | number | boolean | null };

function typedValue(cell: CellInfo, text: string | undefined, env: ReadEnv): RawValue | null {
    switch (cell.type) {
        case 's': return { kind: 'string', value: text === undefined ? null : env.stringAt(Number(text)) ?? '' };
        case 'inlineStr': {
            const is = firstChild(cell.el, 'is');
            return { kind: 'string', value: is ? runText(is) : '' };
        }
        case 'str': return { kind: 'string', value: text ?? '' };
        case 'b': return { kind: 'boolean', value: text === '1' || text === 'true' };
        case 'e': return { kind: 'error', value: text ?? '' };
        default: return null;
    }
}

export function rawValue(cell: CellInfo, env: ReadEnv): RawValue {
    const v = firstChild(cell.el, 'v');
    const text = v ? textContent(v) : undefined;
    const typed = typedValue(cell, text, env);
    if (typed) return typed;
    if (text === undefined || text === '') return { kind: 'empty', value: null };
    const n = Number(text);
    return Number.isFinite(n) ? { kind: 'number', value: n } : { kind: 'string', value: text };
}

function sharedFormulaText(f: XmlElement, cell: CellInfo, env: ReadEnv): string {
    const group = env.shared.get(attributeValue(f, 'si') ?? '');
    if (!group?.master) return textContent(f);
    if (group.master.row === cell.row && group.master.col === cell.col) return group.formula;
    try {
        return shiftFormula(group.formula, cell.row - group.master.row, cell.col - group.master.col) ?? group.formula;
    } catch (err) {
        if (err instanceof FormulaSyntaxError) return group.formula;
        throw err;
    }
}

function withFormula(reading: CellReading, cell: CellInfo, env: ReadEnv): void {
    const f = firstChild(cell.el, 'f');
    if (!f) return;
    const t = attributeValue(f, 't');
    if (t === 'shared') {
        reading.formula = sharedFormulaText(f, cell, env);
        reading.formulaKind = 'shared';
        return;
    }
    reading.formula = textContent(f);
    reading.formulaKind = t === 'array' ? 'array' : 'normal';
    if (t === 'array') reading.arrayRange = attributeValue(f, 'ref');
}

export function readCell(cell: CellInfo, env: ReadEnv): CellReading {
    const style = cell.style ?? 0;
    const { kind, value } = rawValue(cell, env);
    const reading: CellReading = { address: cellName(cell.row, cell.col), kind, value, style };
    const fmt = env.styles?.xfNumFmt(style);
    if (fmt && fmt.id !== 0) reading.numberFormat = fmt.code ?? `#${fmt.id}`;
    if (kind === 'number' && fmt && isDateFormat(fmt.id, fmt.code)) {
        reading.kind = 'date';
        reading.value = serialToIso(value as number, env.date1904);
    }
    withFormula(reading, cell, env);
    return reading;
}

/** The plain text of a cell for header matching ('' when empty). */
export function cellText(cell: CellInfo | undefined, env: ReadEnv): string {
    if (!cell) return '';
    const { value } = rawValue(cell, env);
    return value === null ? '' : String(value);
}
