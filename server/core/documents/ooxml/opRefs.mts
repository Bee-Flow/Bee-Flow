/**
 * One ref grammar for every argument of an office_edit operation that names a place. The selection block, the
 * inspect views and `refs` print places as refs; every argument that names one place also takes that ref, next to
 * the bare form it takes as well. This module rewrites the ref form of such arguments into the form the format's
 * engine reads, before the operation reaches the edit guards and the engine:
 *
 *   Word        paragraphId "p:<id>" → "<id>";  table "t2" → 2, "t2!B3" → table 2, row 3, column 2
 *   PowerPoint  slide "s3" / "s3/bg" → 3;  slides "s2-s4,s6/bg" → "2-4,6";  shape "s1/2" → shape "2" (and slide 1
 *               when the operation names no slide);  set_shape_text / set_notes with one ref in refs → slide + shape;
 *               the same inside a `target` object
 *   Excel       sheet "Data!B2:D9" → sheet "Data" (and range "B2:D9" for an operation on a range that names none,
 *               dataRange for add_chart);
 *               columns "Data!C:D" / "C2:C40" → "C:D";  rows "Data!3:5" / "A3:D5" → "3:5";  cells {"Data!B2": v} →
 *               {"B2": v} with sheet "Data";  the sheet comes from a ref only when the operation names none
 *
 * Arguments in any other form pass unchanged: the engine refuses them with a sentence naming the accepted forms.
 * Pure: plain string work, no regular expressions.
 */
import { columnLetters } from './xlsx/cellRef.mts';
import { parseSheetRef, rangeText, type SheetRef } from './xlsx/sheetRef.mts';

export type RefFamily = 'docx' | 'pptx' | 'xlsx';
type Op = Record<string, unknown> & { op: string };

const isDigits = (text: string): boolean => text.length > 0 && [...text].every((c) => c >= '0' && c <= '9');
const isLetter = (c: string): boolean => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');

// ── Word ────────────────────────────────────────────────────────────────────────

/** "p:<id>" → "<id>"; anything else as it is. */
export const bareParagraphId = (value: unknown): unknown => (typeof value === 'string' && value.trim().startsWith('p:') ? value.trim().slice(2) : value);

/** "B3" → { row: 3, column: 2 } (column letters then row digits), or null. */
function cellOf(text: string): { row: number; column: number } | null {
    let at = 0;
    let column = 0;
    const upper = text.toUpperCase();
    while (at < upper.length && isLetter(upper[at] as string)) {
        column = column * 26 + (upper.charCodeAt(at) - 64);
        at += 1;
    }
    const digits = upper.slice(at);
    return at > 0 && isDigits(digits) && Number(digits) > 0 ? { row: Number(digits), column } : null;
}

function wordOp(op: Op): Op {
    const out: Op = { ...op };
    if (out.paragraphId !== undefined) out.paragraphId = bareParagraphId(out.paragraphId);
    const table = typeof out.table === 'string' ? out.table.trim() : '';
    if (table.startsWith('t')) {
        const bang = table.indexOf('!');
        const n = table.slice(1, bang < 0 ? undefined : bang);
        const cell = bang < 0 ? null : cellOf(table.slice(bang + 1));
        if (isDigits(n)) {
            out.table = Number(n);
            if (cell && out.row === undefined && out.column === undefined) Object.assign(out, cell);
        }
    }
    return out;
}

// ── PowerPoint ──────────────────────────────────────────────────────────────────

/** "s3", "s3/bg" → "3"; anything else as it is. */
function slideNumberText(text: string): string {
    const t = text.trim();
    const body = t.endsWith('/bg') ? t.slice(0, -3) : t;
    return body.startsWith('s') && isDigits(body.slice(1)) ? body.slice(1) : t;
}

/** "s2-s4,s6/bg" → "2-4,6"; a number or "all" as it is. */
function slidesSpec(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    return value.split(',').map((part) => part.split('-').map(slideNumberText).join('-')).join(',');
}

/** "s1/2" → { slide: 1, shape: "2" }; null for anything else (a bare id or a name). */
function shapeRef(value: unknown): { slide: number; shape: string } | null {
    if (typeof value !== 'string') return null;
    const t = value.trim();
    const slash = t.indexOf('/');
    if (!t.startsWith('s') || slash < 2 || !isDigits(t.slice(1, slash))) return null;
    const shape = t.slice(slash + 1);
    return shape && shape !== 'bg' ? { slide: Number(t.slice(1, slash)), shape } : null;
}

/** The operations that name one shape by slide + shape, or one slide by slide. */
const ONE_SHAPE_OPS = new Set(['set_shape_text']);
const ONE_SLIDE_OPS = new Set(['set_notes']);

function slideFields(src: Record<string, unknown>): Record<string, unknown> {
    const out = { ...src };
    if (typeof out.slide === 'string') {
        const n = slideNumberText(out.slide);
        if (isDigits(n)) out.slide = Number(n);
    }
    if (out.slides !== undefined) out.slides = slidesSpec(out.slides);
    const ref = shapeRef(out.shape);
    if (ref && (out.slide === undefined || Number(out.slide) === ref.slide)) {
        out.shape = ref.shape;
        out.slide = ref.slide;
    }
    return out;
}

/** set_shape_text / set_notes named by one ref in `refs`, as the selection block prints it. */
function oneRefOp(op: Op): Op {
    const refs = Array.isArray(op.refs) ? op.refs : typeof op.refs === 'string' ? [op.refs] : [];
    if (refs.length !== 1 || op.slide !== undefined || op.shape !== undefined) return op;
    const { refs: _refs, ...rest } = op;
    const ref = shapeRef(refs[0]);
    if (ONE_SHAPE_OPS.has(op.op) && ref) return { ...rest, op: op.op, slide: ref.slide, shape: ref.shape };
    const slide = ref ? String(ref.slide) : slideNumberText(String(refs[0]));
    return ONE_SLIDE_OPS.has(op.op) && isDigits(slide) ? { ...rest, op: op.op, slide: Number(slide) } : op;
}

function slidesOp(op: Op): Op {
    const out = slideFields(oneRefOp(op)) as Op;
    if (out.target && typeof out.target === 'object' && !Array.isArray(out.target)) out.target = slideFields(out.target as Record<string, unknown>);
    return out;
}

// ── Excel ───────────────────────────────────────────────────────────────────────

/** The operations whose place is a range (`range`), for a sheet argument that holds one. */
const RANGE_OPS = new Set(['format_range', 'add_conditional_format']);

const parsed = (value: unknown): SheetRef | null => (typeof value === 'string' && value.trim() ? parseSheetRef(value.trim()) : null);

/** Columns "C:D" of a ref's range; null when it names none. */
function columnsText(ref: SheetRef): string | null {
    if (!ref.range) return null;
    const { left, right } = ref.range;
    return left === right ? columnLetters(left) : `${columnLetters(left)}:${columnLetters(right)}`;
}

/** Rows "3:5" of a ref's range; null when it names none. */
const rowsText = (ref: SheetRef): string | null => (ref.range ? (ref.range.top === ref.range.bottom ? String(ref.range.top) : `${ref.range.top}:${ref.range.bottom}`) : null);

/** Whether a columns / rows field is in ref form: a sheet part, or cells where only letters (digits) belong. */
function inRefForm(raw: string, key: 'columns' | 'rows'): boolean {
    if (raw.includes('!')) return true;
    return [...raw].some((c) => (key === 'columns' ? c >= '0' && c <= '9' : isLetter(c)));
}

/** A field that names columns or rows in ref form ("Data!C:D", "C2:C40"), as the engine's "C:D" / "3:5". */
function lineField(out: Op, key: 'columns' | 'rows', sheets: string[]): void {
    const raw = out[key];
    if (typeof raw !== 'string' || !inRefForm(raw, key)) return;
    const ref = parsed(raw);
    const text = ref ? (key === 'columns' ? columnsText(ref) : rowsText(ref)) : null;
    if (!ref || !text) return;
    out[key] = text;
    if (ref.sheet) sheets.push(ref.sheet);
}

/** set_cells keys in ref form ("Data!B2") as plain cells, with their sheet. */
function cellKeys(out: Op, sheets: string[]): void {
    const cells = out.cells;
    if (!cells || typeof cells !== 'object' || Array.isArray(cells)) return;
    const keys = Object.keys(cells);
    if (!keys.some((k) => k.includes('!'))) return;
    const refs = keys.map((k) => parsed(k));
    const ones = refs.map((r) => (r?.range && r.range.top === r.range.bottom && r.range.left === r.range.right ? { sheet: r.sheet, cell: `${columnLetters(r.range.left)}${r.range.top}` } : null));
    if (ones.some((x) => !x) || new Set(ones.map((x) => x?.sheet?.toLowerCase() ?? '')).size !== 1) return;
    out.cells = Object.fromEntries(keys.map((k, n) => [ones[n]?.cell as string, (cells as Record<string, unknown>)[k]]));
    const sheet = ones[0]?.sheet;
    if (sheet) sheets.push(sheet);
}

/** The field an operation takes the range of a sheet ref in, with its text; null when it takes none or has one already. */
function rangeFieldOf(out: Op, ref: SheetRef & { range: NonNullable<SheetRef['range']> }): [string, string | null] | null {
    if (RANGE_OPS.has(out.op)) return out.range === undefined && out.refs === undefined ? ['range', rangeText(ref.range)] : null;
    if (out.op === 'add_chart') return out.dataRange === undefined ? ['dataRange', rangeText(ref.range)] : null;
    if (out.op === 'set_column_width' || out.op === 'autofit_columns') return out.columns === undefined ? ['columns', columnsText(ref)] : null;
    return out.op === 'set_row_height' && out.rows === undefined ? ['rows', rowsText(ref)] : null;
}

/** A sheet argument that holds a ref ("Data!B2:D9"): the sheet, and the range in the field this operation takes for it. */
function sheetField(out: Op): void {
    const ref = typeof out.sheet === 'string' && out.sheet.includes('!') ? parsed(out.sheet) : null;
    if (!ref?.sheet) return;
    out.sheet = ref.sheet;
    const field = ref.range ? rangeFieldOf(out, { ...ref, range: ref.range }) : null;
    if (field) out[field[0]] = field[1];
}

function excelOp(op: Op): Op {
    const out: Op = { ...op };
    const sheets: string[] = [];
    sheetField(out);
    lineField(out, 'columns', sheets);
    lineField(out, 'rows', sheets);
    cellKeys(out, sheets);
    if (out.sheet === undefined && sheets.length) out.sheet = sheets[0];
    return out;
}

/** Every operation with its place arguments in the form the engine reads. */
export function normaliseOpRefs<T extends Op>(family: RefFamily | null, ops: readonly T[]): T[] {
    if (family === 'docx') return ops.map((op) => wordOp(op) as T);
    if (family === 'pptx') return ops.map((op) => slidesOp(op) as T);
    if (family === 'xlsx') return ops.map((op) => excelOp(op) as T);
    return [...ops];
}
