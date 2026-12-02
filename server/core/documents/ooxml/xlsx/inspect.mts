/**
 * The 'xlsx.inspect' worker job: what a workbook holds, for choosing an edit.
 *
 *   run(pkg, { view: 'overview' | 'cells' | 'styles', sheet?, range?, cursor? })
 *     overview  workbook facts and one entry per sheet (./inspectSheet.mts), paged by sheet
 *     cells     the cells of a range of one sheet (./inspectCells.mts), paged by row
 *     styles    the cell formats (./inspectStyles.mts), paged by format index
 * Pages are capped by OFFICE_INSPECT_MAX_ROWS and OFFICE_INSPECT_MAX_CHARS; a page
 * that stops early carries `nextCursor`. Nothing is changed. Hidden sheets, rows
 * and columns are always reported as hidden.
 */
import { officeEditLimits } from '../limits.mts';
import type { OoxmlPackage } from '../package.mts';
import type { ReadEnv } from './cellRead.mts';
import { XlsxDraft } from './draft.mts';
import { cellsView, type CellsView } from './inspectCells.mts';
import { sheetOverview, type SheetOverview } from './inspectSheet.mts';
import { stylesView, type StylesView } from './inspectStyles.mts';
import { readSharedStrings } from './sharedStrings.mts';
import type { SheetScan } from './sheetScan.mts';
import { StylesBook } from './styles.mts';
import { findSheet, readWorkbook, type WorkbookInfo } from './workbook.mts';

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

export type InspectResult = WorkbookOverview | ({ view: 'cells' } & CellsView) | ({ view: 'styles' } & StylesView) | { view: string; error: string };

interface InspectArgs {
    view?: unknown;
    sheet?: unknown;
    range?: unknown;
    cursor?: unknown;
}

class Reader {
    readonly draft: XlsxDraft;
    readonly wb: WorkbookInfo;
    readonly styles: StylesBook | null;
    #strings: string[] | null = null;

    constructor(pkg: OoxmlPackage) {
        this.draft = new XlsxDraft(pkg);
        this.wb = readWorkbook(this.draft);
        const stylesPart = this.wb.stylesPart;
        this.styles = stylesPart && this.draft.hasPart(stylesPart) ? new StylesBook(this.draft, stylesPart) : null;
    }

    stringAt(i: number): string | undefined {
        if (!this.#strings) {
            const part = this.wb.sharedStringsPart;
            this.#strings = part && this.draft.hasPart(part) ? readSharedStrings(this.draft.text(part), part).items : [];
        }
        return this.#strings[i];
    }

    envOf(scan: SheetScan): ReadEnv {
        return { stringAt: (i) => this.stringAt(i), styles: this.styles, date1904: this.wb.date1904, shared: scan.shared };
    }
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

function cells(reader: Reader, args: InspectArgs): InspectResult {
    const { wb } = reader;
    const entry = args.sheet === undefined ? wb.sheets.find((s) => s.kind === 'worksheet' && s.state === 'visible') : findSheet(wb, String(args.sheet));
    if (!entry) return { view: 'cells', error: `There is no sheet called "${String(args.sheet)}". The sheets are: ${wb.sheets.map((s) => s.name).join(', ')}.` };
    if (entry.kind !== 'worksheet' || !entry.part || !reader.draft.hasPart(entry.part)) return { view: 'cells', error: `"${entry.name}" is a chart sheet or special sheet without cells.` };
    const { inspectMaxChars, inspectMaxRows } = officeEditLimits();
    const view = cellsView({
        sheet: entry.name, part: entry.part, source: reader.draft.text(entry.part), range: args.range, cursor: args.cursor,
        maxRows: inspectMaxRows, maxChars: inspectMaxChars, envOf: (scan) => reader.envOf(scan),
    });
    return typeof view === 'string' ? { view: 'cells', error: view } : { view: 'cells', ...view };
}

export function inspectWorkbook(pkg: OoxmlPackage, args: InspectArgs = {}): InspectResult {
    if (pkg.format.family !== 'spreadsheet') return { view: String(args.view ?? ''), error: 'This file is not an Excel workbook.' };
    const reader = new Reader(pkg);
    const view = args.view ?? 'overview';
    if (view === 'overview') return overview(pkg, reader, args.cursor);
    if (view === 'cells') return cells(reader, args);
    if (view === 'styles') {
        const { inspectMaxChars, inspectMaxRows } = officeEditLimits();
        return { view: 'styles', ...stylesView(reader.styles, args.cursor, inspectMaxRows, inspectMaxChars) };
    }
    return { view: String(view), error: 'For an Excel workbook the views are: overview, cells, styles.' };
}

export function run(pkg: OoxmlPackage, args: unknown): { result: InspectResult } {
    return { result: inspectWorkbook(pkg, (args ?? {}) as InspectArgs) };
}
