/**
 * insert_rows { sheet, before: 12 | after: 11, count?: 1, extendRanges?: false }
 *
 * New empty rows in the middle of a sheet, the way Excel inserts them: every row at or below
 * the insertion point moves down, and with it every place that names those rows by number,
 * in the whole workbook: formulas on every sheet (a range that spans the new rows grows:
 * SUM(B2:B10) with two rows inserted before row 5 becomes SUM(B2:B12)), shared and array
 * formulas, defined names and the print area, conditional formats and data validations,
 * merged cells, hyperlinks, tables and their filters, chart series, picture and chart
 * anchors, the dimension and the selection (./rowShift.mts, ./rowShiftSheet.mts,
 * ./rowShiftShared.mts, ./formulaSites.mts). The new rows take the format and height of the
 * row above (of the row below when the row above is a table header); a table's calculated
 * columns are filled in. Rows that moved keep their own formats, so a totals row stays bold.
 *
 * extendRanges: ranges that end on the row just above the new rows grow over them too, for
 * rows added to the end of a block above its totals (SUM(B2:B10) in row 11, rows inserted
 * before row 11: SUM(B2:B11)). Without it, as in Excel, they do not, and a warning says so.
 *
 * Refused (nothing changes): a protected sheet unless the person confirmed, pivot tables on
 * the sheet or reading it, notes or comments at or below the new rows, an array formula or
 * what-if table cut by them, a formula that cannot be read, a 3D reference over the sheet,
 * rows pushed past the end of the sheet.
 */
import { cellName, MAX_ROW, parseCell, type CellRange } from './cellRef.mts';
import { readCell } from './cellRead.mts';
import { writeCellXml } from './cellWrite.mts';
import { XlsxArgError, XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { readEnvOf } from './appendTarget.mts';
import { rewriteFormulaSites } from './formulaSites.mts';
import { shiftFormula } from './formulaRewrite.mts';
import { sheetPivots } from './linkedParts.mts';
import { insertRowsInFormula, type RowInsert } from './rowShift.mts';
import { shiftDrawings, shiftTables, worksheetShiftSplices } from './rowShiftSheet.mts';
import { unshareWhereNeeded } from './rowShiftShared.mts';
import { isSheetProtected, prefixOf } from './sheetFacts.mts';
import { sheetRef } from './sheetRef.mts';
import type { RowInfo, SheetScan } from './sheetScan.mts';
import { planRows, type RowPlan } from './sheetWriter.mts';
import { sheetTables, type TableInfo } from './tables.mts';
import { relTypeIs, type SheetEntry, type WorkbookInfo } from './workbook.mts';
import { attributeValue, descendants, firstChild } from '../xmlSpans.mts';

const COPIED_ROW_ATTRIBUTES = ['s', 'customFormat', 'ht', 'customHeight', 'outlineLevel'];

type Sheet = SheetEntry & { part: string };

function rowNumber(raw: unknown): number | null {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_ROW ? n : null;
}

function readPlace(args: Record<string, unknown>): { at: number; by: number } {
    const before = args.before === undefined ? undefined : rowNumber(args.before);
    const after = args.after === undefined ? undefined : rowNumber(args.after);
    if ((before === undefined) === (after === undefined)) throw new XlsxArgError('insert_rows needs either "before" (the row the new rows go above) or "after" (the row they go below), as a row number.');
    if (before === null || after === null) throw new XlsxArgError('"before" and "after" are row numbers, from 1.');
    const by = args.count === undefined ? 1 : rowNumber(args.count);
    if (by === null) throw new XlsxArgError('"count" is the number of rows to insert, 1 or more.');
    const at = before ?? (after as number) + 1;
    if (at > MAX_ROW) throw new XlsxRefusal('There is no room below the last row a sheet can have.');
    return { at, by };
}

function relatedParts(ctx: XlsxEditContext, part: string, suffixes: readonly string[]): string[] {
    return ctx.draft.relationships(part)
        .filter((r) => !r.external && r.partName && suffixes.some((s) => relTypeIs(r.type, s)) && ctx.draft.hasPart(r.partName))
        .map((r) => r.partName as string);
}

/** Notes and threaded comments are tied to a cell by its number: those at or below the new rows cannot move with them yet. */
function assertNoCommentsBelow(ctx: XlsxEditContext, sheet: Sheet, at: number): void {
    for (const part of relatedParts(ctx, sheet.part, ['comments', 'threadedComment'])) {
        for (const el of descendants(ctx.draft.xml(part).root)) {
            const ref = el.local === 'comment' || el.local === 'threadedComment' ? attributeValue(el, 'ref') : undefined;
            const row = ref ? (parseCell(ref)?.row ?? 0) : 0;
            if (row >= at) throw new XlsxRefusal(`"${sheet.name}" has a note or comment at ${ref}, at or below the new rows; inserting rows above notes is not supported yet.`);
        }
    }
}

function pivotReading(ctx: XlsxEditContext, wb: WorkbookInfo, sheet: string): boolean {
    return wb.pivotCacheParts.some((part) => {
        if (!ctx.draft.hasPart(part)) return false;
        const source = firstChild(firstChild(ctx.draft.xml(part).root, 'cacheSource') ?? ctx.draft.xml(part).root, 'worksheetSource');
        const name = source ? attributeValue(source, 'sheet') : undefined;
        return name !== undefined && name.toLowerCase() === sheet.toLowerCase();
    });
}

function assertInsertable(ctx: XlsxEditContext, sheet: Sheet, at: number, scan: SheetScan): void {
    const protection = firstChild(scan.root, 'sheetProtection');
    const allowed = protection !== undefined && attributeValue(protection, 'insertRows') === '0';
    if (isSheetProtected(scan) && !allowed && !ctx.acknowledged.has('protected_sheet')) {
        throw new XlsxRefusal(`"${sheet.name}" is protected against inserting rows. Ask the person to confirm the change to the protected sheet first.`);
    }
    if (sheetPivots(ctx.draft, sheet.part).length) throw new XlsxRefusal(`"${sheet.name}" holds a pivot table; inserting rows on a sheet with a pivot table is not supported.`);
    if (pivotReading(ctx, ctx.workbook(), sheet.name)) throw new XlsxRefusal(`A pivot table reads its data from "${sheet.name}"; inserting rows there is not supported, because the pivot table's source would not follow.`);
    assertNoCommentsBelow(ctx, sheet, at);
}

/** Per part that holds formulas, the sheet an unprefixed reference in it means. */
function sheetContexts(ctx: XlsxEditContext, wb: WorkbookInfo): Map<string, string> {
    const out = new Map<string, string>();
    for (const s of wb.sheets) {
        if (!s.part || !ctx.draft.hasPart(s.part)) continue;
        out.set(s.part, s.name);
        for (const t of sheetTables(ctx.draft, s.part)) out.set(t.part, s.name);
    }
    return out;
}

/** The row the new rows copy their look from: the one above, or the one below when the one above is a table header. */
function templateRow(scan: SheetScan, ins: RowInsert, tables: readonly TableInfo[]): RowInfo | undefined {
    const aboveIsHeader = tables.some((t) => t.headerRows > 0 && t.ref.top === ins.at - 1);
    return aboveIsHeader ? scan.rows.get(ins.at + ins.by) : scan.rows.get(ins.at - 1);
}

/** Calculated table columns over the new rows: column -> the formula of the data row above. */
function calculatedFormulas(ctx: XlsxEditContext, scan: SheetScan, ins: RowInsert, tables: readonly TableInfo[]): Map<number, string> {
    const out = new Map<number, string>();
    const above = scan.rows.get(ins.at - 1);
    const env = readEnvOf(ctx, scan);
    for (const t of tables) {
        const dataTop = t.ref.top + (t.headerRows > 0 ? 1 : 0);
        if (ins.at - 1 < dataTop || ins.at + ins.by - 1 > t.ref.bottom - t.totalsRows) continue;
        t.columns.forEach((c, i) => {
            const cell = c.calculatedColumnFormula ? above?.cells.find((x) => x.col === t.ref.left + i) : undefined;
            const formula = cell ? readCell(cell, env).formula : undefined;
            if (formula) out.set(t.ref.left + i, formula);
        });
    }
    return out;
}

interface NewRows { plan: Map<number, RowPlan>; formulas: number; right: number }

function planNewRows(ctx: XlsxEditContext, scan: SheetScan, ins: RowInsert, tables: readonly TableInfo[]): NewRows {
    const template = templateRow(scan, ins, tables);
    const formulas = calculatedFormulas(ctx, scan, ins, tables);
    const attrs = template ? template.el.attributes.filter((a) => COPIED_ROW_ATTRIBUTES.includes(a.name)).map((a) => ` ${a.name}="${a.value}"`).join('') : '';
    const p = prefixOf(scan);
    const plan = new Map<number, RowPlan>();
    let count = 0;
    let right = 1;
    for (let r = ins.at; r < ins.at + ins.by; r += 1) {
        const cells = new Map<number, string>();
        for (const cell of template?.cells ?? []) {
            const above = formulas.get(cell.col);
            if (above) {
                const formula = shiftFormula(above, r - (ins.at - 1), 0) ?? above;
                cells.set(cell.col, writeCellXml(ctx, scan, { row: r, col: cell.col, input: { content: { kind: 'formula', formula } }, baseStyle: cell.style }));
                count += 1;
            } else if (cell.style) {
                cells.set(cell.col, `<${p}c r="${cellName(r, cell.col)}" s="${cell.style}"/>`);
            }
            right = Math.max(right, cell.col);
        }
        if (cells.size || attrs) plan.set(r, { cells, newRowAttributes: attrs });
    }
    return { plan, formulas: count, right };
}

function warningsFor(ins: RowInsert, formulas: number): string[] {
    const out: string[] = [];
    const above = [...new Set(ins.report.endingAbove)];
    if (above.length) {
        const one = above.length === 1;
        out.push(`${above.length} formula${one ? '' : 's'} read${one ? 's' : ''} a range that ends on row ${ins.at - 1}, just above the new rows, so ${one ? 'it does' : 'they do'} not include them (as in Excel), e.g. =${above[0]}. If the new rows belong to that block, change ${one ? 'that formula' : 'those formulas'} with set_cells.`);
    }
    if (formulas) out.push(`Excel calculates the ${formulas} new formula${formulas === 1 ? '' : 's'} when the file is opened.`);
    return out;
}

function shiftEverything(ctx: XlsxEditContext, sheet: Sheet, ins: RowInsert): number {
    const wb = ctx.workbook();
    const contexts = sheetContexts(ctx, wb);
    const tables = sheetTables(ctx.draft, sheet.part);
    unshareWhereNeeded(ctx, ins, sheet.part, contexts);
    ctx.draft.splice(sheet.part, worksheetShiftSplices(ctx.draft.text(sheet.part), ins, sheet.part));
    shiftTables(ctx.draft, tables, ins);
    shiftDrawings(ctx.draft, sheet.part, ins);
    let refusal: XlsxRefusal | null = null;
    const report = rewriteFormulaSites(ctx.draft, wb, {
        formula: (text, part) => {
            if (refusal) return null;
            try {
                return insertRowsInFormula(text, ins, contexts.get(part) ?? null);
            } catch (err) {
                if (!(err instanceof XlsxRefusal)) throw err;
                refusal = err;
                return null;
            }
        },
    });
    if (refusal) throw refusal;
    if (report.unreadable) {
        throw new XlsxRefusal(`${report.unreadable} formula${report.unreadable === 1 ? '' : 's'} in the workbook could not be read, so the references in ${report.unreadable === 1 ? 'it' : 'them'} could not be moved with the rows; nothing was changed.`);
    }
    ctx.workbookChanged();
    return report.formulas;
}

export function insertRows(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const sheet = ctx.sheet(args.sheet) as Sheet;
    const { at, by } = readPlace(args);
    const wb = ctx.workbook();
    const ins: RowInsert = { sheet: sheet.name, at, by, extend: args.extendRanges === true, order: wb.sheets.map((s) => s.name), report: { endingAbove: [] } };
    assertInsertable(ctx, sheet, at, ctx.scan(sheet.part, { shallow: true }));
    const moved = shiftEverything(ctx, sheet, ins);
    const scan = ctx.scan(sheet.part, { wantRow: (r) => r === at - 1 || r === at + by });
    const { plan, formulas, right } = planNewRows(ctx, scan, ins, sheetTables(ctx.draft, sheet.part));
    if (plan.size) ctx.draft.splice(sheet.part, planRows(scan, plan, prefixOf(scan)));
    const written: CellRange = { top: at, left: 1, bottom: at + by - 1, right };
    ctx.valuesChanged(sheet.part, formulas > 0, [written]);
    const lastCol = Math.max(right, scan.used?.right ?? 1);
    return {
        summary: `Inserted ${by} row${by === 1 ? '' : 's'} on "${sheet.name}" before row ${at} (rows ${at} to ${at + by - 1} are new; the rows below moved down by ${by})${moved ? `; ${moved} formula${moved === 1 ? '' : 's'} and references updated` : ''}.`,
        warnings: warningsFor(ins, formulas),
        refs: [sheetRef(sheet.name, { top: Math.max(1, at - 1), left: scan.used?.left ?? 1, bottom: Math.min(MAX_ROW, at + by), right: lastCol })],
        show: 'values',
    };
}
