/**
 * The 'xlsx.values' worker job: every cell value of every worksheet, for comparing two versions of a workbook
 * (./compareValues.mts). A formula cell gives its stored result and is listed among the formulas.
 *
 *   run(pkg, { maxCells? }) -> { result: { sheets: [{ name, cells: { "B2": "1134.7" }, formulas: ["F2"] }], truncated } }
 *
 * Values as text: numbers as JavaScript writes them, dates as ISO dates, booleans TRUE/FALSE, errors as shown.
 * At most `maxCells` cells in all (default MAX_CELLS); past that `truncated` is true.
 */
import type { OoxmlPackage } from '../package.mts';
import { readCell } from './cellRead.mts';
import { XlsxDraft } from './draft.mts';
import { WorkbookReader } from './reader.mts';
import { scanSheet } from './sheetScan.mts';

export const MAX_CELLS = 200_000;

export interface SheetValues { name: string; cells: Record<string, string>; formulas: string[] }
export interface WorkbookValues { sheets: SheetValues[]; truncated: boolean }

function textOf(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
}

export function workbookValues(reader: WorkbookReader, maxCells = MAX_CELLS): WorkbookValues {
    const sheets: SheetValues[] = [];
    let left = maxCells;
    let truncated = false;
    for (const entry of reader.wb.sheets) {
        const sheet = entry.part && entry.kind === 'worksheet' ? reader.worksheet(entry.name) : null;
        if (!sheet || typeof sheet === 'string') continue;
        const scan = scanSheet(reader.draft.text(sheet.part), { partName: sheet.part, wantRow: () => true });
        const env = reader.envOf(scan);
        const out: SheetValues = { name: sheet.name, cells: {}, formulas: [] };
        for (const r of [...scan.rows.keys()].sort((a, b) => a - b)) {
            for (const cell of scan.rows.get(r)?.cells ?? []) {
                if (!cell.hasData) continue;
                if (left <= 0) { truncated = true; break; }
                const reading = readCell(cell, env);
                out.cells[reading.address] = textOf(reading.value);
                if (reading.formula !== undefined) out.formulas.push(reading.address);
                left -= 1;
            }
        }
        sheets.push(out);
    }
    return { sheets, truncated };
}

export function run(pkg: OoxmlPackage, args: unknown): { result: WorkbookValues | { error: string } } {
    if (pkg.format.family !== 'spreadsheet') return { result: { error: 'This file is not an Excel workbook.' } };
    const asked = Number((args as { maxCells?: unknown } | null)?.maxCells);
    return { result: workbookValues(new WorkbookReader(new XlsxDraft(pkg)), Number.isInteger(asked) && asked > 0 ? asked : MAX_CELLS) };
}
