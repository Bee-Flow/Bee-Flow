/**
 * The <c> XML for a value an operation writes, with the style the cell keeps or
 * takes: the cell's own format, else the format its row or column shows, a number
 * format laid over it when asked (or a date format for a date written into a cell
 * that does not show dates). A shared string the old value referenced is released.
 */
import { cellName } from './cellRef.mts';
import { cellXml, type CellInput } from './cellInput.mts';
import type { XlsxEditContext } from './editContext.mts';
import { isDateFormat } from './numFmt.mts';
import { cellAt, prefixOf, styleAt } from './sheetFacts.mts';
import type { CellInfo, SheetScan } from './sheetScan.mts';
import { deriveXf } from './styleDerive.mts';
import { escapeAttribute } from '../xmlEscape.mts';

export interface CellWrite {
    row: number;
    col: number;
    input: CellInput;
    /** The style to start from instead of the cell's own (for appended rows). */
    baseStyle?: number | null;
}

function dateFormatFor(iso: string): string {
    return iso.includes('T') ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd';
}

function styleFor(ctx: XlsxEditContext, base: number | null, input: CellInput): number | null {
    if (input.numberFormat !== undefined) return deriveXf(ctx.requireStyles(), base ?? 0, { numberFormat: input.numberFormat });
    if (input.content.kind !== 'date') return base;
    const book = ctx.requireStyles();
    const { id, code } = book.xfNumFmt(base ?? 0);
    return isDateFormat(id, code) ? base : deriveXf(book, base ?? 0, { numberFormat: dateFormatFor(input.content.iso) });
}

/** Where a cell is written: the element prefix, the cell there now (if any), the style to start from. */
export interface CellSite {
    prefix: string;
    existing: CellInfo | undefined;
    baseStyle: number | null;
}

/** The <c> element for one write at a known site; the shared strings and styles parts are extended as needed. */
export function cellXmlAt(ctx: XlsxEditContext, site: CellSite, write: CellWrite): string {
    const { existing } = site;
    if (existing?.type === 's' && existing.hasData) ctx.strings()?.release();
    const ph = existing?.el.attributes.find((a) => a.name === 'ph');
    return cellXml({
        prefix: site.prefix,
        address: cellName(write.row, write.col),
        style: styleFor(ctx, site.baseStyle, write.input),
        extra: ph ? ` ph="${escapeAttribute(ph.value)}"` : '',
        strings: ctx.strings(),
        date1904: ctx.workbook().date1904,
    }, write.input.content);
}

/** The <c> element for one write into a scanned sheet (the row must have been scanned when it exists). */
export function writeCellXml(ctx: XlsxEditContext, scan: SheetScan, write: CellWrite): string {
    const baseStyle = write.baseStyle !== undefined ? write.baseStyle : styleAt(scan, write.row, write.col);
    return cellXmlAt(ctx, { prefix: prefixOf(scan), existing: cellAt(scan, write.row, write.col), baseStyle }, write);
}
