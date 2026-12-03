/**
 * Ranges that end at the edge of the data grow with it when rows are appended
 * below (or a column on the right), the way Excel extends them when a person types
 * next to them: the sheet's autoFilter, conditional formats and data validations
 * (their x14 extension copies too), and the print area and filter range names.
 *
 *   growSheetRanges(scan, edge)        splices on the worksheet
 *   growDefinedNames(draft, wb, sheet, edge)   splices on the workbook part (applied)
 * edge: { side: 'bottom', at: lastRow, by: n, from: left, to: right } grows every range whose
 * bottom row is `at` and whose columns overlap from..to; { side: 'right', at: lastCol, by: 1,
 * from: top, to: bottom } the same sideways.
 */
import { columnLetters, MAX_COL, MAX_ROW, parseRange, rangeName, type CellRange } from './cellRef.mts';
import type { XlsxDraft } from './draft.mts';
import { tokenizeFormula, type FormulaToken } from './formulaLexer.mts';
import type { SheetScan } from './sheetScan.mts';
import type { SheetEntry, WorkbookInfo } from './workbook.mts';
import {
    descendants, escapeText, firstChild, replaceSpan, setAttribute, textContent, type Splice, type XmlElement,
} from '../xmlSpans.mts';

export interface Edge {
    side: 'bottom' | 'right';
    at: number;
    by: number;
    from: number;
    to: number;
}

function grown(range: CellRange, edge: Edge): CellRange | null {
    if (edge.side === 'bottom') {
        if (range.bottom !== edge.at || range.bottom === MAX_ROW || range.right < edge.from || range.left > edge.to) return null;
        return { ...range, bottom: range.bottom + edge.by };
    }
    if (range.right !== edge.at || range.right === MAX_COL || range.bottom < edge.from || range.top > edge.to) return null;
    return { ...range, right: range.right + edge.by };
}

/** A space-separated list of ranges with the ones at the edge grown; null when none is. */
export function growSqref(sqref: string, edge: Edge): string | null {
    let changed = false;
    const out = sqref.split(' ').map((piece) => {
        const range = piece ? parseRange(piece) : null;
        const next = range ? grown(range, edge) : null;
        if (!next) return piece;
        changed = true;
        return rangeName(next);
    });
    return changed ? out.join(' ') : null;
}

function attributeSplice(source: string, el: XmlElement, name: string, edge: Edge): Splice | null {
    const value = el.attributes.find((a) => a.name === name)?.value;
    const next = value ? growSqref(value, edge) : null;
    return next ? setAttribute(source, el, name, next) : null;
}

/** The sheet's autoFilter grown at the edge. */
export function growAutoFilter(scan: SheetScan, edge: Edge): Splice[] {
    const filter = firstChild(scan.root, 'autoFilter');
    const splice = filter ? attributeSplice(scan.source, filter, 'ref', edge) : null;
    return splice ? [splice] : [];
}

export function growSheetRanges(scan: SheetScan, edge: Edge): Splice[] {
    const splices: Splice[] = growAutoFilter(scan, edge);
    const add = (s: Splice | null): void => {
        if (s) splices.push(s);
    };
    for (const el of descendants(scan.root)) {
        if (el.local === 'conditionalFormatting' || el.local === 'dataValidation') add(attributeSplice(scan.source, el, 'sqref', edge));
        if (el.local === 'sqref' && !el.selfClosing) {
            const next = growSqref(textContent(el), edge);
            if (next) splices.push(replaceSpan(el.inner, escapeText(next)));
        }
    }
    return splices;
}

function sameSheet(t: FormulaToken, sheet: string): boolean {
    return Boolean(t.prefix && !t.prefix.external && t.prefix.sheets.length === 1 && (t.prefix.sheets[0] as string).toLowerCase() === sheet.toLowerCase());
}

/** A defined name's formula with its ranges on `sheet` grown at the edge; null when none is. */
function grownNameFormula(formula: string, sheet: string, edge: Edge): string | null {
    const tokens = tokenizeFormula(formula);
    let out = '';
    let at = 0;
    for (let k = 0; k + 2 < tokens.length; k += 1) {
        const a = tokens[k] as FormulaToken;
        const colon = tokens[k + 1] as FormulaToken;
        const b = tokens[k + 2] as FormulaToken;
        if (!sameSheet(a, sheet) || colon.text !== ':' || b.prefix || a.area?.kind !== 'cell' || b.area?.kind !== 'cell') continue;
        const range = { top: a.area.a.row, left: a.area.a.col, bottom: b.area.a.row, right: b.area.a.col };
        const next = grown(range, edge);
        if (!next) continue;
        const corner = edge.side === 'bottom' ? `${b.text.slice(0, b.text.length - String(range.bottom).length)}${next.bottom}` : null;
        out += formula.slice(at, b.start) + (corner ?? rightCorner(b.text, next.right));
        at = b.end;
        k += 2;
    }
    return at ? out + formula.slice(at) : null;
}

function rightCorner(text: string, col: number): string {
    const abs = text.startsWith('$');
    const body = abs ? text.slice(1) : text;
    let i = 0;
    while (i < body.length && body.charCodeAt(i) >= 65) i += 1;
    return `${abs ? '$' : ''}${columnLetters(col)}${body.slice(i)}`;
}

const GROWING_NAMES = new Set(['_xlnm.print_area', '_xlnm._filterdatabase']);

/** The print area and filter range names of `sheet` grown at the edge. */
export function growDefinedNames(draft: XlsxDraft, wb: WorkbookInfo, sheet: SheetEntry, edge: Edge): void {
    const doc = draft.xml(wb.part);
    const list = firstChild(doc.root, 'definedNames');
    if (!list) return;
    const splices: Splice[] = [];
    for (const el of descendants(list, 'definedName')) {
        const name = el.attributes.find((a) => a.name === 'name')?.value.toLowerCase() ?? '';
        const local = el.attributes.find((a) => a.name === 'localSheetId')?.value;
        if (!GROWING_NAMES.has(name) || Number(local) !== sheet.index || el.selfClosing) continue;
        const next = grownNameFormula(textContent(el), sheet.name, edge);
        if (next) splices.push(replaceSpan(el.inner, escapeText(next)));
    }
    if (splices.length) draft.splice(wb.part, splices);
}
