/**
 * set_table_style { table | sheet, style, bandedRows?, bandedColumns?, firstColumn?, lastColumn? }:
 * the look of an Excel table, written in its <tableStyleInfo> (added in its schema place,
 * after tableColumns, when the table has none). The style is one of Excel's built-in table
 * styles or a custom one the workbook defines; options not given keep their current value.
 */
import { rangeName } from './cellRef.mts';
import { XlsxArgError, XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { sheetRef } from './sheetRef.mts';
import { allTables, type TableInfo } from './tables.mts';
import { insertInOrder } from './xmlOrder.mts';
import { attributeValue, childElements, escapeAttribute, firstChild, setAttribute, type Splice } from '../xmlSpans.mts';

const TABLE_ORDER = ['autoFilter', 'sortState', 'tableColumns', 'tableStyleInfo', 'extLst'];
const BUILTIN: ReadonlyArray<[string, number]> = [['TableStyleLight', 21], ['TableStyleMedium', 28], ['TableStyleDark', 11]];
const OPTIONS = [['bandedRows', 'showRowStripes'], ['bandedColumns', 'showColumnStripes'], ['firstColumn', 'showFirstColumn'], ['lastColumn', 'showLastColumn']] as const;

/** The style name as the workbook knows it, or null. */
function knownStyle(ctx: XlsxEditContext, raw: string): string | null {
    const name = raw.trim();
    for (const [stem, max] of BUILTIN) {
        if (!name.toLowerCase().startsWith(stem.toLowerCase())) continue;
        const n = Number(name.slice(stem.length));
        if (Number.isInteger(n) && n >= 1 && n <= max) return `${stem}${n}`;
    }
    const book = ctx.styles();
    const list = book ? firstChild(book.root, 'tableStyles') : undefined;
    const custom = list ? childElements(list, 'tableStyle').map((el) => attributeValue(el, 'name') ?? '') : [];
    return custom.find((c) => c.toLowerCase() === name.toLowerCase()) ?? null;
}

function findTable(ctx: XlsxEditContext, args: Record<string, unknown>): TableInfo & { sheet: string } {
    const all = allTables(ctx.draft, ctx.workbook());
    if (typeof args.table === 'string' && args.table.trim()) {
        const wanted = args.table.trim().toLowerCase();
        const t = all.find((x) => x.displayName.toLowerCase() === wanted || x.name.toLowerCase() === wanted);
        if (!t) throw new XlsxRefusal(`There is no table called "${args.table}". ${all.length ? `The tables are: ${all.map((x) => x.displayName).join(', ')}.` : 'This workbook has no tables; format a range with format_range instead.'}`);
        return t;
    }
    const entry = ctx.sheet(args.sheet);
    const onSheet = all.filter((x) => x.sheetPart === entry.part);
    if (onSheet.length === 1) return onSheet[0] as TableInfo & { sheet: string };
    if (!onSheet.length) throw new XlsxRefusal(`"${entry.name}" has no table. Format a range with format_range instead.`);
    throw new XlsxArgError(`"${entry.name}" has ${onSheet.length} tables; name one with "table": ${onSheet.map((x) => x.displayName).join(', ')}.`);
}

function flag(args: Record<string, unknown>, key: string): '0' | '1' | undefined {
    const v = args[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'boolean') throw new XlsxArgError(`"${key}" must be true or false.`);
    return v ? '1' : '0';
}

export function setTableStyle(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    if (typeof args.style !== 'string' || !args.style.trim()) throw new XlsxArgError('set_table_style needs "style", such as TableStyleMedium2.');
    const style = knownStyle(ctx, args.style);
    if (!style) throw new XlsxArgError(`"${args.style}" is not a table style of this workbook. Use TableStyleLight1-21, TableStyleMedium1-28 or TableStyleDark1-11.`);
    const flags = OPTIONS.map(([key, attr]) => [attr, flag(args, key)] as const);
    const table = findTable(ctx, args);
    const doc = ctx.draft.xml(table.part);
    const info = firstChild(doc.root, 'tableStyleInfo');
    let splices: Splice[];
    if (info) {
        splices = [setAttribute(doc.source, info, 'name', style)];
        for (const [attr, value] of flags) if (value !== undefined && attributeValue(info, attr) !== value) splices.push(setAttribute(doc.source, info, attr, value));
    } else {
        const p = doc.root.prefix ? `${doc.root.prefix}:` : '';
        const value = (attr: string, fallback: string): string => flags.find(([a]) => a === attr)?.[1] ?? fallback;
        const xml = `<${p}tableStyleInfo name="${escapeAttribute(style)}" showFirstColumn="${value('showFirstColumn', '0')}" showLastColumn="${value('showLastColumn', '0')}" showRowStripes="${value('showRowStripes', '1')}" showColumnStripes="${value('showColumnStripes', '0')}"/>`;
        splices = [insertInOrder(doc.source, doc.root, 'tableStyleInfo', xml, TABLE_ORDER)];
    }
    ctx.draft.splice(table.part, splices);
    const ref = sheetRef(table.sheet, table.ref);
    return { summary: `Gave table ${table.displayName} (${rangeName(table.ref)} on "${table.sheet}") the style ${style}.`, refs: [ref], show: 'sheet', after: [`${ref} table ${table.displayName} style ${style}`] };
}
