/**
 * Which formula cells an edit made stale: the cells the edit wrote, and every formula that reads
 * one of them, directly or through other formulas, across sheets. Only these get a new stored
 * result (./cachedResults.mts); every other formula keeps the result the file stored, so an
 * edit never changes what an untouched cell shows.
 *
 *   dirtyCells(draft, wb, written, parts)
 *     written: worksheet part -> the ranges the edit wrote ('all': the whole sheet)
 *     parts:   the worksheet parts whose formulas may be stale (./staleResults.mts)
 *     -> worksheet part -> Set "row:col" of the formula cells (and array spill cells) to compute
 *        again; null when the dependencies cannot be followed within the work budget (then
 *        every formula on those parts is computed again)
 *
 * A formula whose reads cannot be told (a defined name, a table reference, INDIRECT or OFFSET,
 * a 3D reference, a range ending in a function) counts as reading everything.
 */
import { MAX_COL, MAX_ROW, inRange, parseRange, rangeCellCount, rangesOverlap, type CellRange } from './cellRef.mts';
import { FormulaSyntaxError, tokenizeFormula, type FormulaToken, type RefArea } from './formulaLexer.mts';
import type { XlsxDraft } from './draft.mts';
import { shiftFormula } from './formulaRewrite.mts';
import { scanSheet, type SharedGroup } from './sheetScan.mts';
import type { WorkbookInfo } from './workbook.mts';
import { attributeValue, firstChild, textContent } from '../xmlSpans.mts';

export type WrittenCells = ReadonlyMap<string, readonly CellRange[] | 'all'>;

/** What one formula reads: ranges per sheet (lower-case name), or everything. */
type Reads = Array<{ sheet: string; range: CellRange }> | 'any';

interface FormulaNode {
    part: string;
    sheet: string;
    row: number;
    col: number;
    reads: Reads;
    /** The range an array formula spills into. */
    spill: CellRange | null;
    dirty: boolean;
}

const WHOLE: CellRange = Object.freeze({ top: 1, left: 1, bottom: MAX_ROW, right: MAX_COL });
const READS_ANY = new Set(['INDIRECT', 'OFFSET']);
/** Reads up to this many cells are indexed cell by cell; larger ones are checked range by range. */
const INDEXED_AREA = 1024;
/** Range checks before the walk gives up and every formula is computed again. */
const WORK_BUDGET = 20_000_000;

function areaRange(area: RefArea): CellRange {
    if (area.kind === 'cell') return { top: area.a.row, left: area.a.col, bottom: area.a.row, right: area.a.col };
    if (area.kind === 'columns') return { top: 1, left: Math.min(area.a.col, area.b.col), bottom: MAX_ROW, right: Math.max(area.a.col, area.b.col) };
    return { top: Math.min(area.a.row, area.b.row), left: 1, bottom: Math.max(area.a.row, area.b.row), right: MAX_COL };
}

function union(a: CellRange, b: CellRange): CellRange {
    return { top: Math.min(a.top, b.top), left: Math.min(a.left, b.left), bottom: Math.max(a.bottom, b.bottom), right: Math.max(a.right, b.right) };
}

/** The next token that is not a space, from index i. */
function nextSolid(tokens: FormulaToken[], i: number): number {
    let j = i;
    while (j < tokens.length && tokens[j]?.kind === 'space') j += 1;
    return j;
}

/** The ranges a formula reads on its own sheet `own` and others; 'any' when that cannot be told. */
export function formulaReads(formula: string, own: string): Reads {
    let tokens: FormulaToken[];
    try {
        tokens = tokenizeFormula(formula);
    } catch (err) {
        if (err instanceof FormulaSyntaxError) return 'any';
        throw err;
    }
    const out: Array<{ sheet: string; range: CellRange }> = [];
    for (let i = 0; i < tokens.length; i += 1) {
        const step = tokenRead(tokens, i, own);
        if (step === 'any') return 'any';
        if (step.read) out.push(step.read);
        i = step.last;
    }
    return out;
}

/** True for a token after which the reads cannot be told. */
function readsAnything(t: FormulaToken): boolean {
    if (t.kind === 'function') return READS_ANY.has(t.text.toUpperCase());
    if (t.kind === 'name' || t.kind === 'structured') return true;
    return t.kind === 'ref' && !t.prefix?.external && t.prefix !== undefined && t.prefix.sheets.length !== 1;
}

/** What the token at `i` reads (a ref with the ":" ranges that follow it) and the last token it used. */
function tokenRead(tokens: FormulaToken[], i: number, own: string): { read: { sheet: string; range: CellRange } | null; last: number } | 'any' {
    const t = tokens[i] as FormulaToken;
    if (readsAnything(t)) return 'any';
    if (t.kind !== 'ref' || !t.area || t.prefix?.external) return { read: null, last: i };
    const run = rangeRun(tokens, i, areaRange(t.area));
    return run === 'any' ? 'any' : { read: { sheet: (t.prefix?.sheets[0] ?? own).toLowerCase(), range: run.range }, last: run.last };
}

/** A ref followed by ":" and more refs ("A1:B5", "A1:B2:C3") as one range, and the last token it used. */
function rangeRun(tokens: FormulaToken[], i: number, first: CellRange): { range: CellRange; last: number } | 'any' {
    let range = first;
    let last = i;
    for (let colon = nextSolid(tokens, last + 1); tokens[colon]?.kind === 'operator' && tokens[colon]?.text === ':'; colon = nextSolid(tokens, last + 1)) {
        const end = tokens[nextSolid(tokens, colon + 1)];
        if (end?.kind !== 'ref' || !end.area || end.prefix) return 'any';
        range = union(range, areaRange(end.area));
        last = nextSolid(tokens, colon + 1);
    }
    return { range, last };
}

/** The formula text of a cell of a shared formula, as it reads in that cell. */
function sharedText(group: SharedGroup | undefined, own: string, row: number, col: number): string {
    if (!group?.master) return own;
    if (group.master.row === row && group.master.col === col) return group.formula;
    try {
        return shiftFormula(group.formula, row - group.master.row, col - group.master.col) ?? group.formula;
    } catch (err) {
        if (err instanceof FormulaSyntaxError) return group.formula;
        throw err;
    }
}

interface RawFormula { row: number; col: number; text: string; shared: string | null; array: string | null }

/** The formula cells of one sheet, read one row at a time (a large sheet is never held whole). */
function sheetFormulas(source: string, part: string): { raw: RawFormula[]; shared: ReadonlyMap<string, SharedGroup> } {
    const raw: RawFormula[] = [];
    const scan = scanSheet(source, {
        partName: part,
        wantRow: () => true,
        onRow: (row) => {
            for (const cell of row.cells) {
                const f = cell.hasFormula ? firstChild(cell.el, 'f') : null;
                if (!f) continue;
                const t = attributeValue(f, 't');
                raw.push({ row: cell.row, col: cell.col, text: textContent(f), shared: t === 'shared' ? attributeValue(f, 'si') ?? '' : null, array: t === 'array' ? attributeValue(f, 'ref') ?? '' : null });
            }
        },
    });
    return { raw, shared: scan.shared };
}

/** The formula cells of the given parts with what each reads. */
function formulaNodes(draft: XlsxDraft, wb: WorkbookInfo, parts: ReadonlySet<string>): FormulaNode[] {
    const nodes: FormulaNode[] = [];
    for (const entry of wb.sheets) {
        if (!entry.part || !parts.has(entry.part) || !draft.hasPart(entry.part)) continue;
        const { raw, shared } = sheetFormulas(draft.text(entry.part), entry.part);
        for (const f of raw) {
            const text = f.shared === null ? f.text : sharedText(shared.get(f.shared), f.text, f.row, f.col);
            const spill = f.array === null ? null : parseRange(f.array);
            nodes.push({ part: entry.part, sheet: entry.name.toLowerCase(), row: f.row, col: f.col, reads: formulaReads(text, entry.name), spill, dirty: false });
        }
    }
    return nodes;
}

class DependencyWalk {
    readonly #cells = new Map<string, FormulaNode[]>();
    readonly #large = new Map<string, Array<{ node: FormulaNode; range: CellRange }>>();
    readonly #queue: Array<{ sheet: string; range: CellRange }> = [];
    readonly dirty = new Map<string, Set<string>>();
    work = 0;

    constructor(nodes: FormulaNode[]) {
        for (const node of nodes) {
            if (node.reads === 'any') continue;
            for (const read of node.reads) this.#index(node, read.sheet, read.range);
        }
    }

    /** A small read indexed cell by cell, a large one kept as a range. */
    #index(node: FormulaNode, sheet: string, range: CellRange): void {
        if (rangeCellCount(range) > INDEXED_AREA) {
            const list = this.#large.get(sheet) ?? [];
            list.push({ node, range });
            this.#large.set(sheet, list);
            return;
        }
        for (let r = range.top; r <= range.bottom; r += 1) {
            for (let c = range.left; c <= range.right; c += 1) {
                const key = `${sheet}!${r}:${c}`;
                const list = this.#cells.get(key);
                if (list) list.push(node);
                else this.#cells.set(key, [node]);
            }
        }
    }

    mark(node: FormulaNode): void {
        if (node.dirty) return;
        node.dirty = true;
        const keys = this.dirty.get(node.part) ?? new Set<string>();
        this.dirty.set(node.part, keys);
        keys.add(`${node.row}:${node.col}`);
        const own = { top: node.row, left: node.col, bottom: node.row, right: node.col };
        if (node.spill) {
            for (let r = node.spill.top; r <= node.spill.bottom; r += 1) for (let c = node.spill.left; c <= node.spill.right; c += 1) keys.add(`${r}:${c}`);
        }
        this.#queue.push({ sheet: node.sheet, range: node.spill ? union(own, node.spill) : own });
    }

    push(sheet: string, range: CellRange): void {
        this.#queue.push({ sheet, range });
    }

    /** Follows the queue; false when the work budget ran out. */
    run(): boolean {
        while (this.#queue.length) {
            const { sheet, range } = this.#queue.pop() as { sheet: string; range: CellRange };
            this.#reachCells(sheet, range);
            for (const { node, range: read } of this.#large.get(sheet) ?? []) {
                this.work += 1;
                if (!node.dirty && rangesOverlap(read, range)) this.mark(node);
            }
            if (this.work > WORK_BUDGET) return false;
        }
        return true;
    }

    #reachCells(sheet: string, range: CellRange): void {
        if (rangeCellCount(range) > this.#cells.size) {
            const prefix = `${sheet}!`;
            for (const [key, list] of this.#cells) {
                this.work += 1;
                if (!key.startsWith(prefix)) continue;
                const [r, c] = key.slice(prefix.length).split(':').map(Number) as [number, number];
                if (inRange(range, r, c)) for (const node of list) this.mark(node);
            }
            return;
        }
        for (let r = range.top; r <= range.bottom; r += 1) {
            for (let c = range.left; c <= range.right; c += 1) {
                this.work += 1;
                for (const node of this.#cells.get(`${sheet}!${r}:${c}`) ?? []) this.mark(node);
            }
        }
    }
}

export function dirtyCells(draft: XlsxDraft, wb: WorkbookInfo, written: WrittenCells, parts: ReadonlySet<string>): Map<string, Set<string>> | null {
    const nodes = formulaNodes(draft, wb, parts);
    const walk = new DependencyWalk(nodes);
    const nameOf = new Map(wb.sheets.filter((s) => s.part).map((s) => [s.part as string, s.name.toLowerCase()]));
    const at = new Map(nodes.map((n) => [`${n.part}|${n.row}:${n.col}`, n]));
    const arrays = nodes.filter((n) => n.spill);
    let any = false;
    for (const [part, ranges] of written) {
        const sheet = nameOf.get(part);
        if (sheet === undefined) continue;
        for (const range of ranges === 'all' ? [WHOLE] : ranges) {
            any = true;
            walk.push(sheet, range);
            for (const node of writtenFormulas(part, range, nodes, at)) walk.mark(node);
            for (const node of arrays) if (node.part === part && rangesOverlap(range, node.spill as CellRange)) walk.mark(node);
        }
    }
    if (any) for (const node of nodes) if (node.reads === 'any') walk.mark(node);
    return walk.run() ? walk.dirty : null;
}

/** The formula cells inside a written range (formulas the edit wrote itself). */
function writtenFormulas(part: string, range: CellRange, nodes: FormulaNode[], at: Map<string, FormulaNode>): FormulaNode[] {
    if (rangeCellCount(range) > nodes.length) return nodes.filter((n) => n.part === part && inRange(range, n.row, n.col));
    const out: FormulaNode[] = [];
    for (let r = range.top; r <= range.bottom; r += 1) {
        for (let c = range.left; c <= range.right; c += 1) {
            const node = at.get(`${part}|${r}:${c}`);
            if (node) out.push(node);
        }
    }
    return out;
}
