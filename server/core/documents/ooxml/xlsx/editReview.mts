/**
 * What an Excel edit did, for the model and the file panel, read from the edit's draft after
 * every operation ran:
 *
 *   after    at most 20 compact lines of what changed: written cells as row lines
 *            ("Data!A5:C5 | "Pens" | 3 | 1.5"), read back here; the other operations' own
 *            lines (a formatted range with its look: "Data!A1:D1 → bold fill#DDEBF7")
 *   changed  the refs the operations changed ("Data!B2:D9") and the formula results that moved
 *            with them, in sheet order (./orderedRefs), for the version card
 *   issues   numbers the edit wrote as text, as { ref, kind: 'text-number', detail }; formula cells whose
 *            value moved with the written cells, as one { ref, kind: 'recalculated', detail: "'Q3'!F2:G4
 *            follow from 'Q3'!E2:E4: their values were recalculated." }
 *
 * One streaming pass per changed sheet, keeping only the rows the lines need.
 *
 *   cellRefs(sheet, cells)   the refs of written cells: one per row run, or the bounding range
 */
import { columnLetters, rangeName, type CellRange } from './cellRef.mts';
import { readCell } from './cellRead.mts';
import { rowLine } from './cellLines.mts';
import type { XlsxDraft } from './draft.mts';
import type { OpOutcome, XlsxIssue } from './editContext.mts';
import { WorkbookReader, type Worksheet } from './reader.mts';
import { parseSheetRef, quoteSheet, sheetRef } from './sheetRef.mts';
import { scanSheet, type RowInfo } from './sheetScan.mts';
import { findSheet, type WorkbookInfo } from './workbook.mts';

const MAX_AFTER = 20;
/** Rows shown per written range: the first ones and the last. */
const ROWS_PER_RANGE = 3;
const MAX_REFS = 12;

/** The refs of written cells: per row, the run from the first to the last cell; the bounding range past MAX_REFS rows. */
export function cellRefs(sheet: string, cells: ReadonlyArray<{ row: number; col: number }>): string[] {
    const rows = new Map<number, { left: number; right: number }>();
    for (const c of cells) {
        const r = rows.get(c.row);
        rows.set(c.row, r ? { left: Math.min(r.left, c.col), right: Math.max(r.right, c.col) } : { left: c.col, right: c.col });
    }
    if (rows.size > MAX_REFS) {
        const all = [...rows];
        const range = { top: Math.min(...all.map(([r]) => r)), bottom: Math.max(...all.map(([r]) => r)), left: Math.min(...all.map(([, v]) => v.left)), right: Math.max(...all.map(([, v]) => v.right)) };
        return [sheetRef(sheet, range)];
    }
    return [...rows].sort((a, b) => a[0] - b[0]).map(([row, v]) => sheetRef(sheet, { top: row, bottom: row, left: v.left, right: v.right }));
}

interface Wanted { ref: string; sheet: Worksheet; range: CellRange }

function rowsOf(range: CellRange): number[] {
    const out: number[] = [];
    for (let r = range.top; r <= range.bottom && out.length < ROWS_PER_RANGE; r += 1) out.push(r);
    if (range.bottom > range.top + ROWS_PER_RANGE - 1) out.push(range.bottom);
    return out;
}

function textNumber(text: unknown): boolean {
    const t = typeof text === 'string' ? text.trim() : '';
    return t.length > 0 && t.length < 30 && Number.isFinite(Number(t));
}

class Review {
    readonly issues: XlsxIssue[] = [];
    readonly reader: WorkbookReader;
    /** The lines of each ref with values or a look, by ref. */
    readonly lines = new Map<string, string[]>();

    constructor(draft: XlsxDraft) {
        this.reader = new WorkbookReader(draft);
    }

    sheetLines(part: string, wanted: Wanted[]): void {
        const rows = new Set(wanted.flatMap((w) => rowsOf(w.range)));
        const scan = scanSheet(this.reader.draft.text(part), { partName: part, wantRow: (r) => rows.has(r) });
        const env = this.reader.envOf(scan);
        for (const w of wanted) {
            const out: string[] = [];
            this.lines.set(w.ref, out);
            const prefix = `${quoteSheet(w.sheet.name)}!`;
            const shown = rowsOf(w.range);
            shown.forEach((r, k) => {
                const row = scan.rows.get(r);
                if (k === shown.length - 1 && k > 0 && r > (shown[k - 1] ?? 0) + 1) out.push(`… ${r - (shown[k - 1] ?? 0) - 1} more rows`);
                const line = row ? rowLine(row, w.range, env) : null;
                if (line) out.push(`${prefix}${line}`);
                if (row) this.textNumbers(row, w, env);
            });
        }
    }

    textNumbers(row: RowInfo, w: Wanted, env: ReturnType<WorkbookReader['envOf']>): void {
        for (const cell of row.cells) {
            if (cell.col < w.range.left || cell.col > w.range.right || !cell.hasData) continue;
            const reading = readCell(cell, env);
            if (reading.kind === 'string' && reading.formula === undefined && textNumber(reading.value)) {
                this.issues.push({ ref: sheetRef(w.sheet.name, { top: row.r, bottom: row.r, left: cell.col, right: cell.col }), kind: 'text-number', detail: `${columnLetters(cell.col)}${row.r} holds ${JSON.stringify(reading.value)} as text, so it does not count in sums; write it as a number.` });
            }
        }
    }
}

/** The written ranges to read back, per sheet part. */
function wantedOf(review: Review, outcomes: readonly OpOutcome[]): Map<string, Wanted[]> {
    const perSheet = new Map<string, Wanted[]>();
    for (const ref of outcomes.filter((o) => o.show === 'values').flatMap((o) => o.refs ?? [])) {
        const parsed = parseSheetRef(ref);
        const sheet = parsed?.range ? review.reader.worksheet(parsed.sheet) : null;
        if (!parsed?.range || !sheet || typeof sheet === 'string') continue;
        const list = perSheet.get(sheet.part) ?? [];
        list.push({ ref, sheet, range: parsed.range });
        perSheet.set(sheet.part, list);
    }
    return perSheet;
}

/**
 * The changed refs in sheet order (the workbook's tab order, then top to bottom, left to right),
 * each once; a range inside another range of the same sheet is left out. A whole sheet ("Data")
 * stays a whole sheet and comes first on its sheet. Refs to a sheet the workbook no longer has
 * go last, as they are.
 */
export function orderedRefs(wb: WorkbookInfo, refs: readonly string[]): string[] {
    const parsed = [...new Set(refs)].map((ref) => {
        const p = parseSheetRef(ref);
        const sheet = p?.sheet ? findSheet(wb, p.sheet) : undefined;
        return { ref, index: sheet ? sheet.index : Number.MAX_SAFE_INTEGER, range: p?.range ?? null };
    });
    const inside = (a: CellRange, b: CellRange): boolean => a.top >= b.top && a.bottom <= b.bottom && a.left >= b.left && a.right <= b.right;
    const kept = parsed.filter((x, i) => !x.range || !parsed.some((y, j) => j !== i && y.index === x.index && y.range
        && inside(x.range as CellRange, y.range) && (!inside(y.range, x.range as CellRange) || j < i)));
    const top = (r: CellRange | null): number => r?.top ?? 0;
    const left = (r: CellRange | null): number => r?.left ?? 0;
    return kept.sort((a, b) => a.index - b.index || top(a.range) - top(b.range) || left(a.range) - left(b.range)).map((x) => x.ref);
}

const FOLLOW_REFS = 6;

/** Row runs of the same columns on consecutive rows joined into one range ('Q3'!F2:G2, 'Q3'!F3:G3 → 'Q3'!F2:G3). */
export function joinedRefs(refs: readonly string[]): string[] {
    const out: Array<{ sheet: string | null; range: CellRange }> = [];
    const loose: string[] = [];
    for (const ref of refs) {
        const p = parseSheetRef(ref);
        if (!p?.range) { loose.push(ref); continue; }
        const last = out[out.length - 1];
        if (last && last.sheet === p.sheet && last.range.left === p.range.left && last.range.right === p.range.right && last.range.bottom + 1 === p.range.top) {
            last.range = { ...last.range, bottom: p.range.bottom };
        } else out.push({ sheet: p.sheet, range: p.range });
    }
    return [...out.map((r) => (r.sheet ? sheetRef(r.sheet, r.range) : rangeName(r.range))), ...loose];
}

const listed = (refs: readonly string[]): string => (refs.length > FOLLOW_REFS ? `${refs.slice(0, FOLLOW_REFS).join(', ')} and ${refs.length - FOLLOW_REFS} more` : refs.join(', '));

/** The fact that formula cells moved with the written ones, or null. */
function followIssue(outcomes: readonly OpOutcome[], recalculated: readonly string[]): XlsxIssue | null {
    if (!recalculated.length) return null;
    const follow = joinedRefs(recalculated);
    const written = joinedRefs(outcomes.filter((o) => o.show === 'values').flatMap((o) => o.refs ?? []));
    const from = written.length ? ` follow from ${listed(written)}` : ' changed with this edit';
    return { ref: follow[0] as string, kind: 'recalculated', detail: `${listed(follow)}${from}: their values were recalculated.` };
}

/** The lines, refs and issues of an edit's outcomes, read from its draft; `recalculated`: the cells whose formula result changed. */
export function reviewXlsxEdit(draft: XlsxDraft, outcomes: readonly OpOutcome[], recalculated: readonly string[] = []): { after: string[]; changed: string[]; issues: XlsxIssue[] } {
    const review = new Review(draft);
    for (const [part, wanted] of wantedOf(review, outcomes)) review.sheetLines(part, wanted);
    const after: string[] = [];
    for (const o of outcomes) {
        const lines = o.show === 'values' ? (o.refs ?? []).flatMap((ref) => review.lines.get(ref) ?? []) : (o.after ?? []);
        after.push(...lines.slice(0, Math.max(0, MAX_AFTER - after.length)));
        review.issues.push(...(o.issues ?? []));
    }
    const changed = orderedRefs(review.reader.wb, [...outcomes.flatMap((o) => o.refs ?? []), ...recalculated]);
    const follow = followIssue(outcomes, orderedRefs(review.reader.wb, recalculated));
    return { after, changed, issues: [...review.issues.slice(0, 20), ...(follow ? [follow] : [])] };
}
