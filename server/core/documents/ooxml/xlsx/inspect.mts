/**
 * The 'xlsx.inspect' worker job: what a workbook holds, for choosing an edit.
 *
 *   run(pkg, { view: 'overview' | 'cells' | 'cellData' | 'styles', sheet?, range?, refs?, fields?, cursor? })
 *     overview  workbook facts and one entry per sheet (./inspectSheet.mts), paged by sheet
 *     cells     compact text (./cellsText.mts): a summary first; with range / refs the rows of
 *               those ranges as lines; fields ['format'] adds each cell's look; paged by row
 *     cellData  the cells of one range as structured readings (./inspectCells.mts), for code and tests
 *     styles    the cell formats (./inspectStyles.mts), paged by format index
 * Pages are capped by OFFICE_INSPECT_MAX_ROWS and OFFICE_INSPECT_MAX_CHARS; a page
 * that stops early carries `nextCursor`. Nothing is changed. Hidden sheets, rows
 * and columns are always reported as hidden.
 */
import { officeEditLimits } from '../limits.mts';
import type { OoxmlPackage } from '../package.mts';
import { cellsText, type CellsTextResult } from './cellsText.mts';
import { columnTotals } from './columnTotals.mts';
import { XlsxDraft } from './draft.mts';
import { cellsView, type CellsView } from './inspectCells.mts';
import { sheetOverview, type SheetOverview } from './inspectSheet.mts';
import { stylesView, type StylesView } from './inspectStyles.mts';
import { WorkbookReader as Reader } from './reader.mts';
import type { WorkbookInfo } from './workbook.mts';

export interface WorkbookOverview {
    view: 'overview';
    format: string;
    macroEnabled: boolean;
    packageHash: string;
    date1904: boolean;
    workbookProtected: boolean;
    sheetNames: string[];
    sheets: SheetOverview[];
    definedNames: Array<{ name: string; scope: string; formula: string; hidden?: true }>;
    externalLinks: number;
    nextCursor?: string;
}

export type InspectResult = WorkbookOverview | CellsTextResult | ({ view: 'cellData' } & CellsView) | ({ view: 'styles' } & StylesView) | ReturnType<typeof columnTotals> | { view: string; error: string };

interface InspectArgs {
    view?: unknown;
    sheet?: unknown;
    range?: unknown;
    refs?: unknown;
    fields?: unknown;
    cursor?: unknown;
}

function scopeOf(wb: WorkbookInfo, local: number | null): string {
    return local === null ? 'workbook' : (wb.sheets[local]?.name ?? `sheet ${local + 1}`);
}

function overview(pkg: OoxmlPackage, reader: Reader, cursor: unknown): WorkbookOverview {
    const { wb } = reader;
    const { inspectMaxChars, inspectMaxRows } = officeEditLimits();
    const start = Math.max(0, Number.isInteger(Number(cursor)) ? Number(cursor) : 0);
    const sheets: SheetOverview[] = [];
    let chars = 0;
    let i = start;
    for (; i < wb.sheets.length; i += 1) {
        if (inspectMaxRows > 0 && sheets.length >= inspectMaxRows) break;
        const entry = sheetOverview(reader.draft, wb.sheets[i] as WorkbookInfo['sheets'][number], (scan) => reader.envOf(scan));
        const size = JSON.stringify(entry).length;
        if (inspectMaxChars > 0 && sheets.length && chars + size > inspectMaxChars) break;
        sheets.push(entry);
        chars += size;
    }
    const result: WorkbookOverview = {
        view: 'overview',
        format: pkg.format.format,
        macroEnabled: pkg.format.macroEnabled,
        packageHash: pkg.sourceHash,
        date1904: wb.date1904,
        workbookProtected: wb.workbookProtected,
        sheetNames: wb.sheets.map((s) => s.name),
        sheets,
        definedNames: wb.definedNames.map((d) => ({ name: d.name, scope: scopeOf(wb, d.localSheetId), formula: d.formula, ...(d.hidden ? { hidden: true as const } : {}) })),
        externalLinks: wb.externalLinkParts.length,
    };
    if (i < wb.sheets.length) result.nextCursor = String(i);
    return result;
}

/** The cells of one range as structured readings (kind, value, formula, format); for tests and code, not the model. */
function cellData(reader: Reader, args: InspectArgs): InspectResult {
    const entry = reader.worksheet(args.sheet);
    if (typeof entry === 'string') return { view: 'cellData', error: entry };
    const { inspectMaxChars, inspectMaxRows } = officeEditLimits();
    const view = cellsView({
        sheet: entry.name, part: entry.part, source: reader.draft.text(entry.part), range: args.range, cursor: args.cursor,
        maxRows: inspectMaxRows, maxChars: inspectMaxChars, envOf: (scan) => reader.envOf(scan),
    });
    return typeof view === 'string' ? { view: 'cellData', error: view } : { view: 'cellData', ...view };
}

function cells(reader: Reader, args: InspectArgs): InspectResult {
    const { inspectMaxChars, inspectMaxRows } = officeEditLimits();
    const result = cellsText(reader, args, { maxRows: inspectMaxRows, maxChars: inspectMaxChars });
    return result.error ? { view: 'cells', error: result.error } : result;
}

export function inspectWorkbook(pkg: OoxmlPackage, args: InspectArgs = {}): InspectResult {
    if (pkg.format.family !== 'spreadsheet') return { view: String(args.view ?? ''), error: 'This file is not an Excel workbook.' };
    const reader = new Reader(new XlsxDraft(pkg));
    const view = args.view ?? 'overview';
    if (view === 'overview') return overview(pkg, reader, args.cursor);
    if (view === 'cells') return cells(reader, args);
    if (view === 'totals') return columnTotals(reader, args);
    if (view === 'cellData') return cellData(reader, args);
    if (view === 'styles') {
        const { inspectMaxChars, inspectMaxRows } = officeEditLimits();
        return { view: 'styles', ...stylesView(reader.styles, args.cursor, inspectMaxRows, inspectMaxChars) };
    }
    return { view: String(view), error: 'For an Excel workbook the views are: overview, cells, totals, styles.' };
}

export function run(pkg: OoxmlPackage, args: unknown): { result: InspectResult } {
    return { result: inspectWorkbook(pkg, (args ?? {}) as InspectArgs) };
}
