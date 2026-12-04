/**
 * The places of one worksheet that name rows by number, moved for rows inserted on it
 * (./rowShift.mts): row and cell numbers, the ranges of array and shared formulas, the
 * dimension, merged cells, hyperlinks, the autoFilter and its sort, conditional formats and
 * data validations (their x14 copies too), the selection; then the sheet's tables and the
 * anchors of its pictures and charts. Formula texts are not touched here (./formulaSites.mts).
 *
 *   worksheetShiftSplices(source, ins)        splices on the worksheet text, from one streaming walk
 *   shiftTables(draft, tables, ins)           each table's ref, its autoFilter and sortState
 *   shiftDrawings(draft, sheetPart, ins)      twoCellAnchor / oneCellAnchor rows (0-based)
 *
 * Refused: a row without a number (rows after it could not be told apart), a what-if data
 * table, and an array formula the new rows would cut through (Excel refuses that too).
 */
import { cellName, parseCell, parseRange, rangeName, type CellRange } from './cellRef.mts';
import type { XlsxDraft } from './draft.mts';
import { XlsxRefusal } from './editContext.mts';
import { shiftedRange, shiftedRow, shiftedSqref, type RowInsert } from './rowShift.mts';
import type { TableInfo } from './tables.mts';
import { relTypeIs } from './workbook.mts';
import {
    attributeValue, childElements, escapeText, firstChild, replaceSpan, setAttribute, textContent, walkXml, type Splice, type XmlElement,
} from '../xmlSpans.mts';

/** Elements whose sqref (and x14 sqref child) grows with `extend`: the rules over a block of data. */
const DATA_RULES = new Set(['conditionalFormatting', 'dataValidation']);
/** Elements outside sheetData with a ref attribute that moves but never grows by `extend`. */
const FIXED_REFS = new Set(['dimension', 'mergeCell', 'hyperlink']);

type Insert = Pick<RowInsert, 'at' | 'by' | 'extend'>;

function shiftedCellText(text: string, ins: Insert): string | null {
    const cell = parseCell(text);
    if (!cell) return null;
    const row = shiftedRow(cell.row, ins);
    return row === cell.row ? null : cellName(row, cell.col);
}

function rangeAttribute(source: string, el: XmlElement, name: string, ins: Insert, extend: boolean): Splice | null {
    const value = attributeValue(el, name);
    const range = value ? parseRange(value) : null;
    const next = range ? shiftedRange(range, ins, { extend }) : null;
    return next ? setAttribute(source, el, name, rangeName(next)) : null;
}

class SheetShiftWalker {
    readonly source: string;
    readonly ins: Insert;
    readonly splices: Splice[] = [];
    inSheetData = false;

    constructor(source: string, ins: Insert) {
        this.source = source;
        this.ins = ins;
    }

    add(splice: Splice | null): void {
        if (splice) this.splices.push(splice);
    }

    open(el: XmlElement): void {
        if (el.depth === 1 && el.local === 'sheetData') this.inSheetData = !el.selfClosing;
        else if (this.inSheetData) this.cellData(el);
        else this.outside(el);
    }

    close(el: XmlElement): void {
        if (el.depth === 1 && el.local === 'sheetData') this.inSheetData = false;
        if (this.inSheetData || el.local !== 'sqref' || el.selfClosing) return;
        const extend = DATA_RULES.has(el.parent?.local ?? '') && this.ins.extend;
        const next = shiftedSqref(textContent(el), this.ins, { extend });
        if (next) this.splices.push(replaceSpan(el.inner, escapeText(next)));
    }

    cellData(el: XmlElement): void {
        if (el.depth === 2 && el.local === 'row') return this.row(el);
        if (el.depth === 3 && el.local === 'c') {
            const r = attributeValue(el, 'r');
            const next = r ? shiftedCellText(r, this.ins) : null;
            if (next) this.add(setAttribute(this.source, el, 'r', next));
            return;
        }
        if (el.depth === 4 && el.local === 'f') this.formula(el);
    }

    row(el: XmlElement): void {
        const r = attributeValue(el, 'r');
        if (r === undefined) throw new XlsxRefusal('This sheet has rows without a row number, so rows cannot be inserted in it safely.');
        const next = shiftedRow(Number(r), this.ins);
        if (next !== Number(r)) this.add(setAttribute(this.source, el, 'r', String(next)));
    }

    formula(el: XmlElement): void {
        const t = attributeValue(el, 't');
        if (t === 'dataTable') throw new XlsxRefusal('This sheet holds a what-if data table; inserting rows next to it is not supported.');
        const ref = attributeValue(el, 'ref');
        if (!ref) return;
        const range = parseRange(ref);
        if (t === 'array' && range && range.top < this.ins.at && range.bottom >= this.ins.at) {
            throw new XlsxRefusal(`The array formula in ${rangeName(range)} would be cut in two by the new rows; Excel does not allow that either.`);
        }
        this.add(rangeAttribute(this.source, el, 'ref', this.ins, false));
    }

    outside(el: XmlElement): void {
        if (FIXED_REFS.has(el.local)) this.add(rangeAttribute(this.source, el, 'ref', this.ins, false));
        if (el.local === 'autoFilter' || el.local === 'sortState' || el.local === 'sortCondition') this.add(rangeAttribute(this.source, el, 'ref', this.ins, this.ins.extend));
        const sqref = attributeValue(el, 'sqref');
        if (sqref) {
            const next = shiftedSqref(sqref, this.ins, { extend: DATA_RULES.has(el.local) && this.ins.extend });
            if (next) this.add(setAttribute(this.source, el, 'sqref', next));
        }
        const active = el.local === 'selection' ? attributeValue(el, 'activeCell') : undefined;
        const nextActive = active ? shiftedCellText(active, this.ins) : null;
        if (nextActive) this.add(setAttribute(this.source, el, 'activeCell', nextActive));
    }
}

/** A visitor step whose refusal is kept for after the walk (the walker reports anything thrown inside it as damaged XML). */
export function keeping(state: { refusal: XlsxRefusal | null }, step: (el: XmlElement) => void): (el: XmlElement) => void {
    return (el) => {
        if (state.refusal) return;
        try {
            step(el);
        } catch (err) {
            if (!(err instanceof XlsxRefusal)) throw err;
            state.refusal = err;
        }
    };
}

export function worksheetShiftSplices(source: string, ins: Insert, partName?: string): Splice[] {
    const walker = new SheetShiftWalker(source, ins);
    const state: { refusal: XlsxRefusal | null } = { refusal: null };
    walkXml(source, { open: keeping(state, (el) => walker.open(el)), close: keeping(state, (el) => walker.close(el)) }, { partName });
    if (state.refusal) throw state.refusal;
    return walker.splices;
}

/** The table's new ref written; its autoFilter covers the rows above the totals row, its sort the data rows. */
export function setTableRef(draft: XlsxDraft, t: TableInfo, ref: CellRange): void {
    const doc = draft.xml(t.part);
    const splices: Splice[] = [setAttribute(doc.source, doc.root, 'ref', rangeName(ref))];
    const filter = firstChild(doc.root, 'autoFilter');
    if (filter) splices.push(setAttribute(doc.source, filter, 'ref', rangeName({ ...ref, bottom: ref.bottom - t.totalsRows })));
    const sort = firstChild(filter ?? doc.root, 'sortState') ?? firstChild(doc.root, 'sortState');
    const sortRange = sort ? parseRange(attributeValue(sort, 'ref') ?? '') : null;
    if (sort && sortRange) {
        const rows = { top: ref.top + (t.headerRows > 0 ? 1 : 0), bottom: ref.bottom - t.totalsRows };
        splices.push(setAttribute(doc.source, sort, 'ref', rangeName({ ...sortRange, ...rows })));
    }
    draft.splice(t.part, splices);
}

/** Each table's ref moved or grown. */
export function shiftTables(draft: XlsxDraft, tables: readonly TableInfo[], ins: Insert): number {
    let changed = 0;
    for (const t of tables) {
        const ref = shiftedRange(t.ref, ins, { extend: ins.extend && t.totalsRows === 0 });
        if (!ref) continue;
        setTableRef(draft, t, ref);
        changed += 1;
    }
    return changed;
}

/** How far a row (1-based) moves. */
export type RowDelta = (row: number) => number;

/** The splice of one anchor corner's 0-based <row>, moved by `delta` (or `force`). */
function cornerSplice(corner: XmlElement | undefined, delta: RowDelta, force: number | null): { splice: Splice | null; moved: number } {
    const rowEl = corner ? firstChild(corner, 'row') : undefined;
    if (!rowEl || rowEl.selfClosing) return { splice: null, moved: 0 };
    const index = Number(textContent(rowEl));
    if (!Number.isInteger(index)) return { splice: null, moved: 0 };
    const moved = force ?? delta(index + 1);
    return { splice: moved ? replaceSpan(rowEl.inner, String(Math.max(0, index + moved))) : null, moved };
}

function anchorSplices(anchor: XmlElement, delta: RowDelta): Splice[] {
    const editAs = attributeValue(anchor, 'editAs');
    if (anchor.local === 'absoluteAnchor' || editAs === 'absolute') return [];
    const from = cornerSplice(firstChild(anchor, 'from'), delta, null);
    const to = anchor.local === 'twoCellAnchor' ? cornerSplice(firstChild(anchor, 'to'), delta, editAs === 'oneCell' ? from.moved : null) : { splice: null };
    return [from.splice, to.splice].filter((s): s is Splice => s !== null);
}

/** The anchors of the pictures, shapes and charts on the sheet moved with the rows they sit on (`delta` per 1-based row). */
export function moveDrawings(draft: XlsxDraft, sheetPart: string, delta: RowDelta): void {
    for (const rel of draft.relationships(sheetPart)) {
        if (rel.external || !rel.partName || !relTypeIs(rel.type, 'drawing') || !draft.hasPart(rel.partName)) continue;
        const doc = draft.xml(rel.partName);
        const splices = childElements(doc.root).flatMap((anchor) => anchorSplices(anchor, delta));
        if (splices.length) draft.splice(rel.partName, splices);
    }
}

/** The anchors moved down with the rows they sit on. */
export function shiftDrawings(draft: XlsxDraft, sheetPart: string, ins: Insert): void {
    moveDrawings(draft, sheetPart, (row) => shiftedRow(row, ins) - row);
}
