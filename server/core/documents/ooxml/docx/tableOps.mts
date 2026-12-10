/**
 * Table operations on a Word document: insert_table, set_table_cell (the text of one cell)
 * and add_table_row (a copy of the last row with new cell texts). Tables are
 * numbered from 1 in document order, rows from 1, columns by grid column from 1
 * (a merged cell answers for every grid column it covers).
 *
 * A new row copies the last row's row, cell, paragraph and first-run properties;
 * tracked-change markers, vertical merges and the w14 paragraph ids are left
 * out of the copy, and every cell gets one paragraph with its text.
 */
import { prefixOf, wordRunContent } from '../runText.mts';
import type { Splice, XmlElement } from '../xmlSpans.mts';
import type { DocxModel, DocxParagraph } from './model.mts';
import { deleteParagraph, rewriteParagraph } from './paragraphOps.mts';
import { cellAt, columnCount, hasNestedTable, rowCells, tableRows } from './tableGrid.mts';
import { CELL_DROP, copyWithout, PARAGRAPH_DROP, ROW_DROP, RUN_DROP, startTagWithoutIds } from './wordCopy.mts';
import { W_NS, wChild, wChildren } from './wordXml.mts';

/** A native Word table placed after a top-level body paragraph. */
export function insertTable(p: DocxParagraph, rows: readonly (readonly string[])[]): Splice[] | string {
    if (p.story.kind !== 'body' || p.el.parent?.local !== 'body' || p.fieldAfter) {
        return 'Insert the table after a body paragraph outside a table, field or content control.';
    }
    const w = prefixOf(p.el);
    const cols = rows[0]?.length ?? 0;
    const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
        .map((edge) => `<${w}${edge} ${w}val="single" ${w}sz="4" ${w}color="auto"/>`).join('');
    const props = `<${w}tblPr><${w}tblW ${w}w="5000" ${w}type="pct"/><${w}tblBorders>${borders}</${w}tblBorders></${w}tblPr>`;
    const grid = `<${w}tblGrid>${`<${w}gridCol/>`.repeat(cols)}</${w}tblGrid>`;
    const body = rows.map((row) => {
        const cells = row.map((text) => `<${w}tc><${w}p><${w}r>${wordRunContent(w, text)}</${w}r></${w}p></${w}tc>`).join('');
        return `<${w}tr>${cells}</${w}tr>`;
    }).join('');
    return [{ start: p.el.span.end, end: p.el.span.end, text: `<${w}tbl>${props}${grid}${body}</${w}tbl>` }];
}

export interface CellEdit {
    splices: Splice[];
    /** The cell's paragraphs, all of which this edit changes. */
    paragraphs: DocxParagraph[];
}

function tableOf(model: DocxModel, table: number): XmlElement | string {
    const tbl = model.tables[table - 1];
    if (tbl) return tbl;
    return model.tables.length ? `There is no table ${table}; this document has ${model.tables.length} table${model.tables.length === 1 ? '' : 's'}.` : 'This document has no tables.';
}

function onlyParagraphs(tc: XmlElement): boolean {
    return tc.children.every((c) => c.kind !== 'element' || (c.uri === W_NS && (c.local === 'tcPr' || c.local === 'p')));
}

/** Which cell `row`, `column` of table `table` is, or why it cannot be set. */
function cellFor(model: DocxModel, table: number, row: number, column: number): XmlElement | string {
    const tbl = tableOf(model, table);
    if (typeof tbl === 'string') return tbl;
    const rows = tableRows(tbl);
    const tr = rows[row - 1];
    if (!tr) return `Table ${table} has ${rows.length} row${rows.length === 1 ? '' : 's'}; there is no row ${row}.`;
    const cell = column <= columnCount(tbl) ? cellAt(tr, column) : undefined;
    if (!cell) return `Row ${row} of table ${table} has no cell in column ${column}.`;
    if (cell.continuesAbove) return `The cell at row ${row}, column ${column} of table ${table} is merged with the cell above it; set the text of the first cell of that merged block.`;
    if (hasNestedTable(cell.tc) || !onlyParagraphs(cell.tc)) return `The cell at row ${row}, column ${column} of table ${table} holds more than paragraphs of text (a table or a content control), so it cannot be set here.`;
    return cell.tc;
}

export function setTableCell(model: DocxModel, table: number, row: number, column: number, text: string): CellEdit | string {
    const tc = cellFor(model, table, row, column);
    if (typeof tc === 'string') return tc;
    const paragraphs = wChildren(tc, 'p').map((el) => model.byElement.get(el)).filter((p): p is DocxParagraph => Boolean(p));
    const [first, ...rest] = paragraphs;
    if (!first) return `The cell at row ${row}, column ${column} of table ${table} has no paragraph.`;
    const splices: Splice[] = [];
    const rewritten = rewriteParagraph(first, text);
    if (typeof rewritten === 'string') return rewritten;
    splices.push(...rewritten);
    for (const p of rest) {
        const removed = deleteParagraph(p);
        if (typeof removed === 'string') return removed;
        splices.push(...removed);
    }
    return { splices, paragraphs };
}

function cellXml(model: DocxModel, source: string, tc: XmlElement, text: string): string {
    const w = prefixOf(tc);
    const p = wChild(tc, 'p');
    const para = p ? model.byElement.get(p) : undefined;
    const run = para ? wChildren(para.el, 'r').find((r) => para.pt.pieces.some((x) => x.run === r)) : undefined;
    const rPr = run ? copyWithout(source, wChild(run, 'rPr'), RUN_DROP) : '';
    const pPr = p ? copyWithout(source, wChild(p, 'pPr'), PARAGRAPH_DROP) : '';
    const runXml = text ? `<${w}r>${rPr}${wordRunContent(w, text)}</${w}r>` : '';
    return `<${w}tc>${copyWithout(source, wChild(tc, 'tcPr'), CELL_DROP)}<${w}p>${pPr}${runXml}</${w}p></${w}tc>`;
}

function rowBlocker(tr: XmlElement): boolean {
    return tr.children.some((c) => c.kind === 'element' && !(c.uri === W_NS && ['trPr', 'tblPrEx', 'tc'].includes(c.local)));
}

export function addTableRow(model: DocxModel, table: number, cells: readonly string[]): Splice[] | string {
    const tbl = tableOf(model, table);
    if (typeof tbl === 'string') return tbl;
    const rows = tableRows(tbl);
    const last = rows[rows.length - 1];
    if (!last) return `Table ${table} has no rows to copy.`;
    if (rowBlocker(last)) return `The last row of table ${table} holds content controls or other markup around its cells, so it cannot be copied here.`;
    const lastCells = rowCells(last);
    if (cells.length > lastCells.length) return `The last row of table ${table} has ${lastCells.length} cell${lastCells.length === 1 ? '' : 's'}; ${cells.length} texts were given.`;
    if (lastCells.some((c) => hasNestedTable(c.tc))) return `The last row of table ${table} holds a table inside a cell, so it cannot be copied here.`;
    const source = model.body.doc.source;
    const w = prefixOf(last);
    const props = copyWithout(source, wChild(last, 'tblPrEx'), ROW_DROP) + copyWithout(source, wChild(last, 'trPr'), ROW_DROP);
    const body = lastCells.map((c, n) => cellXml(model, source, c.tc, cells[n] ?? '')).join('');
    const open = last.selfClosing ? `<${w}tr>` : startTagWithoutIds(source, last);
    return [{ start: last.span.end, end: last.span.end, text: `${open}${props}${body}</${last.name}>` }];
}
