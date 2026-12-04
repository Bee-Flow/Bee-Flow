// A Bee Flow document on the right, read-only, drawn the way the library's miniatures draw it (thumbnailData): a
// text or a designed document as the server composes its pages, a presentation as its slides (its viewer's own fit
// script runs, nothing else), a spreadsheet in the file panel's grid with its formulas worked out. Changing it is
// for its editor ("Edit" in the toolbar).
import { useQuery } from '@tanstack/react-query';
import { getSheet, type SheetData } from '@/api/sheetApi';
import type { GridCell } from '@/api/queries/filePreviews';
import SheetGrid from '@/components/chat/sideFile/grid/SheetGrid';
import type { GridMeta } from '@/components/chat/sideFile/grid/gridLayout';
import { intlLocale } from '@/hooks/useLocaleFormat';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { fetchPreviewHtml } from '../documentsApi';
import { paperHtml, thumbKindOf, withStyle } from '../library/thumbnailData';
import { evaluateSheet, formatValue, parseCellRef, type CellResult } from '../spreadsheet/sheetEngine';
import type { LibraryItem } from './overviewItems';

/** At least this much of an empty sheet shows, so it reads as a sheet. */
const MIN_ROWS = 30;
const MIN_COLUMNS = 8;
const noop = () => undefined;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * What a cell shows the reader: a number (typed plainly or worked out) with their own decimal sign, a date written
 * as 2026-07-01 in their own order; text, and an amount kept as it was typed ("€ 1.134,70"), as it is.
 */
function readerText(result: CellResult, locale: string): string {
    const { value, display } = result;
    if (result.error) return display;
    if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e15 && display === formatValue(value)) {
        return new Intl.NumberFormat(locale, { maximumFractionDigits: 10, useGrouping: false }).format(value);
    }
    const date = typeof value === 'string' ? ISO_DATE.exec(value) : null;
    if (date && display === value) {
        const at = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
        if (!Number.isNaN(at)) return new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(at);
    }
    return display;
}

/** A spreadsheet as the grid of the file panel draws it: the cells' worked-out text on the open tab, in the reader's notation. */
export function sheetGridOf(data: SheetData, locale: string): { meta: GridMeta; cells: Map<number, Map<number, GridCell>> } {
    const tab = data.tabs?.find((x) => x.id === data.activeTab)?.name || 'Sheet1';
    const computed = data.refTabs && Object.keys(data.refTabs).length
        ? evaluateSheet(data.cells, { workbook: { ...data.refTabs, [tab]: data.cells }, activeSheet: tab, locale: data.locale })
        : evaluateSheet(data.cells, { locale: data.locale });
    const cells = new Map<number, Map<number, GridCell>>();
    let rows = 0;
    let columns = 0;
    for (const [name, result] of Object.entries(computed)) {
        const at = parseCellRef(name);
        if (!at || !result.display) continue;
        const row = at.row + 1;
        const column = at.col + 1;
        rows = Math.max(rows, row);
        columns = Math.max(columns, column);
        if (!cells.has(row)) cells.set(row, new Map());
        cells.get(row)?.set(column, { column, text: readerText(result, locale) });
    }
    const meta: GridMeta = {
        sheets: [{ name: tab }], sheet: tab, size: { rows: Math.max(rows, MIN_ROWS), columns: Math.max(columns, MIN_COLUMNS) },
        frozen: null, columns: [], merges: [], styles: [],
    };
    return { meta, cells };
}

function SheetPreview({ id }: { id: string }) {
    const { locale } = useTranslation();
    const sheet = useQuery({ queryKey: ['documents', 'preview-sheet', id], queryFn: () => getSheet(id), retry: false });
    if (sheet.isError) return <Said what="failed" />;
    if (!sheet.data) return <Said what="loading" />;
    const { meta, cells } = sheetGridOf(sheet.data, intlLocale(locale));
    return <SheetGrid meta={meta} cells={cells} selected={[]} flash={[]} selectable={false} onSelect={noop} onAsk={noop} onRows={noop} onSheet={noop} />;
}

/**
 * The page narrows with the pane on screen: the composed page is an A4 sheet 210 mm wide, wider than the pane beside
 * the list, and the frame cuts off what does not fit. Its lines wrap to the pane instead; the PDF keeps the A4 page.
 */
const FIT_PANE_CSS = '@media screen{body{width:auto!important;max-width:210mm;min-height:0!important}}';

/** A text's or a designed document's page as the pane on the right shows it; a deck draws itself. */
export function pageForPane(html: string, deck: boolean): string {
    return deck ? html : withStyle(html, FIT_PANE_CSS);
}

function PagesPreview({ item, deck, page }: { item: LibraryItem; deck: boolean; page?: (html: string) => string }) {
    const { row } = item;
    const html = useQuery({
        queryKey: ['documents', 'preview-html', row.id, row.versionId || row.updatedAt || ''],
        queryFn: ({ signal }) => (deck ? fetchPreviewHtml(row.id, { signal, edit: false }) : paperHtml(row, signal)),
        retry: false,
        refetchOnWindowFocus: false,
    });
    if (html.isError) return <Said what="failed" />;
    if (html.data === undefined) return <Said what="loading" />;
    return (
        <iframe title={item.name} srcDoc={pageForPane(page ? page(html.data) : html.data, deck)} sandbox={deck ? 'allow-scripts' : ''} data-testid="document-preview-frame"
            className="min-h-0 w-full flex-1 border-0 bg-[var(--bg-secondary)]" />
    );
}

function Said({ what }: { what: 'loading' | 'failed' }) {
    const { t } = useTranslation();
    return (
        <p className={cx('m-0 flex flex-1 items-center justify-center p-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)} role="status">
            {what === 'loading' ? t('common.loading', 'Loading...') : t('documents_overview.preview_failed', 'This document could not be shown here. Open it with Edit.')}
        </p>
    );
}

/** `page`: a place's own change to the page's markup (the Templates tab shows a gap as its label). */
export default function DocumentPreview({ item, page }: { item: LibraryItem; page?: (html: string) => string }) {
    const kind = thumbKindOf(item.row);
    if (kind === 'sheet') return <SheetPreview id={item.row.id} />;
    return <PagesPreview item={item} deck={kind === 'deck'} page={page} />;
}
