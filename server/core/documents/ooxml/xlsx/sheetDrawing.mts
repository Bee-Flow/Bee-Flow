/**
 * The drawing part of a worksheet, where its pictures (./picture.mts) and charts (./chart.mts) sit,
 * shared by the operations that add one:
 *
 *   sheetDrawing(ctx, entry)        the sheet's drawing part; a sheet without one gets a new, empty
 *                                   xl/drawings/drawingN.xml, a sheet → drawing relationship and a
 *                                   <drawing r:id> in its schema place
 *   nextObjectId(ctx, drawing)      a cNvPr id no object of the drawing has (at least 2)
 *   anchoredCells(ctx, drawing)     "row:col" (1-based) of the top-left cell of every object there
 *   appendAnchor(ctx, drawing, xml) an anchor added after the others
 *   freePartName(ctx, stem, ext)    "<stem>N.<ext>" for the first N no part has
 */
import type { XlsxEditContext } from './editContext.mts';
import { prefixOf } from './sheetFacts.mts';
import { sheetHead } from './sheetHead.mts';
import { REL_TYPE_BASE, relTypeIs, OFFICE_REL_NS, type SheetEntry } from './workbook.mts';
import { insertInOrder, WORKSHEET_ORDER } from './xmlOrder.mts';
import { attributeValue, descendants, firstChild, insertChild, textContent } from '../xmlSpans.mts';

export const XDR_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
export const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const DRAWING_TYPE = 'application/vnd.openxmlformats-officedocument.drawing+xml';

export function freePartName(ctx: XlsxEditContext, stem: string, ext: string): string {
    for (let n = 1; ; n += 1) {
        const name = `${stem}${n}.${ext}`;
        if (!ctx.draft.hasPart(name)) return name;
    }
}

export function sheetDrawing(ctx: XlsxEditContext, entry: SheetEntry & { part: string }): string {
    const existing = ctx.draft.relationships(entry.part).find((r) => !r.external && r.partName && relTypeIs(r.type, 'drawing') && ctx.draft.hasPart(r.partName));
    if (existing?.partName) return existing.partName;
    const drawing = freePartName(ctx, 'xl/drawings/drawing', 'xml');
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="${XDR_NS}" xmlns:a="${A_NS}"></xdr:wsDr>`;
    const sheetRel = ctx.draft.addPart(drawing, xml, { contentType: DRAWING_TYPE, relationship: { source: entry.part, type: `${REL_TYPE_BASE}drawing` } }) as string;
    const head = sheetHead(ctx.draft.text(entry.part), entry.part);
    const scan = head.asScan();
    ctx.draft.splice(entry.part, head.toFull([insertInOrder(scan.source, scan.root, 'drawing', `<${prefixOf(scan)}drawing xmlns:r="${OFFICE_REL_NS}" r:id="${sheetRel}"/>`, WORKSHEET_ORDER)]));
    return drawing;
}

export function nextObjectId(ctx: XlsxEditContext, drawing: string): number {
    const doc = ctx.draft.xml(drawing);
    return Math.max(1, ...[...descendants(doc.root, 'cNvPr')].map((el) => Number(attributeValue(el, 'id') ?? 0) || 0)) + 1;
}

export function anchoredCells(ctx: XlsxEditContext, drawing: string): Set<string> {
    const out = new Set<string>();
    for (const from of descendants(ctx.draft.xml(drawing).root, 'from')) {
        const row = firstChild(from, 'row');
        const col = firstChild(from, 'col');
        if (row && col) out.add(`${Number(textContent(row)) + 1}:${Number(textContent(col)) + 1}`);
    }
    return out;
}

export function appendAnchor(ctx: XlsxEditContext, drawing: string, xml: string): void {
    const doc = ctx.draft.xml(drawing);
    ctx.draft.splice(drawing, [insertChild(doc.source, doc.root, xml, 'end')]);
}
