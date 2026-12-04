/**
 * What office_edit checks and adds around the engine, so the product does not depend on the model
 * being careful (./officeFileTools.mts calls these):
 *
 *   withSelectionSheet(ops, file, selection)   an Excel operation that names no sheet takes the sheet
 *                                              of what the person selected in that workbook
 *   checkSelection(...)                        in a turn with a selection, every operation stays inside
 *                                              it (a selected slide holds its shapes, a selected header
 *                                              cell its column, a selected shape the new pictures and
 *                                              shapes added to its slide, and its whole slide when the
 *                                              message says "deze dia"); one that reaches outside is refused
 *                                              before anything is stored, naming what falls outside,
 *                                              unless the call says outsideSelection: true AND the
 *                                              person's message asks for more (./selectionReach.mts;
 *                                              then the result's first field says so); a clicked bullet
 *                                              (one paragraph of a slide's text box) holds that paragraph
 *                                              alone: a text operation that changes another paragraph of
 *                                              that box is outside
 *   checkPictureOps(...)                       replace_picture only on a picture the person selected or
 *                                              when their message asks for a picture to be replaced
 *   lookHint(...)                              after a visual change of a deck or document: look once
 *                                              at the changed pages when page pictures are offered,
 *                                              else report from the result and say nothing about checking
 *
 * Where an operation reaches is read from its own targets, else from the engine's answer (the refs of
 * that applied operation); an operation that names no place (set_theme, set_style, set_properties)
 * reaches the whole file. replace_text with no refs in the engine's answer is not checked.
 */
import { META_OPERATIONS, type Applied, type EditDone, type Operation } from '../core/documents/officeEdit.mts';
import type { ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { rangesOverlap } from '../core/documents/ooxml/xlsx/cellRef.mts';
import { parseSheetRef, quoteSheet } from '../core/documents/ooxml/xlsx/sheetRef.mts';
import { formatFamily, type OfficeFormat } from './officeFileToolDefs.mts';
import { asksBeyondSelection, saysThisSlide } from './selectionReach.mts';

/** The person's selection of this turn, as the stored user message keeps it (usecases/ai/directChat/fileSelection.mts). */
export interface TurnSelection {
    name: string;
    version: number;
    items: string[];
    roles?: Record<string, string>;
    /** Per selected header cell the column under it ("Q3!F1" → "Q3!F1:F41"), which the selection holds too. */
    columns?: Record<string, string>;
    /** Per slide text box the paragraphs (from 1) of the line the person clicked: the selection is those paragraphs alone. */
    paragraphs?: Record<string, number[]>;
}

/** Operations whose place in the file the call does not name. */
const UNKNOWN_REACH: ReadonlySet<string> = new Set(['replace_text']);
/** Excel operations that take a `sheet`. */
const SHEET_OPS: ReadonlySet<string> = new Set([
    'set_cells', 'format_range', 'set_column_width', 'set_row_height', 'autofit_columns', 'freeze_panes',
    'add_conditional_format', 'insert_picture', 'append_rows', 'append_column', 'insert_rows', 'delete_rows',
]);
/** Selection items that are text quotes or dragged areas: no place an edit can be checked against. */
const UNCHECKED_ROLES: ReadonlySet<string> = new Set(['quote', 'area']);
const CHIPS_SHOWN = 6;
/** Deck operations that add a new object to a slide: next to a selected shape they change nothing already there. */
const ADDS_TO_SLIDE: ReadonlySet<string> = new Set(['add_picture', 'add_shape']);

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

/** Whether the cells `inner` names lie within `outer` (a whole sheet holds all of its cells). */
function cellsInside(inner: string, outer: string): boolean {
    const x = parseSheetRef(inner);
    const y = parseSheetRef(outer);
    if (!x || !y) return inner === outer;
    if (x.sheet && y.sheet && !sameName(x.sheet, y.sheet)) return false;
    if (!y.range) return true;
    if (!x.range) return false;
    return x.range.top >= y.range.top && x.range.bottom <= y.range.bottom && x.range.left >= y.range.left && x.range.right <= y.range.right;
}

/** Whether a place an operation reaches lies inside one selected item: a slide's shapes, a column under its header, a paragraph. */
export function inside(selected: string, touched: string, family: OfficeFormat | null): boolean {
    if (family === 'xlsx') return cellsInside(touched, selected);
    if (family === 'docx' && (selected.startsWith('p:') || touched.startsWith('p:'))) return paragraphKey(selected) === paragraphKey(touched);
    if (selected === touched || touched.startsWith(`${selected}!`)) return true;
    const slide = selected.endsWith('/bg') ? selected.slice(0, -3) : selected;
    return placeOfSlide(slide) && touched.startsWith(`${slide}/`);
}

/** A deck selection with the slides its shapes are on, when the message speaks of "this slide". */
function withOwnSlides(items: string[], family: OfficeFormat | null, message: unknown): string[] {
    if (family !== 'pptx' || !saysThisSlide(message)) return items;
    const slides = items.map((item) => item.split('/')[0] ?? '').filter(placeOfSlide);
    return [...new Set([...items, ...slides])];
}

/** "s4" names a whole slide. */
const placeOfSlide = (ref: string): boolean => ref.length > 1 && ref[0] === 's' && isDigits(ref.slice(1));

/** The slide of a deck ref ("s4", "s4/7", "s4/bg" → "s4"), or null. */
function slideRef(ref: string): string | null {
    const slide = ref.split('/')[0] ?? '';
    return placeOfSlide(slide) ? slide : null;
}

/** Whether an operation that adds a new object lands on the slide of a selected item ("put a picture next to this"). */
function addsBeside(op: Operation, selected: string, touched: string, family: OfficeFormat | null): boolean {
    if (family !== 'pptx' || !ADDS_TO_SLIDE.has(op.op)) return false;
    const slide = slideRef(selected);
    return slide !== null && slide === slideRef(touched);
}

/** The selected items an edit can be checked against, with the column under each selected header cell. */
function checkableItems(selection: TurnSelection): string[] {
    const items = selection.items.filter((item) => !UNCHECKED_ROLES.has(selection.roles?.[item] ?? '') && !item.startsWith('page:'));
    const columns = items.map((item) => selection.columns?.[item]).filter((c): c is string => typeof c === 'string' && c.length > 0);
    return [...items, ...columns];
}

/** The selection's chips, a clicked bullet as "paragraph 2 of s1/3". */
function selectionChips(selection: TurnSelection): string {
    return chips(selection.items.map((item) => {
        const picked = selection.paragraphs?.[item];
        return picked?.length ? `paragraph${picked.length > 1 ? 's' : ''} ${picked.join(', ')} of ${item}` : item;
    }));
}

/** "s1/3!p2" → { shape: "s1/3", n: 2 }, or null. */
function paragraphRefOf(ref: string): { shape: string; n: number } | null {
    const bang = ref.lastIndexOf('!p');
    const n = bang > 0 ? Number(ref.slice(bang + 2)) : Number.NaN;
    return Number.isInteger(n) && n > 0 ? { shape: ref.slice(0, bang), n } : null;
}

/**
 * Per operation the paragraphs of a clicked bullet's box it changes besides the clicked ones ("#1 replace_text s1/3
 * paragraph 1"). Only boxes the person picked a paragraph in are held to it; a whole box selected holds all of its text.
 */
function paragraphsOutside(applied: readonly Applied[], picked: Readonly<Record<string, number[]>>): string[] {
    const out: string[] = [];
    for (const a of applied) {
        const outside = (a.paragraphs ?? []).map(paragraphRefOf).filter((p): p is { shape: string; n: number } => {
            const own = p ? picked[p.shape] : undefined;
            return !!p && !!own?.length && !own.includes(p.n);
        });
        if (outside.length) out.push(`#${a.i} ${a.op} ${chips(outside.map((p) => `${p.shape} paragraph ${p.n}`))}`);
    }
    return out;
}

function chips(items: readonly string[]): string {
    const shown = items.slice(0, CHIPS_SHOWN).join(', ');
    return items.length > CHIPS_SHOWN ? `${shown} and ${items.length - CHIPS_SHOWN} more` : shown;
}

export type SelectionVerdict = { ok: true; note?: string } | { ok: false; error: string };

const WHOLE_FILE = 'the whole file';

/** Where one operation reaches: the places it names, else what the engine says it changed; null when unknown. */
function reachOf(op: Operation, applied: Applied | undefined, family: OfficeFormat | null): string[] | null {
    const own = opRefs(op, family);
    const engine = applied?.refs ?? [];
    if (own === null) return engine.length ? engine : null;
    if (own.length) return own;
    return engine.length ? engine : [WHOLE_FILE];
}

/** Per operation the places it reaches outside the scope ("#2 format_text s3/2, s4/2"). */
function outsideOf(input: { file: ResolvedOfficeFile; ops: readonly Operation[]; outcome: Pick<EditDone, 'applied'> }, scope: readonly string[], own: boolean): string[] {
    const family = formatFamily(input.file.format || input.file.name);
    const byIndex = new Map(input.outcome.applied.map((a) => [a.i, a]));
    const out: string[] = [];
    input.ops.forEach((op, k) => {
        const reach = own ? reachOf(op, byIndex.get(k + 1), family) : [WHOLE_FILE];
        const outside = (reach ?? []).filter((ref) => ref === WHOLE_FILE || !scope.some((item) => inside(item, ref, family) || addsBeside(op, item, ref, family)));
        if (outside.length) out.push(`#${k + 1} ${op.op} ${own ? chips(outside) : `on ${input.file.name}`}`);
    });
    return out;
}

/**
 * The selection rule: in a turn with a selection every operation stays inside it (a selected slide holds its
 * shapes, a selected header cell its column, a selected shape the pictures and shapes added to its slide, and its
 * whole slide when the message says "deze dia"). An edit that reaches outside is refused (nothing is stored) and
 * the refusal names what falls outside, unless the call says outsideSelection: true and the person's own
 * message asks for more than the selection (`message`, ./selectionReach.mts); the result then says so first.
 */
export function checkSelection(
    input: { file: ResolvedOfficeFile; ops: readonly Operation[]; outcome: Pick<EditDone, 'changed' | 'applied'>; outsideSelection: boolean; message?: unknown },
    selection: TurnSelection | null | undefined,
): SelectionVerdict {
    if (!selection) return { ok: true };
    const family = formatFamily(input.file.format || input.file.name);
    const items = withOwnSlides(checkableItems(selection), family, input.message);
    if (!items.length) return { ok: true };
    const own = sameName(selection.name, input.file.name);
    const outside = [...outsideOf(input, items, own), ...(own && family === 'pptx' ? paragraphsOutside(input.outcome.applied, selection.paragraphs ?? {}) : [])];
    if (!outside.length) return { ok: true };
    const where = `${selectionChips(selection)} in ${selection.name}`;
    const beyond = asksBeyondSelection(input.message, selection, family);
    if (!input.outsideSelection || !beyond) {
        const next = beyond ? 'Change only the selection, or, as the message asks for more, repeat with outsideSelection:true.' : 'The person\'s message names nothing outside it: change only the selection.';
        return { ok: false, error: `The person selected ${where}. Outside it: ${outside.join('; ')}. ${next}` };
    }
    return { ok: true, note: `Changed outside the person's selection (${where}: ${outside.join('; ')}): say so first in your answer.` };
}

/** Words of a message that ask for a picture in the file to be replaced or swapped. */
const REPLACE_WORDS: readonly string[] = [
    'vervang', 'verwissel', 'in plaats van', 'ander plaatje', 'andere afbeelding', 'andere foto', 'ander logo', 'nieuw logo', 'nieuwe foto',
    'replace', 'swap', 'instead of', 'other picture', 'different picture', 'other image', 'other logo', 'new logo', 'new photo',
];

/** Whether the person's message asks to replace a picture. */
export function asksToReplacePicture(message: unknown): boolean {
    const text = typeof message === 'string' ? message.toLowerCase() : '';
    return REPLACE_WORDS.some((w) => text.includes(w));
}

/**
 * replace_picture changes a picture already in the file: only one the person selected, or when their message asks
 * for a picture to be replaced. Otherwise refused, with the operations that add one.
 */
export function checkPictureOps(ops: readonly Operation[], file: ResolvedOfficeFile, selection: TurnSelection | null | undefined, message: unknown): { error: string } | null {
    const replacing = ops.filter((op) => op.op === 'replace_picture');
    if (!replacing.length || asksToReplacePicture(message)) return null;
    const own = selectionFor(file, selection);
    const family = formatFamily(file.format || file.name);
    const selected = (op: Operation) => strings(op.refs).length > 0 && strings(op.refs).every((ref) => (own?.items ?? []).some((item) => inside(item, ref, family)));
    if (replacing.every(selected)) return null;
    return { error: `replace_picture changes a picture already in "${file.name}", and the person neither selected it nor asked for a picture to be replaced. For a background use set_background {slides, image}; for an extra picture add_picture {slides, image, box}.` };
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

/** The new pages of a PDF whose pages were replaced, at most four in a row ("11", "11-12"). */
function replacedPages(outcome: Pick<EditDone, 'pdfPages'>): string | null {
    const pages = outcome.pdfPages?.after ?? [];
    const first = pages[0];
    if (first === undefined) return null;
    const last = Math.min(pages[pages.length - 1] as number, first + 3);
    return first === last ? `${first}` : `${first}-${last}`;
}

/**
 * What to do after a visual change of a deck, a Word document or the pages of a PDF. Null for any other edit, and
 * when the turn does not say whether page pictures are offered.
 */
export function lookHint(file: ResolvedOfficeFile, outcome: Pick<EditDone, 'after' | 'changed' | 'pdfPages'>, pagesViewable: boolean | undefined): string | null {
    const family = formatFamily(file.format || file.name);
    const pdfPages = family === 'pdf' ? replacedPages(outcome) : null;
    if (pagesViewable === undefined || (family !== 'pptx' && family !== 'docx' && !pdfPages) || !outcome.after.length) return null;
    if (!pagesViewable) return 'No page pictures here: report the change from this result, say nothing about checking it, and never ask the person to check: they see the file beside the chat.';
    const pages = family === 'pptx' ? changedSlides(outcome.changed) : pdfPages;
    return `Look once with view_file_pages${pages ? ` pages:"${pages}"` : ' on the changed pages'}, then say in a line what you saw; if it came out worse, take it back with undo_file_change.`;
}
