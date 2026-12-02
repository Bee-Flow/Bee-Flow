/**
 * What office_edit checks and adds around the engine, so the product does not depend on the model
 * being careful (./officeFileTools.mts calls these):
 *
 *   withSelectionSheet(ops, file, selection)   an Excel operation that names no sheet takes the sheet
 *                                              of what the person selected in that workbook
 *   checkSelection(...)                        in a turn with a selection, an edit that touches none of
 *                                              the selected items is refused before anything is stored,
 *                                              unless the call says outsideSelection: true (then the
 *                                              result's first field says so)
 *   lookHint(...)                              after a visual change of a deck or document: look once
 *                                              at the changed pages when page pictures are offered,
 *                                              else report from the result and say nothing about checking
 *
 * What an edit touched is read from the engine's answer (`changed`, the refs of every applied
 * operation) and from the operations' own targets. replace_text names no place, so an edit with one
 * is not checked against the selection.
 */
import { META_OPERATIONS, type EditDone, type Operation } from '../core/documents/officeEdit.mts';
import type { ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { rangesOverlap } from '../core/documents/ooxml/xlsx/cellRef.mts';
import { parseSheetRef, quoteSheet } from '../core/documents/ooxml/xlsx/sheetRef.mts';
import { formatFamily, type OfficeFormat } from './officeFileToolDefs.mts';

/** The person's selection of this turn, as the stored user message keeps it (usecases/ai/directChat/fileSelection.mts). */
export interface TurnSelection {
    name: string;
    version: number;
    items: string[];
    roles?: Record<string, string>;
}

/** Operations whose place in the file the call does not name. */
const UNKNOWN_REACH: ReadonlySet<string> = new Set(['replace_text']);
/** Excel operations that take a `sheet`. */
const SHEET_OPS: ReadonlySet<string> = new Set([
    'set_cells', 'format_range', 'set_column_width', 'set_row_height', 'autofit_columns', 'freeze_panes',
    'add_conditional_format', 'insert_picture', 'append_rows', 'append_column',
]);
/** Selection items that are text quotes or dragged areas: no place an edit can be checked against. */
const UNCHECKED_ROLES: ReadonlySet<string> = new Set(['quote', 'area']);
const CHIPS_SHOWN = 6;

const isDigits = (text: string): boolean => text.length > 0 && [...text].every((c) => c >= '0' && c <= '9');
const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && x.length > 0) : []);
const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function selectionFor(file: ResolvedOfficeFile, selection: TurnSelection | null | undefined): TurnSelection | null {
    return selection && sameName(selection.name, file.name) ? selection : null;
}

/** The sheet the person selected cells in, or null. */
function selectedSheet(selection: TurnSelection): string | null {
    for (const item of selection.items) {
        const ref = parseSheetRef(item);
        if (ref?.sheet) return ref.sheet;
    }
    return null;
}

const namesSheet = (op: Operation): boolean => op.sheet !== undefined
    || [op.range, ...strings(op.refs)].some((r) => typeof r === 'string' && r.includes('!'));

/** Excel operations without a sheet get the sheet of the selection in this workbook. */
export function withSelectionSheet(ops: Operation[], file: ResolvedOfficeFile, selection: TurnSelection | null | undefined): Operation[] {
    const own = formatFamily(file.format || file.name) === 'xlsx' ? selectionFor(file, selection) : null;
    const sheet = own ? selectedSheet(own) : null;
    if (!sheet) return ops;
    return ops.map((op) => (SHEET_OPS.has(op.op) && !namesSheet(op) ? { ...op, sheet } : op));
}

function excelOpRefs(op: Operation): string[] {
    const sheet = typeof op.sheet === 'string' && op.sheet ? quoteSheet(op.sheet) : null;
    const local = (ref: string) => (ref.includes('!') || !sheet ? ref : `${sheet}!${ref}`);
    const out = typeof op.range === 'string' ? [local(op.range)] : [];
    if (op.cells && typeof op.cells === 'object' && !Array.isArray(op.cells)) out.push(...Object.keys(op.cells).map(local));
    if (!out.length && !strings(op.refs).length && sheet) out.push(sheet);
    return out;
}

/** The places one operation names, or null when it names none (replace_text). */
function opRefs(op: Operation, family: OfficeFormat | null): string[] | null {
    if (META_OPERATIONS.has(op.op)) return [];
    if (UNKNOWN_REACH.has(op.op)) return null;
    const out = strings(op.refs);
    if (family === 'docx') out.push(...wordOpRefs(op));
    if (family === 'pptx' && op.slide !== undefined && op.shape !== undefined && isDigits(String(op.shape))) out.push(`s${String(op.slide)}/${String(op.shape)}`);
    if (family === 'xlsx') out.push(...excelOpRefs(op));
    return out;
}

/** A Word operation's paragraph, the paragraph a picture goes after, its table. */
function wordOpRefs(op: Operation): string[] {
    const out: string[] = [];
    if (typeof op.paragraphId === 'string' && op.paragraphId) out.push(op.paragraphId);
    if (typeof op.after === 'string' && op.after) out.push(op.after);
    if (typeof op.table === 'number' || (typeof op.table === 'string' && isDigits(op.table))) out.push(`t${op.table}`);
    return out;
}

/** Everything the edit touched, or null when an operation's place is unknown. */
export function touchedRefs(ops: readonly Operation[], outcome: Pick<EditDone, 'changed' | 'applied'>, family: OfficeFormat | null): string[] | null {
    const out = [...outcome.changed, ...outcome.applied.flatMap((a) => a.refs ?? [])];
    for (const op of ops) {
        const refs = opRefs(op, family);
        if (refs === null) return null;
        out.push(...refs);
    }
    return [...new Set(out)];
}

const paragraphKey = (ref: string): string => (ref.startsWith('p:') ? ref.slice(2) : ref);

function cellsOverlap(a: string, b: string): boolean {
    const x = parseSheetRef(a);
    const y = parseSheetRef(b);
    if (!x || !y) return a === b;
    if (x.sheet && y.sheet && !sameName(x.sheet, y.sheet)) return false;
    return !x.range || !y.range || rangesOverlap(x.range, y.range);
}

/** Whether a touched ref is (part of) a selected item, or the other way round. */
export function overlaps(selected: string, touched: string, family: OfficeFormat | null): boolean {
    if (family === 'xlsx') return cellsOverlap(selected, touched);
    if (family === 'docx' && (selected.startsWith('p:') || touched.startsWith('p:'))) return paragraphKey(selected) === paragraphKey(touched);
    if (selected === touched) return true;
    if (selected.endsWith('/bg')) return touched.startsWith(selected.slice(0, -2));
    return touched.startsWith(`${selected}!`) || selected.startsWith(`${touched}!`);
}

/** The selected items an edit can be checked against. */
function checkableItems(selection: TurnSelection): string[] {
    return selection.items.filter((item) => !UNCHECKED_ROLES.has(selection.roles?.[item] ?? '') && !item.startsWith('page:'));
}

function chips(items: readonly string[]): string {
    const shown = items.slice(0, CHIPS_SHOWN).join(', ');
    return items.length > CHIPS_SHOWN ? `${shown} and ${items.length - CHIPS_SHOWN} more` : shown;
}

export type SelectionVerdict = { ok: true; note?: string } | { ok: false; error: string };

/**
 * The selection rule: an edit in a turn with a selection changes the selection. One that touches none
 * of it is refused (nothing is stored), unless the call says the person asked for something else.
 */
export function checkSelection(
    input: { file: ResolvedOfficeFile; ops: readonly Operation[]; outcome: Pick<EditDone, 'changed' | 'applied'>; outsideSelection: boolean },
    selection: TurnSelection | null | undefined,
): SelectionVerdict {
    if (!selection) return { ok: true };
    const items = checkableItems(selection);
    if (!items.length) return { ok: true };
    const family = formatFamily(input.file.format || input.file.name);
    const own = sameName(selection.name, input.file.name);
    const touched = own ? touchedRefs(input.ops, input.outcome, family) : [];
    if (touched === null) return { ok: true };
    if (touched.some((ref) => items.some((item) => overlaps(item, ref, family)))) return { ok: true };
    const where = `${chips(items)} in ${selection.name}`;
    if (!input.outsideSelection) {
        return { ok: false, error: `The person selected ${where}. Change those, or if they asked for something else say so in your call with outsideSelection:true.` };
    }
    return { ok: true, note: `Changed outside the person's selection (${where}): say so in your answer.` };
}

/** Pages to look at after a deck edit: the slides of the changed refs, at most four in a row. */
function changedSlides(changed: readonly string[]): string | null {
    const slides = [...new Set(changed.map((ref) => (ref.startsWith('s') ? Number(ref.slice(1, ref.indexOf('/') > 0 ? ref.indexOf('/') : undefined)) : NaN)))]
        .filter((n) => Number.isInteger(n) && n > 0)
        .sort((a, b) => a - b);
    const first = slides[0];
    if (first === undefined) return null;
    const last = Math.min(slides[slides.length - 1] as number, first + 3);
    return first === last ? `${first}` : `${first}-${last}`;
}

/**
 * What to do after a visual change of a deck or a Word document. Null for any other edit, and when
 * the turn does not say whether page pictures are offered.
 */
export function lookHint(file: ResolvedOfficeFile, outcome: Pick<EditDone, 'after' | 'changed'>, pagesViewable: boolean | undefined): string | null {
    const family = formatFamily(file.format || file.name);
    if (pagesViewable === undefined || (family !== 'pptx' && family !== 'docx') || !outcome.after.length) return null;
    if (!pagesViewable) return 'No page pictures here: report the change from this result, say nothing about checking it, and never ask the person to check: they see the file beside the chat.';
    const pages = family === 'pptx' ? changedSlides(outcome.changed) : null;
    return `Look once with view_file_pages${pages ? ` pages:"${pages}"` : ' on the changed pages'}, then say in a line what you saw.`;
}
