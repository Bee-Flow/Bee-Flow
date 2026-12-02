/**
 * The sheet and range an operation names, in the one ref grammar (./sheetRef.mts):
 * { sheet: "Data", range: "B2:D9" } or { range: "Data!B2:D9" } (the sheet from the ref), and
 * for operations that take several, { refs: ["Data!A1:D1", "Data!F2:F9"] }.
 *
 *   rangeTarget(ctx, args, op)     one { entry, range } or an XlsxArgError
 *   rangeTargets(ctx, args, op)    the targets of refs, else of sheet + range
 */
import type { CellRange } from './cellRef.mts';
import { XlsxArgError, type XlsxEditContext } from './editContext.mts';
import { parseSheetRef } from './sheetRef.mts';
import type { SheetEntry } from './workbook.mts';

export interface RangeTarget {
    entry: SheetEntry & { part: string };
    range: CellRange;
    /** The range as the call wrote it, for sentences. */
    text: string;
}

function one(ctx: XlsxEditContext, sheet: unknown, raw: unknown, op: string): RangeTarget {
    const ref = parseSheetRef(raw);
    if (!ref || !ref.range) throw new XlsxArgError(`${op} needs "range", such as "B2:D9" with "sheet", or "Data!B2:D9".`);
    return { entry: ctx.sheet(ref.sheet ?? sheet), range: ref.range, text: String(raw) };
}

export function rangeTarget(ctx: XlsxEditContext, args: Record<string, unknown>, op: string): RangeTarget {
    return one(ctx, args.sheet, args.range, op);
}

export function rangeTargets(ctx: XlsxEditContext, args: Record<string, unknown>, op: string): RangeTarget[] {
    if (args.refs === undefined) return [rangeTarget(ctx, args, op)];
    if (!Array.isArray(args.refs) || !args.refs.length) throw new XlsxArgError(`"refs" must be a list of ranges such as ["Data!A1:D1"].`);
    return args.refs.map((ref) => one(ctx, args.sheet, ref, op));
}
