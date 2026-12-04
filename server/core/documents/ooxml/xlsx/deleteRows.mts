/**
 * delete_rows { sheet, from: 12, count?: 1 }
 *
 * Rows deleted from the middle of a sheet, the way Excel deletes them (the mirror of
 * ./insertRows.mts): the rows go with their cells, every row below moves up, and with it every
 * place that names those rows by number, in the whole workbook: formulas on every sheet (a range
 * that spans the deleted rows shrinks: SUM(B2:B10) with rows 5 and 6 deleted becomes SUM(B2:B8);
 * a reference to a deleted cell or a range wholly in the deleted rows becomes #REF!), shared and
 * array formulas, defined names and the print area, conditional formats and data validations,
 * merged cells, hyperlinks, tables and their filters, chart series, picture and chart anchors,
 * the dimension and the selection (./rowDelete.mts, ./rowDeleteSheet.mts,
 * ./rowShiftShared.mts, ./formulaSites.mts). A merge, conditional format, validation or
 * hyperlink wholly in the deleted rows is removed with them; a name or chart series that read
 * only deleted rows reads #REF!, as in Excel, and the answer says how many formulas do.
 *
 * Refused (nothing changes): a protected sheet unless the person confirmed, pivot tables on
 * the sheet or reading it, notes or comments at or below the deleted rows, an array formula or
 * what-if table cut by them, a formula that cannot be read, a 3D reference over the sheet, and
 * a table that would lose its header row, its totals row, every data row, or go entirely.
 */
import { MAX_ROW } from './cellRef.mts';
import { XlsxArgError, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { deletedRow, deleteRowsInFormula, type RowDelete } from './rowDelete.mts';
import { assertTablesKeep, deleteInDrawings, deleteInTables, worksheetDeleteSplices } from './rowDeleteSheet.mts';
import { assertRowsEditable, rowFormulaPass, rowNumber, sheetContexts } from './rowEditGuards.mts';
import { unshareForMove, type RowMove } from './rowShiftShared.mts';
import { sheetRef } from './sheetRef.mts';
import { sheetTables } from './tables.mts';
import type { SheetEntry } from './workbook.mts';

type Sheet = SheetEntry & { part: string };

function readPlace(args: Record<string, unknown>): { at: number; by: number } {
    if (args.from === undefined) throw new XlsxArgError('delete_rows needs "from": the first row to delete, as a row number.');
    const at = rowNumber(args.from);
    if (at === null) throw new XlsxArgError('"from" is a row number, from 1.');
    const by = args.count === undefined ? 1 : rowNumber(args.count);
    if (by === null) throw new XlsxArgError('"count" is the number of rows to delete, 1 or more.');
    if (at + by - 1 > MAX_ROW) throw new XlsxArgError(`A sheet has no rows past ${MAX_ROW}.`);
    return { at, by };
}

function deleteEverywhere(ctx: XlsxEditContext, sheet: Sheet, del: RowDelete): number {
    const tables = sheetTables(ctx.draft, sheet.part);
    assertTablesKeep(tables, del);
    const quiet: RowDelete = { ...del, report: { refs: [] } };
    const move: RowMove = { row: (r) => deletedRow(r, quiet), formula: (text, s) => deleteRowsInFormula(text, quiet, s), doing: 'deleted' };
    unshareForMove(ctx, move, sheet.part, sheetContexts(ctx, ctx.workbook()));
    const { splices, strings } = worksheetDeleteSplices(ctx.draft.text(sheet.part), del, sheet.part);
    ctx.draft.splice(sheet.part, splices);
    for (let i = 0; i < strings; i += 1) ctx.strings()?.release();
    deleteInTables(ctx.draft, tables, del);
    deleteInDrawings(ctx.draft, sheet.part, del);
    const moved = rowFormulaPass(ctx, (text, s) => deleteRowsInFormula(text, del, s));
    ctx.workbookChanged();
    return moved;
}

function warningsFor(del: RowDelete): string[] {
    const refs = [...new Set(del.report.refs)];
    if (!refs.length) return [];
    const one = refs.length === 1;
    return [`${refs.length} formula${one ? '' : 's'} referred to the deleted rows and now read${one ? 's' : ''} #REF! (as in Excel), e.g. =${refs[0]}. Point ${one ? 'it' : 'them'} at the right cells with set_cells if ${one ? 'it is' : 'they are'} still needed.`];
}

export function deleteRows(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const sheet = ctx.sheet(args.sheet) as Sheet;
    const { at, by } = readPlace(args);
    const del: RowDelete = { sheet: sheet.name, at, by, order: ctx.workbook().sheets.map((s) => s.name), report: { refs: [] } };
    assertRowsEditable(ctx, sheet, at, ctx.scan(sheet.part, { shallow: true }), 'delete');
    const moved = deleteEverywhere(ctx, sheet, del);
    const scan = ctx.scan(sheet.part, { shallow: true });
    const left = scan.used?.left ?? 1;
    const right = scan.used?.right ?? 1;
    ctx.valuesChanged(sheet.part, false, [{ top: at, left, bottom: MAX_ROW, right }]);
    const last = at + by - 1;
    return {
        summary: `Deleted ${by === 1 ? `row ${at}` : `rows ${at} to ${last}`} on "${sheet.name}"; the rows below moved up by ${by}${moved ? `; ${moved} formula${moved === 1 ? '' : 's'} and references updated` : ''}.`,
        warnings: warningsFor(del),
        refs: [sheetRef(sheet.name, { top: Math.max(1, at - 1), left, bottom: Math.min(MAX_ROW, at), right })],
        show: 'values',
    };
}
