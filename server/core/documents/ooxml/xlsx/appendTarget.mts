/**
 * Where append_rows and append_column work: the one table of the sheet (or the
 * table named), else the block of data on the sheet. Gives its columns, header row
 * and header texts, and its last data row.
 */
import { columnIndex, columnLetters } from './cellRef.mts';
import { cellText, type ReadEnv } from './cellRead.mts';
import { XlsxRefusal, type XlsxEditContext } from './editContext.mts';
import type { SheetScan } from './sheetScan.mts';
import { dataRowsOf, sheetTables, type TableInfo } from './tables.mts';

export interface AppendTarget {
    table: TableInfo | null;
    left: number;
    right: number;
    /** The header row, or null (a table without one, an empty sheet). */
    headerRow: number | null;
    /** The last row holding data (the header row when there is no data yet; 0 for an empty sheet). */
    lastRow: number;
}

export function chooseTable(ctx: XlsxEditContext, part: string, sheet: string, name: unknown): TableInfo | null {
    const tables = sheetTables(ctx.draft, part);
    if (name !== undefined) {
        const wanted = String(name).toLowerCase();
        const table = tables.find((t) => t.displayName.toLowerCase() === wanted || t.name.toLowerCase() === wanted);
        if (!table) throw new XlsxRefusal(`"${sheet}" has no table called "${String(name)}".${tables.length ? ` Its tables are: ${tables.map((t) => t.displayName).join(', ')}.` : ''}`);
        return table;
    }
    if (tables.length > 1) throw new XlsxRefusal(`"${sheet}" has several tables (${tables.map((t) => t.displayName).join(', ')}); say which one with "table".`);
    return tables[0] ?? null;
}

export function appendTarget(ctx: XlsxEditContext, part: string, sheet: string, tableName: unknown, light: SheetScan): AppendTarget {
    const table = chooseTable(ctx, part, sheet, tableName);
    if (table) {
        const rows = dataRowsOf(table);
        let lastRow = rows.top - 1;
        for (const r of light.rowIndex) if (r.hasData && r.r >= rows.top && r.r <= rows.bottom) lastRow = r.r;
        return { table, left: table.ref.left, right: table.ref.right, headerRow: table.headerRows > 0 ? table.ref.top : null, lastRow };
    }
    const data = light.data;
    if (!data) return { table: null, left: 1, right: 1, headerRow: null, lastRow: 0 };
    return { table: null, left: data.left, right: data.right, headerRow: data.top, lastRow: data.bottom };
}

export function readEnvOf(ctx: XlsxEditContext, scan: SheetScan): ReadEnv {
    const strings = ctx.strings();
    return { stringAt: (i) => strings?.textAt(i), styles: ctx.styles(), date1904: ctx.workbook().date1904, shared: scan.shared };
}

/** Header text per column of the target (table column names for a table). */
export function headerTexts(ctx: XlsxEditContext, scan: SheetScan, target: AppendTarget): Map<number, string> {
    const out = new Map<number, string>();
    if (target.table) {
        target.table.columns.forEach((c, i) => out.set(target.left + i, c.name));
        return out;
    }
    if (target.headerRow === null) return out;
    const env = readEnvOf(ctx, scan);
    const row = scan.rows.get(target.headerRow);
    for (let col = target.left; col <= target.right; col += 1) out.set(col, cellText(row?.cells.find((c) => c.col === col), env));
    return out;
}

/** The column a key names: a header text (any case), or the letters of a column of the target. */
export function columnForKey(key: string, headers: Map<number, string>, target: AppendTarget): number | null {
    const lower = key.trim().toLowerCase();
    for (const [col, text] of headers) if (lower && text.trim().toLowerCase() === lower) return col;
    const trimmed = key.trim();
    const col = trimmed === trimmed.toUpperCase() ? columnIndex(trimmed) : 0;
    return col >= target.left && col <= target.right ? col : null;
}

export function describeHeaders(headers: Map<number, string>): string {
    return [...headers].map(([col, text]) => (text ? `${text} (${columnLetters(col)})` : columnLetters(col))).join(', ');
}
