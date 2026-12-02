/**
 * One streaming pass over a worksheet part (walkXml): never a tree of the whole
 * sheet, so a sheet of a hundred thousand rows costs one walk and the rows asked for.
 *
 *   scanSheet(source, { wantRow, keepTail, shallow, wantShared, partName })
 *     root          the <worksheet> element with every child OUTSIDE <sheetData> kept as a
 *                   tree (cols, mergeCells, conditionalFormatting, ...), spans included
 *     sheetData     the <sheetData> element (no children kept)
 *     rows          the rows `wantRow` asked for, each with its cells (subtrees kept; with
 *                   `shallow`, the cell elements without their values and formulas); with
 *                   `keepTail` also the first and the last row holding data and every row
 *                   after it (what appending below the data needs, from one pass); with
 *                   `onRow`, none: each wanted row goes to that function as it ends
 *     rowIndex      every row: its number and span, in file order
 *     used / data   bounds of every cell element / of the cells holding a value or formula
 *     arrays        ranges of array formulas
 *     shared        shared formula groups: master cell, formula text, ref, dependants (the
 *                   addresses only for the groups in `wantShared`, a count for every group)
 *     hasFormulas   any formula at all
 *
 * Rows and cells without an r attribute take the number after the previous one, as
 * Excel reads them.
 */
import { parseCell, parseRange, type CellRange } from './cellRef.mts';
import { attributeValue, walkXml, type Span, type XmlElement, type XmlNode } from '../xmlSpans.mts';

export interface CellInfo {
    row: number;
    col: number;
    el: XmlElement;
    style: number | null;
    type: string | null;
    hasData: boolean;
    /** The cell holds a formula. */
    hasFormula?: boolean;
}

export interface RowInfo {
    r: number;
    el: XmlElement;
    cells: CellInfo[];
}

export interface RowSpan {
    r: number;
    span: Span;
    /** The row has at least one cell with a value or formula. */
    hasData: boolean;
}

export interface SharedGroup {
    si: string;
    master: { row: number; col: number } | null;
    formula: string;
    ref: CellRange | null;
    dependantCount: number;
    dependants: Array<{ row: number; col: number }>;
}

export interface SheetScan {
    source: string;
    root: XmlElement;
    sheetData: XmlElement;
    rows: Map<number, RowInfo>;
    rowIndex: RowSpan[];
    used: CellRange | null;
    data: CellRange | null;
    arrays: CellRange[];
    shared: Map<string, SharedGroup>;
    hasFormulas: boolean;
    /** Columns (1-based) with at least one formula anywhere on the sheet. */
    formulaColumns: Set<number>;
}

export interface ScanOptions {
    wantRow?: (r: number) => boolean;
    keepTail?: boolean;
    /** Keep cell elements but not their children (values, formulas) in the kept rows. */
    shallow?: boolean;
    /**
     * Hand each wanted row to this function when it ends instead of keeping it, so a pass
     * over every row of a large sheet holds one row at a time. Its spans are final; it must
     * not throw (record a problem and act on it after the scan).
     */
    onRow?: (row: RowInfo, root: XmlElement) => void;
    wantShared?: ReadonlySet<string>;
    partName?: string;
}

function grow(range: CellRange | null, row: number, col: number): CellRange {
    if (!range) return { top: row, left: col, bottom: row, right: col };
    if (row < range.top) range.top = row;
    if (row > range.bottom) range.bottom = row;
    if (col < range.left) range.left = col;
    if (col > range.right) range.right = col;
    return range;
}

class SheetWalker {
    readonly options: ScanOptions;
    readonly kept = new WeakSet<XmlElement>();
    readonly rows = new Map<number, RowInfo>();
    readonly rowIndex: RowSpan[] = [];
    readonly arrays: CellRange[] = [];
    readonly shared = new Map<string, SharedGroup>();
    root: XmlElement | null = null;
    sheetData: XmlElement | null = null;
    used: CellRange | null = null;
    data: CellRange | null = null;
    hasFormulas = false;
    readonly formulaColumns = new Set<number>();
    rowNumber = 0;
    rowHasData = false;
    colNumber = 0;
    currentRow: RowInfo | null = null;
    cell: { row: number; col: number; info: CellInfo | null; hasData: boolean } | null = null;
    masterF: { el: XmlElement; group: SharedGroup } | null = null;
    tail: number[] = [];
    firstData: number | null = null;
    lastData: number | null = null;

    constructor(options: ScanOptions) {
        this.options = options;
    }

    keep(el: XmlElement): void {
        this.kept.add(el);
        if (el.parent && this.kept.has(el.parent)) el.parent.children.push(el);
    }

    inSheetData(): boolean {
        return this.sheetData !== null && !this.sheetData.selfClosing && this.sheetData.closeTag === null;
    }

    open(el: XmlElement): void {
        if (el.depth === 0) {
            this.root = el;
            this.kept.add(el);
            return;
        }
        if (this.inSheetData()) return this.openInSheetData(el);
        if (el.depth === 1 && el.local === 'sheetData') {
            this.sheetData = el;
            (this.root as XmlElement).children.push(el);
            return;
        }
        this.keep(el);
    }

    openInSheetData(el: XmlElement): void {
        if (el.depth === 2 && el.local === 'row') return this.openRow(el);
        if (el.depth === 3 && el.local === 'c') return this.openCell(el);
        if (this.currentRow && !this.options.shallow && this.kept.has(el.parent as XmlElement)) this.keep(el);
        if (el.depth === 4 && this.cell) this.cellChild(el);
    }

    openRow(el: XmlElement): void {
        const r = Number(attributeValue(el, 'r') ?? this.rowNumber + 1);
        this.rowNumber = r;
        this.colNumber = 0;
        this.rowHasData = false;
        this.currentRow = this.options.wantRow?.(r) || this.options.keepTail ? { r, el, cells: [] } : null;
        if (this.currentRow) {
            this.kept.add(el);
            if (!this.options.onRow) this.rows.set(r, this.currentRow);
        }
    }

    openCell(el: XmlElement): void {
        const address = attributeValue(el, 'r');
        const parsed = address ? parseCell(address) : null;
        const col = parsed ? parsed.col : this.colNumber + 1;
        this.colNumber = col;
        const row = parsed ? parsed.row : this.rowNumber;
        this.used = grow(this.used, row, col);
        const style = attributeValue(el, 's');
        const info: CellInfo | null = this.currentRow
            ? { row, col, el, style: style === undefined ? null : Number(style), type: attributeValue(el, 't') ?? null, hasData: false }
            : null;
        if (info) {
            this.keep(el);
            (this.currentRow as RowInfo).cells.push(info);
        }
        this.cell = { row, col, info, hasData: false };
    }

    cellChild(el: XmlElement): void {
        const cell = this.cell as NonNullable<SheetWalker['cell']>;
        if (el.local === 'v' || el.local === 'is') cell.hasData = true;
        if (el.local !== 'f') return;
        cell.hasData = true;
        this.hasFormulas = true;
        this.formulaColumns.add(cell.col);
        if (cell.info) cell.info.hasFormula = true;
        const t = attributeValue(el, 't');
        const ref = attributeValue(el, 'ref');
        if (t === 'array' && ref) {
            const range = parseRange(ref);
            if (range) this.arrays.push(range);
        }
        if (t === 'shared') this.sharedFormula(el, cell, ref);
    }

    sharedFormula(el: XmlElement, cell: { row: number; col: number }, ref: string | undefined): void {
        const si = attributeValue(el, 'si') ?? '';
        let group = this.shared.get(si);
        if (!group) this.shared.set(si, (group = { si, master: null, formula: '', ref: null, dependantCount: 0, dependants: [] }));
        if (ref !== undefined && !group.master) {
            group.master = { row: cell.row, col: cell.col };
            group.ref = parseRange(ref);
            this.masterF = { el, group };
            return;
        }
        group.dependantCount += 1;
        if (this.options.wantShared?.has(si)) group.dependants.push({ row: cell.row, col: cell.col });
    }

    /** keepTail: rows between data rows are dropped once the next data row closes. */
    tailRow(r: number, hasData: boolean): void {
        if (!hasData) {
            if (!this.options.wantRow?.(r)) this.tail.push(r);
            return;
        }
        for (const t of this.tail) this.rows.delete(t);
        this.tail = [];
        const last = this.lastData;
        if (last !== null && last !== this.firstData && !this.options.wantRow?.(last)) this.rows.delete(last);
        if (this.firstData === null) this.firstData = r;
        this.lastData = r;
    }

    close(el: XmlElement): void {
        if (el.depth === 3 && el.local === 'c' && this.cell) {
            if (this.cell.info) this.cell.info.hasData = this.cell.hasData;
            if (this.cell.hasData) {
                this.data = grow(this.data, this.cell.row, this.cell.col);
                this.rowHasData = true;
            }
            this.cell = null;
        } else if (el.depth === 2 && el.local === 'row' && this.inSheetData()) {
            this.rowIndex.push({ r: this.rowNumber, span: el.span, hasData: this.rowHasData });
            if (this.options.keepTail) this.tailRow(this.rowNumber, this.rowHasData);
            if (this.currentRow && this.options.onRow) this.options.onRow(this.currentRow, this.root as XmlElement);
            this.currentRow = null;
        } else if (this.masterF?.el === el) {
            this.masterF = null;
        }
    }

    node(node: Exclude<XmlNode, XmlElement>): void {
        if (node.parent && this.kept.has(node.parent)) node.parent.children.push(node);
        if (this.masterF && node.parent === this.masterF.el && (node.kind === 'text' || node.kind === 'cdata')) this.masterF.group.formula += node.text;
    }
}

export function scanSheet(source: string, options: ScanOptions = {}): SheetScan {
    const walker = new SheetWalker(options);
    walkXml(source, {
        open: (el) => walker.open(el),
        close: (el) => walker.close(el),
        node: (n) => walker.node(n),
    }, { partName: options.partName });
    const root = walker.root as XmlElement;
    if (!walker.sheetData) throw new Error('worksheet without sheetData');
    return {
        source, root, sheetData: walker.sheetData, rows: walker.rows, rowIndex: walker.rowIndex, used: walker.used,
        data: walker.data, arrays: walker.arrays, shared: walker.shared, hasFormulas: walker.hasFormulas, formulaColumns: walker.formulaColumns,
    };
}
