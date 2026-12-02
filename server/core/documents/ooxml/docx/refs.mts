/**
 * The ref grammar of a Word document, the same in the styles view, the selection block and the
 * targets of an edit:
 *
 *   p:<id>              a paragraph (its id from the outline: a w14:paraId, or "p12@<hash>",
 *                       "header1:p2@<hash>"); a bare id is read the same way
 *   p:<id>..p:<id>      every paragraph of one story from the first to the second, inclusive
 *   t2                  body table 2 (all its cells)
 *   t2!B3, t2!A1:D1     cells of table 2 by column letter and row number (grid columns; a merged
 *                       cell answers for every column it covers)
 *
 *   resolveRefs(model, refs)   { paragraphs, tables, cells, unknown } in the order given, each once
 */
import { findParagraph, type DocxModel, type DocxParagraph } from './model.mts';
import { cellAt, tableRows } from './tableGrid.mts';
import { wChildren } from './wordXml.mts';
import type { XmlElement } from '../xmlSpans.mts';

export interface CellRef { table: number; row: number; column: number; tc: XmlElement }

export interface ResolvedRefs {
    paragraphs: DocxParagraph[];
    /** 1-based table numbers named whole ("t2"). */
    tables: number[];
    cells: CellRef[];
    unknown: string[];
    /** Why a ref names nothing, for a refusal ("belongs to another version"). */
    problems: string[];
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** "B3" -> { column: 2, row: 3 }; null for anything else. */
export function cellName(text: string): { column: number; row: number } | null {
    const upper = text.trim().toUpperCase();
    let at = 0;
    let column = 0;
    while (at < upper.length && LETTERS.includes(upper[at] as string)) {
        column = column * 26 + LETTERS.indexOf(upper[at] as string) + 1;
        at += 1;
    }
    const row = Number(upper.slice(at));
    return column > 0 && at > 0 && Number.isSafeInteger(row) && row > 0 ? { column, row } : null;
}

/** "B" for column 2. */
export function columnLetter(column: number): string {
    let out = '';
    for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) out = LETTERS[(n - 1) % 26] + out;
    return out;
}

/** The 1-based table number of "t2" / "t2!B3", or 0. */
function tableNumber(ref: string): number {
    const bang = ref.indexOf('!');
    const head = bang < 0 ? ref : ref.slice(0, bang);
    if (!head.startsWith('t')) return 0;
    const n = Number(head.slice(1));
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

const paragraphId = (ref: string): string => (ref.startsWith('p:') ? ref.slice(2) : ref);

function paragraphRange(model: DocxModel, ref: string, out: ResolvedRefs): boolean {
    const dots = ref.indexOf('..');
    if (dots < 0) return false;
    const a = findParagraph(model, paragraphId(ref.slice(0, dots)));
    const b = findParagraph(model, paragraphId(ref.slice(dots + 2)));
    if (typeof a === 'string' || typeof b === 'string' || a.story !== b.story) {
        out.unknown.push(ref);
        out.problems.push(typeof a === 'string' ? a : typeof b === 'string' ? b : `${ref} runs from one story into another.`);
        return true;
    }
    const list = a.story.paragraphs;
    const [from, to] = [list.indexOf(a), list.indexOf(b)].sort((x, y) => x - y) as [number, number];
    out.paragraphs.push(...list.slice(from, to + 1));
    return true;
}

function cellsOf(model: DocxModel, table: number, range: string): CellRef[] | null {
    const tbl = model.tables[table - 1];
    if (!tbl) return null;
    const [first, last] = range.split(':');
    const a = cellName(first ?? '');
    const b = last === undefined ? a : cellName(last);
    if (!a || !b) return null;
    const rows = tableRows(tbl);
    const out: CellRef[] = [];
    for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row += 1) {
        for (let column = Math.min(a.column, b.column); column <= Math.max(a.column, b.column); column += 1) {
            const cell = rows[row - 1] ? cellAt(rows[row - 1] as XmlElement, column) : undefined;
            if (cell && !out.some((c) => c.tc === cell.tc)) out.push({ table, row, column: cell.column, tc: cell.tc });
        }
    }
    return out.length ? out : null;
}

function tableRef(model: DocxModel, ref: string, out: ResolvedRefs): boolean {
    const table = tableNumber(ref);
    if (!table) return false;
    if (!model.tables[table - 1]) {
        out.unknown.push(ref);
        out.problems.push(`There is no table ${table}; this document has ${model.tables.length}.`);
        return true;
    }
    const bang = ref.indexOf('!');
    if (bang < 0) {
        if (!out.tables.includes(table)) out.tables.push(table);
        return true;
    }
    const cells = cellsOf(model, table, ref.slice(bang + 1));
    if (cells) out.cells.push(...cells.filter((c) => !out.cells.some((x) => x.tc === c.tc)));
    else {
        out.unknown.push(ref);
        out.problems.push(`${ref} names no cell of table ${table}.`);
    }
    return true;
}

/** The paragraphs of the named cells, in order. */
export function cellParagraphs(model: DocxModel, cells: readonly CellRef[]): DocxParagraph[] {
    return cells.flatMap((c) => wChildren(c.tc, 'p').map((el) => model.byElement.get(el)).filter((p): p is DocxParagraph => Boolean(p)));
}

export function resolveRefs(model: DocxModel, refs: readonly unknown[]): ResolvedRefs {
    const out: ResolvedRefs = { paragraphs: [], tables: [], cells: [], unknown: [], problems: [] };
    for (const raw of refs) {
        const ref = typeof raw === 'string' ? raw.trim() : '';
        if (!ref) continue;
        if (paragraphRange(model, ref, out) || tableRef(model, ref, out)) continue;
        const found = findParagraph(model, paragraphId(ref));
        if (typeof found === 'string') {
            out.unknown.push(ref);
            out.problems.push(found);
        } else out.paragraphs.push(found);
    }
    out.paragraphs = [...new Set(out.paragraphs)];
    return out;
}
