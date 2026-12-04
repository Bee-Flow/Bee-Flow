/**
 * What inserting or deleting rows on a sheet shares (./insertRows.mts, ./deleteRows.mts):
 *
 *   assertRowsEditable(ctx, sheet, at, scan, change)   refuses, nothing changed: a protected
 *       sheet unless the person confirmed (or its protection allows the change), a pivot table on
 *       the sheet or reading it, notes or comments at or below row `at` (tied to a cell by its
 *       number, they cannot move with the rows yet)
 *   sheetContexts(ctx, wb)    per part that holds formulas, the sheet an unprefixed reference in it means
 *   rowFormulaPass(ctx, move) every formula of the workbook moved with `move(text, sheet)` (a refusal
 *       it throws stops the pass); refuses when a formula cannot be read. Returns the formulas changed
 *   rowNumber(raw)            a row number argument (1 to the last row), or null
 */
import { MAX_ROW, parseCell } from './cellRef.mts';
import { XlsxRefusal, type XlsxEditContext } from './editContext.mts';
import { rewriteFormulaSites } from './formulaSites.mts';
import { sheetPivots } from './linkedParts.mts';
import { isSheetProtected } from './sheetFacts.mts';
import type { SheetScan } from './sheetScan.mts';
import { sheetTables } from './tables.mts';
import { relTypeIs, type SheetEntry, type WorkbookInfo } from './workbook.mts';
import { attributeValue, descendants, firstChild } from '../xmlSpans.mts';

type Sheet = SheetEntry & { part: string };

/** The change in words, and the protection attribute that allows it. */
const CHANGES = {
    insert: { doing: 'inserting rows', allows: 'insertRows', place: 'at or below the new rows', notes: 'inserting rows above notes' },
    delete: { doing: 'deleting rows', allows: 'deleteRows', place: 'at or below the deleted rows', notes: 'deleting rows above or on notes' },
} as const;

export type RowChange = keyof typeof CHANGES;

function relatedParts(ctx: XlsxEditContext, part: string, suffixes: readonly string[]): string[] {
    return ctx.draft.relationships(part)
        .filter((r) => !r.external && r.partName && suffixes.some((s) => relTypeIs(r.type, s)) && ctx.draft.hasPart(r.partName))
        .map((r) => r.partName as string);
}

function assertNoCommentsBelow(ctx: XlsxEditContext, sheet: Sheet, at: number, change: RowChange): void {
    const words = CHANGES[change];
    for (const part of relatedParts(ctx, sheet.part, ['comments', 'threadedComment'])) {
        for (const el of descendants(ctx.draft.xml(part).root)) {
            const ref = el.local === 'comment' || el.local === 'threadedComment' ? attributeValue(el, 'ref') : undefined;
            const row = ref ? (parseCell(ref)?.row ?? 0) : 0;
            if (row >= at) throw new XlsxRefusal(`"${sheet.name}" has a note or comment at ${ref}, ${words.place}; ${words.notes} is not supported yet.`);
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

export function assertRowsEditable(ctx: XlsxEditContext, sheet: Sheet, at: number, scan: SheetScan, change: RowChange): void {
    const words = CHANGES[change];
    const protection = firstChild(scan.root, 'sheetProtection');
    const allowed = protection !== undefined && attributeValue(protection, words.allows) === '0';
    if (isSheetProtected(scan) && !allowed && !ctx.acknowledged.has('protected_sheet')) {
        throw new XlsxRefusal(`"${sheet.name}" is protected against ${words.doing}. Ask the person to confirm the change to the protected sheet first.`);
    }
    if (sheetPivots(ctx.draft, sheet.part).length) throw new XlsxRefusal(`"${sheet.name}" holds a pivot table; ${words.doing} on a sheet with a pivot table is not supported.`);
    if (pivotReading(ctx, ctx.workbook(), sheet.name)) throw new XlsxRefusal(`A pivot table reads its data from "${sheet.name}"; ${words.doing} there is not supported, because the pivot table's source would not follow.`);
    assertNoCommentsBelow(ctx, sheet, at, change);
}

/** Per part that holds formulas, the sheet an unprefixed reference in it means. */
export function sheetContexts(ctx: XlsxEditContext, wb: WorkbookInfo): Map<string, string> {
    const out = new Map<string, string>();
    for (const s of wb.sheets) {
        if (!s.part || !ctx.draft.hasPart(s.part)) continue;
        out.set(s.part, s.name);
        for (const t of sheetTables(ctx.draft, s.part)) out.set(t.part, s.name);
    }
    return out;
}

export function rowNumber(raw: unknown): number | null {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_ROW ? n : null;
}

export function rowFormulaPass(ctx: XlsxEditContext, move: (text: string, sheet: string | null) => string | null): number {
    const contexts = sheetContexts(ctx, ctx.workbook());
    let refusal: XlsxRefusal | null = null;
    const report = rewriteFormulaSites(ctx.draft, ctx.workbook(), {
        formula: (text, part) => {
            if (refusal) return null;
            try {
                return move(text, contexts.get(part) ?? null);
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
    return report.formulas;
}
