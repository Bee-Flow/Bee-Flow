/**
 * The overview of one worksheet: where its data is, how it looks to a person
 * (hidden, frozen panes, the header row), and everything an edit has to respect
 * (tables, merges, conditional formats, validations, charts, pivots, protection).
 * Read with one streaming pass that keeps only the first rows (header guess and
 * number formats per column).
 */
import { columnLetters, rangeName } from './cellRef.mts';
import { cellText, readCell, type ReadEnv } from './cellRead.mts';
import type { XlsxDraft } from './draft.mts';
import { commentCount, sheetCharts, sheetPivots, type ChartInfo, type PivotInfo } from './linkedParts.mts';
import { isSheetProtected, mergedRanges } from './sheetFacts.mts';
import { scanSheet, type SheetScan } from './sheetScan.mts';
import { headerRowOf, sheetTables } from './tables.mts';
import type { SheetEntry } from './workbook.mts';
import { attributeValue, childElements, descendants, firstChild, textContent, type XmlElement } from '../xmlSpans.mts';

const SAMPLE_ROWS = 60;

export interface SheetOverview {
    name: string;
    index: number;
    state: SheetEntry['state'];
    kind: SheetEntry['kind'];
    usedRange: string | null;
    frozen: { rows: number; columns: number } | null;
    headerRow: { row: number; cells: Array<{ column: string; text: string }> } | null;
    tables: Array<{ name: string; ref: string; columns: string[]; totalsRow: boolean }>;
    merges: string[];
    numberFormats: Array<{ column: string; format: string }>;
    conditionalFormats: Array<{ range: string; kinds: string[] }>;
    dataValidations: Array<{ range: string; type: string }>;
    charts: ChartInfo[];
    pivots: PivotInfo[];
    protected: boolean;
    comments: number;
    hasFormulas: boolean;
    hiddenColumns: string[];
}

export function frozenPanes(scan: SheetScan): SheetOverview['frozen'] {
    const views = firstChild(scan.root, 'sheetViews');
    const pane = views ? [...descendants(views, 'pane')][0] : undefined;
    const state = pane ? attributeValue(pane, 'state') : undefined;
    if (!pane || (state !== 'frozen' && state !== 'frozenSplit')) return null;
    return { rows: Number(attributeValue(pane, 'ySplit') ?? 0), columns: Number(attributeValue(pane, 'xSplit') ?? 0) };
}

export function headerGuess(scan: SheetScan, env: ReadEnv, tableHeader: number | null): SheetOverview['headerRow'] {
    const row = tableHeader ?? scan.data?.top;
    const cells = row !== undefined ? scan.rows.get(row)?.cells.filter((c) => c.hasData) ?? [] : [];
    if (row === undefined || !cells.length) return null;
    const allText = cells.every((c) => c.type === 's' || c.type === 'inlineStr' || c.type === 'str');
    if (!allText && tableHeader === null) return null;
    return { row, cells: cells.map((c) => ({ column: columnLetters(c.col), text: cellText(c, env) })) };
}

function numberFormats(scan: SheetScan, env: ReadEnv, header: number | null): SheetOverview['numberFormats'] {
    const counts = new Map<number, Map<string, number>>();
    for (const [r, row] of scan.rows) {
        if (header !== null && r <= header) continue;
        for (const cell of row.cells) {
            if (!cell.hasData) continue;
            const format = readCell(cell, env).numberFormat;
            if (!format) continue;
            const perCol = counts.get(cell.col) ?? new Map<string, number>();
            perCol.set(format, (perCol.get(format) ?? 0) + 1);
            counts.set(cell.col, perCol);
        }
    }
    return [...counts].sort((a, b) => a[0] - b[0]).map(([col, perCol]) => ({
        column: columnLetters(col),
        format: [...perCol].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '',
    }));
}

/** The sqref attribute, or the text of an x14 <xm:sqref> child. */
function sqrefOf(el: XmlElement): string {
    const attr = attributeValue(el, 'sqref');
    if (attr !== undefined) return attr;
    const child = firstChild(el, 'sqref');
    return child ? textContent(child).trim() : '';
}

export function conditionalFormats(scan: SheetScan): SheetOverview['conditionalFormats'] {
    const out: SheetOverview['conditionalFormats'] = [];
    for (const el of descendants(scan.root, 'conditionalFormatting')) {
        const kinds = childElements(el, 'cfRule').map((r) => attributeValue(r, 'type') ?? 'rule');
        out.push({ range: sqrefOf(el), kinds });
    }
    return out;
}

export function dataValidations(scan: SheetScan): SheetOverview['dataValidations'] {
    const out: SheetOverview['dataValidations'] = [];
    for (const el of descendants(scan.root, 'dataValidation')) {
        out.push({ range: sqrefOf(el), type: attributeValue(el, 'type') ?? 'any' });
    }
    return out;
}

export function hiddenColumns(scan: SheetScan): string[] {
    const cols = firstChild(scan.root, 'cols');
    const out: string[] = [];
    for (const el of cols ? childElements(cols, 'col') : []) {
        const hidden = attributeValue(el, 'hidden');
        if (hidden !== '1' && hidden !== 'true') continue;
        const min = Number(attributeValue(el, 'min'));
        const max = Number(attributeValue(el, 'max'));
        out.push(min === max ? columnLetters(min) : `${columnLetters(min)}:${columnLetters(max)}`);
    }
    return out;
}

/** The overview of a worksheet; `envOf` gives the value reader for the scan. */
export function sheetOverview(draft: XlsxDraft, entry: SheetEntry, envOf: (scan: SheetScan) => ReadEnv): SheetOverview {
    const base = { name: entry.name, index: entry.index, state: entry.state, kind: entry.kind };
    if (entry.kind !== 'worksheet' || !entry.part || !draft.hasPart(entry.part)) {
        const charts = entry.part && draft.hasPart(entry.part) ? sheetCharts(draft, entry.part) : [];
        return { ...base, usedRange: null, frozen: null, headerRow: null, tables: [], merges: [], numberFormats: [], conditionalFormats: [], dataValidations: [], charts, pivots: [], protected: false, comments: 0, hasFormulas: false, hiddenColumns: [] };
    }
    let seen = 0;
    const scan = scanSheet(draft.text(entry.part), { partName: entry.part, wantRow: () => (seen += 1) <= SAMPLE_ROWS });
    const env = envOf(scan);
    const tables = sheetTables(draft, entry.part);
    const tableHeader = tables.length === 1 ? headerRowOf(tables[0] as (typeof tables)[number]) : null;
    const header = headerGuess(scan, env, tableHeader);
    return {
        ...base,
        usedRange: scan.data ? rangeName(scan.data) : null,
        frozen: frozenPanes(scan),
        headerRow: header,
        tables: tables.map((t) => ({ name: t.displayName, ref: rangeName(t.ref), columns: t.columns.map((c) => c.name), totalsRow: t.totalsRows > 0 })),
        merges: mergedRanges(scan).map(rangeName),
        numberFormats: numberFormats(scan, env, header?.row ?? null),
        conditionalFormats: conditionalFormats(scan),
        dataValidations: dataValidations(scan),
        charts: sheetCharts(draft, entry.part),
        pivots: sheetPivots(draft, entry.part),
        protected: isSheetProtected(scan),
        comments: commentCount(draft, entry.part),
        hasFormulas: scan.hasFormulas,
        hiddenColumns: hiddenColumns(scan),
    };
}
