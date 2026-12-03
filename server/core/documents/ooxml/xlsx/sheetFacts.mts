/**
 * Facts about a scanned worksheet that several operations check: merged ranges,
 * sheet protection, the style a new cell shows by default (its row's, else its
 * column's), the element prefix of the part, and the guards every cell write
 * passes (not inside a merge, not part of an array formula, not a locked cell on
 * a protected sheet unless the person said so).
 */
import { cellName, inRange, parseRange, rangeName, type CellRange } from './cellRef.mts';
import { XlsxRefusal, type XlsxEditContext } from './editContext.mts';
import type { CellInfo, RowInfo, SheetScan } from './sheetScan.mts';
import { attributeValue, childElements, firstChild, type XmlElement } from '../xmlSpans.mts';

export function prefixOf(scan: SheetScan): string {
    return scan.sheetData.prefix ? `${scan.sheetData.prefix}:` : '';
}

export function mergedRanges(scan: SheetScan): CellRange[] {
    const list = firstChild(scan.root, 'mergeCells');
    if (!list) return [];
    const out: CellRange[] = [];
    for (const el of childElements(list, 'mergeCell')) {
        const range = parseRange(attributeValue(el, 'ref') ?? '');
        if (range) out.push(range);
    }
    return out;
}

export function isSheetProtected(scan: SheetScan): boolean {
    const el = firstChild(scan.root, 'sheetProtection');
    if (!el) return false;
    const sheet = attributeValue(el, 'sheet');
    return sheet === '1' || sheet === 'true';
}

/** The style of column `col` from <cols> under the worksheet root, or null. */
export function columnStyleIn(root: XmlElement, col: number): number | null {
    const cols = firstChild(root, 'cols');
    if (!cols) return null;
    for (const el of childElements(cols, 'col')) {
        const min = Number(attributeValue(el, 'min'));
        const max = Number(attributeValue(el, 'max'));
        const style = attributeValue(el, 'style');
        if (col >= min && col <= max) return style === undefined ? null : Number(style);
    }
    return null;
}

/** The style Excel shows an empty cell in: its row's when the row has a format, else its column's. */
export function emptyCellStyle(root: XmlElement, row: RowInfo | undefined, col: number): number | null {
    const custom = row ? attributeValue(row.el, 'customFormat') : undefined;
    const rowStyle = row ? attributeValue(row.el, 's') : undefined;
    if ((custom === '1' || custom === 'true') && rowStyle !== undefined) return Number(rowStyle);
    return columnStyleIn(root, col);
}

/** The cell's own style, or the style of its empty position. */
export function styleInRow(root: XmlElement, row: RowInfo | undefined, col: number): number | null {
    const cell = row?.cells.find((c) => c.col === col);
    return cell ? cell.style : emptyCellStyle(root, row, col);
}

export function columnStyle(scan: SheetScan, col: number): number | null {
    return columnStyleIn(scan.root, col);
}

export function defaultStyle(scan: SheetScan, row: number, col: number): number | null {
    return emptyCellStyle(scan.root, scan.rows.get(row), col);
}

export function styleAt(scan: SheetScan, row: number, col: number): number | null {
    return styleInRow(scan.root, scan.rows.get(row), col);
}

export function cellAt(scan: SheetScan, row: number, col: number): CellInfo | undefined {
    return scan.rows.get(row)?.cells.find((c) => c.col === col);
}

function isLocked(ctx: XlsxEditContext, style: number | null): boolean {
    const book = ctx.styles();
    const xf = book?.xf(style ?? 0);
    const protection = xf ? firstChild(xf, 'protection') : undefined;
    const locked = protection ? attributeValue(protection, 'locked') : undefined;
    return !(locked === '0' || locked === 'false');
}

export interface WriteGuard {
    merges: CellRange[];
    protectedSheet: boolean;
    sheetName: string;
}

export function writeGuard(scan: SheetScan, sheetName: string): WriteGuard {
    return { merges: mergedRanges(scan), protectedSheet: isSheetProtected(scan), sheetName };
}

/** Refuses a write to a merged non-master cell, an array formula, or a locked cell on a protected sheet. */
export function assertWritable(ctx: XlsxEditContext, scan: SheetScan, guard: WriteGuard, row: number, col: number): void {
    const address = cellName(row, col);
    for (const m of guard.merges) {
        if (inRange(m, row, col) && !(row === m.top && col === m.left)) {
            throw new XlsxRefusal(`${address} on "${guard.sheetName}" is inside the merged cells ${rangeName(m)}; only the first cell, ${cellName(m.top, m.left)}, can hold a value.`);
        }
    }
    for (const a of scan.arrays) {
        if (inRange(a, row, col)) {
            throw new XlsxRefusal(`${address} on "${guard.sheetName}" is part of the array formula in ${rangeName(a)}; changing part of an array formula is not supported.`);
        }
    }
    if (guard.protectedSheet && !ctx.acknowledged.has('protected_sheet') && isLocked(ctx, styleAt(scan, row, col))) {
        throw new XlsxRefusal(`"${guard.sheetName}" is protected and ${address} is a locked cell. Ask the person to confirm the change to the protected sheet first.`);
    }
}
