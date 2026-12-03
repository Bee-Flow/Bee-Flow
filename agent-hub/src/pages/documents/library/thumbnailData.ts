// What a library card shows in miniature, per type (a preview of how the file looks):
// a document or a page its first page, a presentation its first slide (both as the server composes them
// for the editor, without the editing bridge), a notebook its text on a sheet of paper, a spreadsheet
// its first cells with the formulas worked out. Fetched only once a card is on screen
// (DocThumbnail), kept per version, so an edit draws a fresh one and scrolling back draws nothing again.

import { useQuery } from '@tanstack/react-query';
import { getSheet, type SheetData } from '@/api/sheetApi';
import { notebookApi } from '@/api/notebookApi';
import { templateFillApi } from '@/api/templateFillApi';
import { logger } from '@/utils/logger';
import type { LibraryRow } from '../documentQueries';
import { fetchPreviewHtml } from '../documentsApi';
import { cellName, columnName, evaluateSheet } from '../spreadsheet/sheetEngine';

/** An A4 sheet's width at 96 dpi: the composed document's body is exactly this wide on screen. */
export const PAPER_WIDTH = 794;
/** A slide's width at 96 dpi (297 mm, core/documents/render/deckThemeCss.js DECK_PAGE_MM). */
export const DECK_WIDTH = 1123;
/** The deck viewer fits a slide to the frame minus 32 px; this frame leaves the slide at full size. */
export const DECK_FRAME_WIDTH = DECK_WIDTH + 32;

export const SHEET_COLUMNS = 4;
export const SHEET_ROWS = 10;

export type ThumbKind = 'paper' | 'deck' | 'sheet' | 'notebook';

export type Thumb =
    | { kind: 'paper' | 'deck'; html: string }
    | { kind: 'sheet'; columns: string[]; rows: string[][] }
    /** Nothing written yet: the card shows the type's icon, not a blank white sheet. */
    | { kind: 'blank' };

/** Fewer characters of text than this is a page with nothing on it yet. */
const BLANK_BELOW = 12;

/** Whether a composed page has (almost) no text: its markup, styles and scripts aside. */
function isBlankPage(html: string): boolean {
    const text = html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, '');
    return text.length < BLANK_BELOW && !/<(img|svg|table|canvas)\b/i.test(html);
}

export function thumbKindOf(row: Pick<LibraryRow, 'docType'>): ThumbKind {
    if (row.docType === 'presentation') return 'deck';
    if (row.docType === 'spreadsheet') return 'sheet';
    if (row.docType === 'notebook') return 'notebook';
    return 'paper';
}

/** The paper without its desk: white to the edges, no shadow, the sheet at the frame's left edge. */
const PAPER_CSS = 'html,body{background:#fff!important}body{margin:0!important;box-shadow:none!important}';
/** Only the first slide, at the frame's top left, without the viewer's dark desk, shadow and counter. */
const DECK_CSS = 'html,body{background:transparent!important}.deck-viewer{padding:0!important;gap:0!important;align-items:flex-start!important}'
    + '.deck-count{display:none!important}.deck-frame{border-radius:0!important;box-shadow:none!important}';
/** A notebook's text on a sheet, in the notebook's own plain type; its right margin is what the card does not show, so no line is cut off. */
const NOTEBOOK_CSS = 'html,body{margin:0;background:#fff}body{padding:64px 290px 64px 72px;font:16px/1.6 ui-sans-serif,system-ui,sans-serif;color:#1a1d21}'
    + 'h1{font-size:30px;line-height:1.2;margin:0 0 16px}h2{font-size:23px;margin:24px 0 10px}h3{font-size:19px;margin:20px 0 8px}'
    + 'p,ul,ol{margin:0 0 12px}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #d0d5dd;padding:4px 8px}';

/** `css` as the last style of `html`'s head, so it wins over what the document says. */
export function withStyle(html: string, css: string): string {
    const tag = `<style>${css}</style>`;
    const at = html.search(/<\/head>/i);
    return at < 0 ? `${tag}${html}` : `${html.slice(0, at)}${tag}${html.slice(at)}`;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (text: string) => escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '$1');

/** Enough Markdown for a miniature: headings, bullets, bold and paragraphs; everything escaped first. */
export function markdownLiteHtml(markdown: string): string {
    const out: string[] = [];
    let list = false;
    for (const raw of markdown.split('\n')) {
        const line = raw.trim();
        const bullet = /^[-*+]\s+(.*)$/.exec(line);
        if (list && !bullet) { out.push('</ul>'); list = false; }
        const heading = /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading) out.push(`<h${Math.min(heading[1].length, 3)}>${inline(heading[2])}</h${Math.min(heading[1].length, 3)}>`);
        else if (bullet) {
            if (!list) { out.push('<ul>'); list = true; }
            out.push(`<li>${inline(bullet[1])}</li>`);
        } else if (line) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push('</ul>');
    return out.join('');
}

/** A notebook's content (HTML from the editor, or Markdown) as a page of its own. */
export function notebookPaperHtml(content: string): string {
    const body = /^\s*</.test(content) ? content : markdownLiteHtml(content);
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${NOTEBOOK_CSS}</style></head><body>${body}</body></html>`;
}

/** The first cells of a spreadsheet as it shows them: worked out, cross-tab references included. */
export function sheetThumb(data: SheetData): Thumb {
    const name = data.tabs?.find((tab) => tab.id === data.activeTab)?.name;
    const computed = data.refTabs && name && Object.keys(data.refTabs).length
        ? evaluateSheet(data.cells, { workbook: { ...data.refTabs, [name]: data.cells }, activeSheet: name, locale: data.locale })
        : evaluateSheet(data.cells, { locale: data.locale });
    const cols = Array.from({ length: SHEET_COLUMNS }, (_, c) => c);
    return {
        kind: 'sheet',
        columns: cols.map((c) => columnName(c)),
        rows: Array.from({ length: SHEET_ROWS }, (_, r) => cols.map((c) => computed[cellName(c, r)]?.display ?? '')),
    };
}

/** What is laid out with fields: its card shows the values filled in, not the names of the fields. */
const hasFields = (row: Pick<LibraryRow, 'docType' | 'kind'>) => row.docType !== 'page' && (!row.kind || row.kind === 'document');

/** A page or designed document as the server composes it (filled in, for one laid out with fields), without the editing bridge. */
export async function paperHtml(row: Pick<LibraryRow, 'id' | 'docType' | 'kind'>, signal: AbortSignal): Promise<string> {
    if (hasFields(row)) {
        try {
            const filled = await templateFillApi.preview?.(row.id);
            if (filled?.html) return filled.html;
        } catch (err) { logger.debug('no filled-in picture; the document as it is stored', err); }
    }
    return fetchPreviewHtml(row.id, { signal, edit: false });
}

async function loadThumb(row: Pick<LibraryRow, 'id' | 'docType' | 'kind'>, signal: AbortSignal): Promise<Thumb> {
    const kind = thumbKindOf(row);
    if (kind === 'sheet') return sheetThumb(await getSheet(row.id));
    if (kind === 'notebook') {
        const detail = await notebookApi(`/${encodeURIComponent(row.id)}`, { signal }) as { notebook?: { documentContent?: string } };
        const content = detail.notebook?.documentContent || '';
        return isBlankPage(content) ? { kind: 'blank' } : { kind: 'paper', html: notebookPaperHtml(content) };
    }
    if (kind === 'deck') return { kind, html: withStyle(await fetchPreviewHtml(row.id, { signal, edit: false }), DECK_CSS) };
    const html = await paperHtml(row, signal);
    return isBlankPage(html) ? { kind: 'blank' } : { kind, html: withStyle(html, PAPER_CSS) };
}

/** A row's miniature, once `enabled` (on screen); per version, so an edit asks again. */
export function useThumbnail(row: Pick<LibraryRow, 'id' | 'docType' | 'kind' | 'versionId' | 'updatedAt'>, enabled: boolean) {
    return useQuery({
        queryKey: ['documents', 'thumbnail', row.id, row.versionId || row.updatedAt || ''],
        queryFn: ({ signal }) => loadThumb(row, signal),
        enabled,
        staleTime: Infinity,
        gcTime: 15 * 60_000,
        retry: false,
        refetchOnWindowFocus: false,
    });
}
