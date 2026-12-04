/**
 * The places of one worksheet that name rows by number, for rows deleted on it (./rowDelete.mts;
 * the mirror of ./rowShiftSheet.mts): the deleted rows go with their cells, rows and cells below
 * move up, and the ranges of array and shared formulas, the dimension, merged cells, hyperlinks,
 * the autoFilter and its sort, conditional formats and data validations (their x14 copies too),
 * protected ranges and the selection shrink. What lay wholly in the deleted rows is removed (a
 * merge left with one cell too), and a list left empty goes with it; a list's count follows.
 * Then the sheet's tables and the anchors of its pictures and charts. Formula texts are not
 * touched here (./formulaSites.mts).
 *
 *   worksheetDeleteSplices(source, del)        splices on the worksheet text, from one streaming walk,
 *                                              and the shared-string cells deleted with the rows
 *   assertTablesKeep(tables, del)              refuses a table that would lose its header, totals
 *                                              or every data row, or go entirely
 *   deleteInTables(draft, tables, del)         each table's ref, its autoFilter and sortState
 *   deleteInDrawings(draft, sheetPart, del)    twoCellAnchor / oneCellAnchor rows (0-based)
 *
 * Refused: a row without a number, a what-if data table, an array formula the deletion cuts
 * through (Excel refuses that too).
 */
import { cellName, parseCell, parseRange, rangeName, type CellRange } from './cellRef.mts';
import type { XlsxDraft } from './draft.mts';
import { XlsxRefusal } from './editContext.mts';
import { deletedRange, deletedRow, deletedSqref, type RowDelete } from './rowDelete.mts';
import type { TableInfo } from './tables.mts';
import { keeping, moveDrawings, setTableRef } from './rowShiftSheet.mts';
import {
    attributeValue, escapeText, removeNode, replaceSpan, setAttribute, textContent, walkXml, type Splice, type XmlElement,
} from '../xmlSpans.mts';

type Span = Pick<RowDelete, 'at' | 'by'>;

/** Lists that hold at least one child: emptied by the delete, they go too. */
const LISTS = new Set(['mergeCells', 'dataValidations', 'hyperlinks', 'conditionalFormattings', 'protectedRanges', 'ignoredErrors']);
/** Elements with a ref that goes with the rows it lies in. */
const GOES_WITH_ROWS = new Set(['mergeCell', 'hyperlink', 'autoFilter', 'sortState']);
/** Elements with a sqref that go when every piece of it is gone. */
const SQREF_OWNERS = new Set(['conditionalFormatting', 'dataValidation', 'protectedRange', 'ignoredError']);

interface List { el: XmlElement; kept: number; removed: number }

const inDeleted = (r: number, del: Span): boolean => r >= del.at && r < del.at + del.by;

class SheetDeleteWalker {
    readonly source: string;
    readonly del: Span;
    readonly splices: Splice[] = [];
    readonly removing = new Set<XmlElement>();
    readonly lists: List[] = [];
    inSheetData = false;
    dropping: XmlElement | null = null;
    /** Shared-string cells deleted with their rows: references the shared strings part loses. */
    strings = 0;

    constructor(source: string, del: Span) {
        this.source = source;
        this.del = del;
    }

    add(splice: Splice | null): void {
        if (splice) this.splices.push(splice);
    }

    open(el: XmlElement): void {
        if (this.dropping) {
            if (el.local === 'v' && el.parent?.local === 'c' && attributeValue(el.parent, 't') === 's') this.strings += 1;
            return;
        }
        if (LISTS.has(el.local) && !el.selfClosing) this.lists.push({ el, kept: 0, removed: 0 });
        if (el.depth === 1 && el.local === 'sheetData') this.inSheetData = !el.selfClosing;
        else if (this.inSheetData) this.cellData(el);
        else this.outside(el);
    }

    close(el: XmlElement): void {
        if (this.dropping && this.dropping !== el) return;
        this.dropping = null;
        if (el.depth === 1 && el.local === 'sheetData') this.inSheetData = false;
        if (!this.inSheetData && el.local === 'sqref' && !el.selfClosing) this.sqrefElement(el);
        const list = this.lists.at(-1);
        if (list?.el === el) this.closeList(this.lists.pop() as List);
        const removed = this.removing.has(el);
        if (removed) this.remove(el);
        const parent = this.lists.at(-1);
        if (parent && el.depth === parent.el.depth + 1) {
            if (removed) parent.removed += 1;
            else parent.kept += 1;
        }
    }

    /** Drop the element with every splice already made inside it. */
    remove(el: XmlElement): void {
        while (this.splices.length && (this.splices.at(-1) as Splice).start >= el.span.start) this.splices.pop();
        this.splices.push(removeNode(el));
    }

    closeList(list: List): void {
        if (!list.removed) return;
        if (!list.kept) this.removing.add(list.el);
        else if (attributeValue(list.el, 'count') !== undefined) this.add(setAttribute(this.source, list.el, 'count', String(list.kept)));
    }

    sqrefElement(el: XmlElement): void {
        const next = deletedSqref(textContent(el), this.del);
        if (next === '' && el.parent) this.removing.add(el.parent);
        else if (next) this.splices.push(replaceSpan(el.inner, escapeText(next)));
    }

    cellData(el: XmlElement): void {
        if (el.depth === 2 && el.local === 'row') return this.row(el);
        if (el.depth === 3 && el.local === 'c') {
            const cell = parseCell(attributeValue(el, 'r') ?? '');
            const row = cell ? deletedRow(cell.row, this.del) : null;
            if (cell && row !== null && row !== cell.row) this.add(setAttribute(this.source, el, 'r', cellName(row, cell.col)));
            return;
        }
        if (el.depth === 4 && el.local === 'f') this.formula(el);
    }

    row(el: XmlElement): void {
        const r = attributeValue(el, 'r');
        if (r === undefined) throw new XlsxRefusal('This sheet has rows without a row number, so rows cannot be deleted in it safely.');
        const next = deletedRow(Number(r), this.del);
        if (next === null) {
            this.removing.add(el);
            if (!el.selfClosing) this.dropping = el;
        } else if (next !== Number(r)) this.add(setAttribute(this.source, el, 'r', String(next)));
    }

    formula(el: XmlElement): void {
        const t = attributeValue(el, 't');
        if (t === 'dataTable') throw new XlsxRefusal('This sheet holds a what-if data table; deleting rows next to it is not supported.');
        const range = parseRange(attributeValue(el, 'ref') ?? '');
        if (!range) return;
        const next = deletedRange(range, this.del);
        if (t === 'array' && next !== null) {
            throw new XlsxRefusal(`The array formula in ${rangeName(range)} would be cut by the deleted rows; Excel does not allow that either.`);
        }
        if (next && next !== 'gone') this.add(setAttribute(this.source, el, 'ref', rangeName(next)));
    }

    outside(el: XmlElement): void {
        if (el.local === 'dimension') this.dimension(el);
        if (GOES_WITH_ROWS.has(el.local) || el.local === 'sortCondition') this.ranged(el);
        const sqref = attributeValue(el, 'sqref');
        const next = sqref ? deletedSqref(sqref, this.del) : null;
        if (el.local === 'selection') this.selection(el, next);
        else if (next === '' && SQREF_OWNERS.has(el.local)) this.removing.add(el);
        else if (next) this.add(setAttribute(this.source, el, 'sqref', next));
    }

    dimension(el: XmlElement): void {
        const range = parseRange(attributeValue(el, 'ref') ?? '');
        const next = range ? deletedRange(range, this.del) : null;
        if (next) this.add(setAttribute(this.source, el, 'ref', next === 'gone' ? 'A1' : rangeName(next)));
    }

    /** A merge, hyperlink, filter or sort: shrunk, or removed when its rows are gone (a sort condition takes its sort along). */
    ranged(el: XmlElement): void {
        const range = parseRange(attributeValue(el, 'ref') ?? '');
        const next = range ? deletedRange(range, this.del) : null;
        const single = (r: CellRange): boolean => r.top === r.bottom && r.left === r.right;
        const gone = next === 'gone' || (el.local === 'mergeCell' && next !== null && single(next));
        if (gone && el.local === 'sortCondition') {
            if (el.parent) this.removing.add(el.parent);
        } else if (gone) this.removing.add(el);
        else if (next) this.add(setAttribute(this.source, el, 'ref', rangeName(next)));
    }

    selection(el: XmlElement, sqref: string | null): void {
        const active = parseCell(attributeValue(el, 'activeCell') ?? '');
        const row = active ? (deletedRow(active.row, this.del) ?? this.del.at) : null;
        const moved = active && row !== null ? cellName(row, active.col) : null;
        if (active && moved && row !== active.row) this.add(setAttribute(this.source, el, 'activeCell', moved));
        if (sqref === '') this.add(setAttribute(this.source, el, 'sqref', moved ?? 'A1'));
        else if (sqref) this.add(setAttribute(this.source, el, 'sqref', sqref));
    }
}

export function worksheetDeleteSplices(source: string, del: Span, partName?: string): { splices: Splice[]; strings: number } {
    const walker = new SheetDeleteWalker(source, del);
    const state: { refusal: XlsxRefusal | null } = { refusal: null };
    walkXml(source, { open: keeping(state, (el) => walker.open(el)), close: keeping(state, (el) => walker.close(el)) }, { partName });
    if (state.refusal) throw state.refusal;
    return { splices: walker.splices, strings: walker.strings };
}

/** Refuses a table the delete would take its header row, its totals row or every data row from, or remove entirely. */
export function assertTablesKeep(tables: readonly TableInfo[], del: Span): void {
    for (const t of tables) {
        const next = deletedRange(t.ref, del);
        if (!next) continue;
        const name = t.displayName || t.name;
        if (next === 'gone') throw new XlsxRefusal(`The table "${name}" lies wholly in the rows to delete; deleting a whole table is not supported.`);
        if (t.headerRows > 0 && inDeleted(t.ref.top, del)) throw new XlsxRefusal(`The rows to delete hold the header row of the table "${name}"; that is not supported.`);
        if (t.totalsRows > 0 && inDeleted(t.ref.bottom, del)) throw new XlsxRefusal(`The rows to delete hold the totals row of the table "${name}"; that is not supported.`);
        const dataTop = t.ref.top + (t.headerRows > 0 ? 1 : 0);
        const dataBottom = t.ref.bottom - t.totalsRows;
        if (dataTop <= dataBottom && inDeleted(dataTop, del) && inDeleted(dataBottom, del)) {
            throw new XlsxRefusal(`The rows to delete hold every data row of the table "${name}"; a table keeps at least one.`);
        }
    }
}

/** Each table's ref shrunk or moved up (its filter and sort follow). */
export function deleteInTables(draft: XlsxDraft, tables: readonly TableInfo[], del: Span): void {
    for (const t of tables) {
        const ref = deletedRange(t.ref, del);
        if (ref && ref !== 'gone') setTableRef(draft, t, ref);
    }
}

/** The anchors of the pictures, shapes and charts moved up with their rows; a corner in the deleted rows lands on the first row after them. */
export function deleteInDrawings(draft: XlsxDraft, sheetPart: string, del: Span): void {
    moveDrawings(draft, sheetPart, (row) => (deletedRow(row, del) ?? del.at) - row);
}
