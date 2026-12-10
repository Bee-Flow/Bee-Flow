/**
 * What an operation adds or takes away right next to the person's selection: office_edit's selection rule
 * (./officeEditGuards.mts checkSelection) holds it as inside the selection, although it names no place in it.
 *
 *   besideSelection(op, item, ref, family, clicked)
 *       addsBeside        a new picture or shape on the slide of a selected item ("put a picture next to this")
 *       slideCopyBeside   a copy of the selected item's slide, put right before or after it ("add a slide after
 *                         this one", "duplicate this slide")
 *       rowsBeside        rows inserted right above or below selected cells, or the selected rows deleted ("a row
 *                         above this one", "delete this row"); only beside an item the person selected themselves,
 *                         never beside the column under a selected header cell
 *   slideCopyOf(op) / slideCopyPlace(copy)   the slide a new slide copies and where it goes, and that place as text
 *
 * and the small readers both modules share (a deck ref's slide, digits, a name in any case).
 */
import type { Operation } from '../core/documents/officeEdit.mts';
import { MAX_ROW } from '../core/documents/ooxml/xlsx/cellRef.mts';
import { kindOf, parseSheetRef } from '../core/documents/ooxml/xlsx/sheetRef.mts';
import type { OfficeFormat } from './officeFileToolDefs.mts';

/** Deck operations that add a new object to a slide: next to a selected shape they change nothing already there. */
const ADDS_TO_SLIDE: ReadonlySet<string> = new Set(['add_picture', 'add_shape', 'add_table']);
/** Deck operations that add a copy of a slide (pptx/slideCopy.mts): right next to the selected slide they change nothing already there. */
const SLIDE_COPIES: ReadonlySet<string> = new Set(['add_slide', 'insert_slide', 'duplicate_slide', 'copy_slide']);
/** Excel operations that add or take away whole rows: on, or right above or below, the selected rows they stay with the selection. */
const ROW_OPS: ReadonlySet<string> = new Set(['insert_rows', 'delete_rows']);

export const isDigits = (text: string): boolean => text.length > 0 && [...text].every((c) => c >= '0' && c <= '9');
export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** "s4" names a whole slide. */
export const placeOfSlide = (ref: string): boolean => ref.length > 1 && ref[0] === 's' && isDigits(ref.slice(1));

/** The slide of a deck ref ("s4", "s4/7", "s4/bg" → "s4"), or null. */
function slideRef(ref: string): string | null {
    const slide = ref.split('/')[0] ?? '';
    return placeOfSlide(slide) ? slide : null;
}

/** A whole number of 0 or more, given as a number or as digits. */
function wholeNumber(raw: unknown): number | null {
    const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
    return isDigits(text) ? Number(text) : null;
}

/** A row number (1 to the last row a sheet has), as the engine reads one (xlsx/rowEditGuards.mts). */
function rowOf(raw: unknown): number | null {
    const n = wholeNumber(raw);
    return n !== null && n >= 1 && n <= MAX_ROW ? n : null;
}

/** The slide a new slide copies and the slide it goes after (0: at the start), read as pptx/slideCopy.mts reads them; null for another operation. */
export function slideCopyOf(op: Operation): { source: number; after: number } | null {
    if (!SLIDE_COPIES.has(op.op)) return null;
    const source = wholeNumber(op.slide ?? op.like ?? (op.op === 'add_slide' ? op.after : undefined));
    if (source === null) return null;
    const after = op.after === undefined || op.after === null ? source : wholeNumber(op.after);
    return after === null ? null : { source, after };
}

/** The place a new slide names: no slide that is there yet, so only slideCopyBeside can hold it. */
export function slideCopyPlace(copy: { source: number; after: number }): string {
    return `a copy of slide ${copy.source} ${copy.after === 0 ? 'at the start' : `after slide ${copy.after}`}`;
}

/** Whether an operation that adds a new object lands on the slide of a selected item. */
function addsBeside(op: Operation, selected: string, touched: string, family: OfficeFormat | null): boolean {
    if (family !== 'pptx' || !ADDS_TO_SLIDE.has(op.op)) return false;
    const slide = slideRef(selected);
    return slide !== null && slide === slideRef(touched);
}

/** Whether a new slide is a copy of the selected item's slide, put right before or after it. */
function slideCopyBeside(op: Operation, selected: string, family: OfficeFormat | null): boolean {
    const copy = family === 'pptx' ? slideCopyOf(op) : null;
    const slide = slideRef(selected);
    if (!copy || slide === null) return false;
    const n = Number(slide.slice(1));
    return copy.source === n && (copy.after === n || copy.after === n - 1);
}

/** The rows of selected cells on the sheet `touched` names (a whole sheet), or null: another sheet, a whole column. */
function selectedRows(selected: string, touched: string): { top: number; bottom: number } | null {
    const picked = parseSheetRef(selected);
    const sheet = parseSheetRef(touched);
    const range = picked?.range;
    if (!range || !picked.sheet || !sheet?.sheet || sheet.range) return null;
    return sameName(picked.sheet, sheet.sheet) && kindOf(range) !== 'columns' ? range : null;
}

/** Whether a row operation stays with the rows `covers` holds: a delete of those rows, an insert right above or below them. */
function rowsStayWith(op: Operation, covers: (row: number) => boolean): boolean {
    if (op.op === 'delete_rows') {
        const from = rowOf(op.from);
        const count = op.count === undefined ? 1 : rowOf(op.count);
        return from !== null && count !== null && covers(from) && covers(from + count - 1);
    }
    const before = op.before === undefined ? null : rowOf(op.before);
    if (before !== null) return covers(before) || covers(before - 1);
    const after = op.after === undefined ? null : rowOf(op.after);
    return after !== null && (covers(after) || covers(after + 1));
}

/** Whether a row insert or delete on the sheet `touched` names stays with selected cells there. A selected column holds no rows of its own here. */
function rowsBeside(op: Operation, selected: string, touched: string, family: OfficeFormat | null): boolean {
    if (family !== 'xlsx' || !ROW_OPS.has(op.op)) return false;
    const rows = selectedRows(selected, touched);
    return rows !== null && rowsStayWith(op, (row) => row >= rows.top && row <= rows.bottom);
}

/**
 * Whether the place `touched` an operation reaches is right next to the selected `item`, so the selection holds it.
 * `clicked`: the items the person selected themselves (not the column under a header cell).
 */
export function besideSelection(op: Operation, item: string, touched: string, family: OfficeFormat | null, clicked: ReadonlySet<string>): boolean {
    return addsBeside(op, item, touched, family) || slideCopyBeside(op, item, family) || (clicked.has(item) && rowsBeside(op, item, touched, family));
}
