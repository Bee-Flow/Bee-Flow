import { cellName, type CellRange } from './cellRef.mts';
import { rawValue, type ReadEnv } from './cellRead.mts';
import { isDateFormat } from './numFmt.mts';
import type { WorkbookReader } from './reader.mts';
import { parseSheetRef, sheetRef } from './sheetRef.mts';
import { scanSheet, type CellInfo } from './sheetScan.mts';

const MAX_COLUMNS = 32;

class Total {
    numbers = 0;
    otherValues = 0;
    errorCells = 0;
    formulas = 0;
    formulasWithoutValue = 0;
    sum = 0;
    correction = 0;
    min = Infinity;
    max = -Infinity;

    add(cell: CellInfo, env: ReadEnv): void {
        const { kind, value } = rawValue(cell, env);
        if (cell.hasFormula) {
            this.formulas++;
            if (kind === 'empty') this.formulasWithoutValue++;
        }
        if (kind === 'empty') return;
        if (kind === 'error') { this.errorCells++; return; }
        const fmt = env.styles?.xfNumFmt(cell.style ?? 0);
        if (typeof value !== 'number' || (fmt && isDateFormat(fmt.id, fmt.code))) { this.otherValues++; return; }
        this.numbers++;
        const next = this.sum + value;
        this.correction += Math.abs(this.sum) >= Math.abs(value) ? (this.sum - next) + value : (value - next) + this.sum;
        this.sum = next;
        this.min = Math.min(this.min, value);
        this.max = Math.max(this.max, value);
    }

    result() {
        const sum = this.sum + this.correction;
        return {
            numbers: this.numbers, otherValues: this.otherValues, errorCells: this.errorCells,
            formulas: this.formulas, formulasWithoutValue: this.formulasWithoutValue,
            sum: Number.isFinite(sum) ? sum : null,
            min: this.numbers ? this.min : null,
            max: this.numbers ? this.max : null,
            average: this.numbers && Number.isFinite(sum) ? sum / this.numbers : null,
        };
    }
}

function scanTotals(reader: WorkbookReader, part: string, range: CellRange) {
    const columns = Array.from({ length: range.right - range.left + 1 }, () => new Total());
    const env: ReadEnv = {
        styles: reader.styles, date1904: reader.wb.date1904, stringAt: (i) => reader.stringAt(i), shared: new Map(),
    };
    let rowsWithData = 0;
    scanSheet(reader.draft.text(part), {
        partName: part,
        wantRow: (r) => r >= range.top && r <= range.bottom,
        onRow: (row) => {
            let hasData = false;
            for (const cell of row.cells) {
                if (!cell.hasData || cell.col < range.left || cell.col > range.right) continue;
                hasData = true;
                columns[cell.col - range.left]?.add(cell, env);
            }
            if (hasData) rowsWithData++;
        },
    });
    return { rowsWithData, columns: columns.map((total, i) => ({ column: cellName(1, range.left + i).slice(0, -1), ...total.result() })) };
}

/** Totals over the complete range, without putting its rows into the model context. */
export function columnTotals(reader: WorkbookReader, args: { sheet?: unknown; range?: unknown }) {
    const ref = parseSheetRef(args.range);
    const range = ref?.range;
    if (!range) return { view: 'totals' as const, error: 'Choose a range such as Data!D2:D10001 or Data!D:D.' };
    if (range.right - range.left + 1 > MAX_COLUMNS) return { view: 'totals' as const, error: `Choose at most ${MAX_COLUMNS} columns at a time.` };
    const sheet = reader.worksheet(ref.sheet ?? args.sheet);
    if (typeof sheet === 'string') return { view: 'totals' as const, error: sheet };
    return {
        view: 'totals' as const, range: sheetRef(sheet.name, range),
        ...scanTotals(reader, sheet.part, range),
        note: 'Includes hidden and filtered rows. Uses saved formula values, which may be stale. Errors and formulas without a value are counted separately. Dates and text are excluded from numeric totals.',
    };
}
