/**
 * A selected header cell means its column: the person clicks the header "Btw" and says "this column".
 *
 *   headerColumnOf(reader, sheet, range)   when `range` lies in the header row of a table, or in the first row of
 *                                          the sheet's data when that row holds only text, the column(s) under it
 *                                          down to the last data row: { ref: "Q3!F1:F41", text: "Q3!F1 is the header
 *                                          of column F (F2:F41)." }; otherwise null
 *
 * The selection block (./selection.mts) prints the sentence, and the edit guard (integrations/officeEditGuards.mts)
 * counts the column as selected.
 */
import { columnLetters, rangeName, rangesOverlap, type CellRange } from './cellRef.mts';
import type { WorkbookReader, Worksheet } from './reader.mts';
import { sheetRef } from './sheetRef.mts';
import { scanSheet } from './sheetScan.mts';
import { dataRowsOf, headerRowOf, sheetTables } from './tables.mts';

const TEXT_TYPES = new Set(['s', 'inlineStr', 'str']);

function columnsText(range: CellRange): string {
    const first = columnLetters(range.left);
    return range.left === range.right ? `column ${first}` : `columns ${first}–${columnLetters(range.right)}`;
}

export function headerColumnOf(reader: WorkbookReader, sheet: Worksheet, range: CellRange): { ref: string; text: string } | null {
    if (range.top !== range.bottom) return null;
    const part = sheet.part;
    const table = sheetTables(reader.draft, part).find((t) => rangesOverlap(t.ref, range));
    let bottom = 0;
    if (table) {
        if (headerRowOf(table) !== range.top) return null;
        bottom = dataRowsOf(table).bottom;
    } else {
        const scan = scanSheet(reader.draft.text(part), { partName: part, wantRow: (r) => r === range.top });
        const data = scan.data;
        if (!data || data.top !== range.top) return null;
        const cells = scan.rows.get(range.top)?.cells.filter((c) => c.hasData && c.col >= range.left && c.col <= range.right) ?? [];
        if (!cells.length || !cells.every((c) => TEXT_TYPES.has(c.type ?? ''))) return null;
        bottom = data.bottom;
    }
    if (bottom <= range.top) return null;
    const below: CellRange = { top: range.top + 1, left: range.left, bottom, right: range.right };
    const whole: CellRange = { ...below, top: range.top };
    return { ref: sheetRef(sheet.name, whole), text: `${sheetRef(sheet.name, range)} is the header of ${columnsText(range)} (${rangeName(below)}).` };
}
