/**
 * Excel tables (xl/tables/tableN.xml) of a worksheet: where they are, their
 * columns, and the edits the operations make to them (a column renamed with its
 * header cell, the range grown by appended rows or a new column).
 *
 *   sheetTables(draft, sheetPart)          TableInfo per table part the sheet links to
 *   allTables(draft, wb)                   every table of every worksheet, with its sheet
 *   renameTableColumn(draft, t, index, name)
 *   growTable(draft, t, { bottom?, newColumn? })   ref (and its autoFilter) extended
 */
import { parseRange, rangeName, type CellRange } from './cellRef.mts';
import type { XlsxDraft } from './draft.mts';
import { relTypeIs, type WorkbookInfo } from './workbook.mts';
import { attributeValue, childElements, escapeAttribute, firstChild, setAttribute, insertChild, type Splice } from '../xmlSpans.mts';

export interface TableColumn {
    id: number;
    name: string;
    totalsRowFunction: string | null;
    calculatedColumnFormula: boolean;
}

export interface TableInfo {
    part: string;
    sheetPart: string;
    name: string;
    displayName: string;
    ref: CellRange;
    headerRows: number;
    totalsRows: number;
    columns: TableColumn[];
}

function readTable(draft: XlsxDraft, part: string, sheetPart: string): TableInfo | null {
    const root = draft.xml(part).root;
    const ref = parseRange(attributeValue(root, 'ref') ?? '');
    if (!ref) return null;
    const list = firstChild(root, 'tableColumns');
    const columns = (list ? childElements(list, 'tableColumn') : []).map((el) => ({
        id: Number(attributeValue(el, 'id') ?? 0),
        name: attributeValue(el, 'name') ?? '',
        totalsRowFunction: attributeValue(el, 'totalsRowFunction') ?? null,
        calculatedColumnFormula: Boolean(firstChild(el, 'calculatedColumnFormula')),
    }));
    return {
        part, sheetPart, ref, columns,
        name: attributeValue(root, 'name') ?? '',
        displayName: attributeValue(root, 'displayName') ?? attributeValue(root, 'name') ?? '',
        headerRows: Number(attributeValue(root, 'headerRowCount') ?? 1),
        totalsRows: Number(attributeValue(root, 'totalsRowCount') ?? 0),
    };
}

export function sheetTables(draft: XlsxDraft, sheetPart: string): TableInfo[] {
    const out: TableInfo[] = [];
    for (const rel of draft.relationships(sheetPart)) {
        if (rel.external || !rel.partName || !relTypeIs(rel.type, 'table') || !draft.hasPart(rel.partName)) continue;
        const table = readTable(draft, rel.partName, sheetPart);
        if (table) out.push(table);
    }
    return out;
}

export function allTables(draft: XlsxDraft, wb: WorkbookInfo): Array<TableInfo & { sheet: string }> {
    const out: Array<TableInfo & { sheet: string }> = [];
    for (const s of wb.sheets) {
        if (!s.part || !draft.hasPart(s.part)) continue;
        for (const t of sheetTables(draft, s.part)) out.push({ ...t, sheet: s.name });
    }
    return out;
}

/** The header row of a table, or null when it has none. */
export function headerRowOf(t: TableInfo): number | null {
    return t.headerRows > 0 ? t.ref.top : null;
}

/** The rows of a table's data (no header, no totals). */
export function dataRowsOf(t: TableInfo): { top: number; bottom: number } {
    return { top: t.ref.top + (t.headerRows > 0 ? 1 : 0), bottom: t.ref.bottom - t.totalsRows };
}

export function renameTableColumn(draft: XlsxDraft, t: TableInfo, index: number, name: string): void {
    const doc = draft.xml(t.part);
    const list = firstChild(doc.root, 'tableColumns');
    const el = list ? childElements(list, 'tableColumn')[index] : undefined;
    if (!el) return;
    draft.splice(t.part, [setAttribute(doc.source, el, 'name', name)]);
}

export interface TableGrowth {
    bottom?: number;
    /** A column added on the right, with this name. */
    newColumn?: string;
}

/** The table's ref (and its own autoFilter's ref) grown; a new column appended to tableColumns. */
export function growTable(draft: XlsxDraft, t: TableInfo, growth: TableGrowth): CellRange {
    const doc = draft.xml(t.part);
    const ref: CellRange = { ...t.ref, bottom: growth.bottom ?? t.ref.bottom, right: t.ref.right + (growth.newColumn !== undefined ? 1 : 0) };
    const splices: Splice[] = [setAttribute(doc.source, doc.root, 'ref', rangeName(ref))];
    const filter = firstChild(doc.root, 'autoFilter');
    if (filter) {
        const filterRef = { ...ref, bottom: ref.bottom - t.totalsRows };
        splices.push(setAttribute(doc.source, filter, 'ref', rangeName(filterRef)));
    }
    const list = firstChild(doc.root, 'tableColumns');
    if (growth.newColumn !== undefined && list) {
        const p = list.prefix ? `${list.prefix}:` : '';
        const id = Math.max(0, ...t.columns.map((c) => c.id)) + 1;
        splices.push(insertChild(doc.source, list, `<${p}tableColumn id="${id}" name="${escapeAttribute(growth.newColumn)}"/>`, 'end'));
        splices.push(setAttribute(doc.source, list, 'count', String(t.columns.length + 1)));
    }
    draft.splice(t.part, splices);
    return ref;
}
