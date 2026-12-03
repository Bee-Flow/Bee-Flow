/**
 * Cells and rows written into a scanned worksheet (./sheetScan.mts) as splices:
 * an existing <c> is replaced in place, a new one goes between its neighbours so
 * the cells of a row stay in column order, and a new <row> goes between the rows
 * around it so rows stay in ascending order. The <dimension> and a row's spans
 * hint grow to cover what was added. Nothing else in the part changes.
 *
 *   planRows(scan, plan, prefix)   the splices; `plan` maps a row number to the cells to
 *                                  write (column -> <c> XML) and, for a row that does not
 *                                  exist yet, the attributes of its new <row>
 */
import { parseRange, rangeName, type CellRange } from './cellRef.mts';
import type { RowInfo, SheetScan } from './sheetScan.mts';
import { attributeValue, firstChild, type XmlElement } from '../xmlSpans.mts';
import { insertAt, insertBefore, insertChild, replaceNode, setAttribute, type Splice } from '../xmlEdit.mts';

export interface RowPlan {
    cells: Map<number, string>;
    /** Raw attributes for a new <row> (` s="2" customFormat="1"`); ignored for an existing row. */
    newRowAttributes?: string;
}

function sortedCols(cells: Map<number, string>): number[] {
    return [...cells.keys()].sort((a, b) => a - b);
}

function spansSplice(source: string, row: RowInfo, cols: number[]): Splice | null {
    const spans = attributeValue(row.el, 'spans');
    if (!spans || !cols.length) return null;
    const colon = spans.indexOf(':');
    const lo = Number(spans.slice(0, colon));
    const hi = Number(spans.slice(colon + 1));
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || colon < 0) return null;
    const nextLo = Math.min(lo, cols[0] as number);
    const nextHi = Math.max(hi, cols[cols.length - 1] as number);
    return nextLo === lo && nextHi === hi ? null : setAttribute(source, row.el, 'spans', `${nextLo}:${nextHi}`);
}

/** Splices for the cells of one existing row (also used while streaming over the rows). */
export function rowSplices(source: string, row: RowInfo, cells: Map<number, string>): Splice[] {
    const splices: Splice[] = [];
    const pending = new Map<XmlElement | null, string>();
    for (const col of sortedCols(cells)) {
        const xml = cells.get(col) as string;
        const existing = row.cells.find((c) => c.col === col);
        if (existing) {
            splices.push(replaceNode(existing.el, xml));
            continue;
        }
        const next = row.cells.find((c) => c.col > col)?.el ?? null;
        pending.set(next, (pending.get(next) ?? '') + xml);
    }
    for (const [anchor, xml] of pending) splices.push(anchor ? insertBefore(anchor, xml) : insertChild(source, row.el, xml, 'end'));
    const spans = spansSplice(source, row, sortedCols(cells).filter((c) => !row.cells.some((x) => x.col === c)));
    if (spans) splices.push(spans);
    return splices;
}

/** The position of the first row numbered above `r` in the row index. */
export function rowsAfter(scan: SheetScan, r: number): number {
    const list = scan.rowIndex;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((list[mid] as SheetScan['rowIndex'][number]).r <= r) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/** The start offset of the first row after `r`, or null when no row follows. */
function nextRowStart(scan: SheetScan, r: number): number | null {
    const at = rowsAfter(scan, r);
    return at < scan.rowIndex.length ? (scan.rowIndex[at] as SheetScan['rowIndex'][number]).span.start : null;
}

/** True when the sheet has a <row> numbered `r`. */
export function rowExists(scan: SheetScan, r: number): boolean {
    const at = rowsAfter(scan, r);
    return at > 0 && (scan.rowIndex[at - 1] as SheetScan['rowIndex'][number]).r === r;
}

function newRowXml(prefix: string, r: number, plan: RowPlan): string {
    const cells = sortedCols(plan.cells).map((c) => plan.cells.get(c) as string).join('');
    const tag = `${prefix}row`;
    const attrs = plan.newRowAttributes ?? '';
    return cells ? `<${tag} r="${r}"${attrs}>${cells}</${tag}>` : `<${tag} r="${r}"${attrs}/>`;
}

function dimensionSplice(scan: SheetScan, written: CellRange | null): Splice | null {
    const dimension = firstChild(scan.root, 'dimension');
    const ref = dimension ? attributeValue(dimension, 'ref') : undefined;
    if (!dimension || !ref || !written) return null;
    const current = parseRange(ref);
    if (!current) return null;
    const next = {
        top: Math.min(current.top, written.top), left: Math.min(current.left, written.left),
        bottom: Math.max(current.bottom, written.bottom), right: Math.max(current.right, written.right),
    };
    const onlyA1 = ref === 'A1' && !scan.used;
    const target = onlyA1 ? written : next;
    const text = rangeName(target);
    return text === ref ? null : setAttribute(scan.source, dimension, 'ref', text);
}

function writtenRange(plan: Map<number, RowPlan>): CellRange | null {
    let range: CellRange | null = null;
    for (const [r, row] of plan) {
        for (const c of row.cells.keys()) {
            range = range
                ? { top: Math.min(range.top, r), left: Math.min(range.left, c), bottom: Math.max(range.bottom, r), right: Math.max(range.right, c) }
                : { top: r, left: c, bottom: r, right: c };
        }
    }
    return range;
}

function union(a: CellRange | null, b: CellRange | null): CellRange | null {
    if (!a || !b) return a ?? b;
    return { top: Math.min(a.top, b.top), left: Math.min(a.left, b.left), bottom: Math.max(a.bottom, b.bottom), right: Math.max(a.right, b.right) };
}

/**
 * Every splice that writes `plan` into the sheet. Rows in `plan` that exist must be in scan.rows.
 * `alsoWritten` widens the <dimension> for cells written by splices made elsewhere (while streaming).
 */
export function planRows(scan: SheetScan, plan: Map<number, RowPlan>, prefix: string, alsoWritten: CellRange | null = null): Splice[] {
    const splices: Splice[] = [];
    const newRows = new Map<number | null, string>();
    for (const r of [...plan.keys()].sort((a, b) => a - b)) {
        const row = plan.get(r) as RowPlan;
        const existing = scan.rows.get(r);
        if (existing) {
            splices.push(...rowSplices(scan.source, existing, row.cells));
            continue;
        }
        if (rowExists(scan, r)) throw new Error(`row ${r} was not scanned`);
        const anchor = nextRowStart(scan, r);
        newRows.set(anchor, (newRows.get(anchor) ?? '') + newRowXml(prefix, r, row));
    }
    for (const [anchor, xml] of newRows) splices.push(anchor === null ? insertChild(scan.source, scan.sheetData, xml, 'end') : insertAt(anchor, xml));
    const dimension = dimensionSplice(scan, union(writtenRange(plan), alsoWritten));
    if (dimension) splices.push(dimension);
    return splices;
}
