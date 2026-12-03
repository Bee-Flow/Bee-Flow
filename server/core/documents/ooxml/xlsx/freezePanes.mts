/**
 * freeze_panes { sheet, rows, columns? }: the first `rows` rows and `columns` columns stay in
 * view while the rest scrolls (0 and 0 unfreezes). Written in the sheet's first sheetView as
 * <pane xSplit ySplit topLeftCell activePane state="frozen"/> with one <selection> for the
 * active pane; the view's other children (pivot selections, extLst) stay. A sheet without
 * <sheetViews> gets one in its schema place.
 */
import { cellName, MAX_COL, MAX_ROW } from './cellRef.mts';
import { XlsxArgError, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { prefixOf } from './sheetFacts.mts';
import { sheetHead } from './sheetHead.mts';
import { sheetRef } from './sheetRef.mts';
import { insertInOrder, WORKSHEET_ORDER } from './xmlOrder.mts';
import { childElements, firstChild, insertChild, removeNode, replaceNode, type Splice, type XmlElement } from '../xmlSpans.mts';

function count(value: unknown, what: string, max: number): number {
    if (value === undefined || value === null) return 0;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= max) throw new XlsxArgError(`"${what}" must be a whole number from 0 (none) up, such as 1 for a header row.`);
    return value;
}

function paneXml(p: string, rows: number, columns: number): string {
    if (!rows && !columns) return '';
    const active = rows && columns ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight';
    const split = `${columns ? ` xSplit="${columns}"` : ''}${rows ? ` ySplit="${rows}"` : ''}`;
    const cell = cellName(rows + 1, columns + 1);
    return `<${p}pane${split} topLeftCell="${cell}" activePane="${active}" state="frozen"/><${p}selection pane="${active}" activeCell="${cell}" sqref="${cell}"/>`;
}

/** The sheetView rewritten without its pane and selections, with the new ones first. */
function viewSplices(source: string, view: XmlElement, xml: string): Splice[] {
    const old = childElements(view).filter((c) => c.local === 'pane' || c.local === 'selection');
    if (view.selfClosing) {
        const open = source.slice(view.span.start, view.span.end - 2).trimEnd();
        return xml ? [replaceNode(view, `${open}>${xml}</${view.name}>`)] : [];
    }
    const [first, ...rest] = old;
    if (!first) return xml ? [insertChild(source, view, xml, 'start')] : [];
    // The pane comes first in a sheetView, so the first old pane or selection is where the new ones go.
    return [xml ? replaceNode(first, xml) : removeNode(first), ...rest.map((el) => removeNode(el))];
}

export function freezePanes(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const rows = count(args.rows, 'rows', MAX_ROW);
    const columns = count(args.columns, 'columns', MAX_COL);
    const head = sheetHead(ctx.draft.text(entry.part), entry.part);
    const scan = head.asScan();
    const p = prefixOf(scan);
    const xml = paneXml(p, rows, columns);
    const views = firstChild(scan.root, 'sheetViews');
    const view = views ? firstChild(views, 'sheetView') : undefined;
    let splices: Splice[];
    if (view) splices = viewSplices(scan.source, view, xml);
    else if (views) splices = [insertChild(scan.source, views, `<${p}sheetView workbookViewId="0">${xml}</${p}sheetView>`, 'start')];
    else splices = xml ? [insertInOrder(scan.source, scan.root, 'sheetViews', `<${p}sheetViews><${p}sheetView workbookViewId="0">${xml}</${p}sheetView></${p}sheetViews>`, WORKSHEET_ORDER)] : [];
    ctx.draft.splice(entry.part, head.toFull(splices));
    const what = rows || columns
        ? `Froze ${rows ? `the first ${rows === 1 ? 'row' : `${rows} rows`}` : ''}${rows && columns ? ' and ' : ''}${columns ? `the first ${columns === 1 ? 'column' : `${columns} columns`}` : ''} of "${entry.name}"`
        : `Unfroze the panes of "${entry.name}"`;
    return { summary: `${what}.`, refs: [sheetRef(entry.name)], show: 'sheet', after: [`${sheetRef(entry.name)} frozen ${rows} row${rows === 1 ? '' : 's'}, ${columns} column${columns === 1 ? '' : 's'}`] };
}
