// The file panel beside the chat: the only place that knows the wire contract of
//   GET  /api/file-previews?file=<key>&part=pdf|map
//   GET  /api/file-previews?file=<key>&part=map&refs=p:<id>,p:<id>   (a Word file's changed paragraphs)
//   GET  /api/file-previews?file=<key>&part=map&quote=<text>&page=<n>   (the paragraphs a selected quote lies in)
//   GET  /api/file-previews?file=<key>&part=grid&sheet=&rowsFrom=&rowsTo=
//   POST /api/file-previews/restore { file, conversationId }
//   POST /api/file-previews/drafts (multipart `file`) → { file }; DELETE /api/file-previews/drafts?file=<key>
// (server/routes/filePreviews.mts, server/routes/filePreviewDrafts.mts).
//
// part=pdf answers the PDF (200), "on its way" (202 with retryAfterMs: asked again after a wait that
// grows from half a second and never passes three, while the panel is open), "nothing here can make
// one" (503 renderer_unavailable, and 415 for a kind of file it never previews), or fails. part=map
// answers the hit map; only a presentation is selectable. part=grid answers a window of rows of a
// workbook's sheet (a 503 is shown as "no preview").
import { useQueries, useQuery } from '@tanstack/react-query';
import { apiFetch, apiJson, apiRequest } from '../typedRequest';

/** What can be selected on the pages of a file: per page the objects, boxes as fractions of the page. */
export type Box = [number, number, number, number];

export interface HitObject {
    ref: string;
    kind: string;
    role: string;
    label: string;
    box: Box;
    z: number;
}

export interface HitPage {
    /** The page of the rendered PDF (hidden slides have none). */
    page: number | null;
    slide: number;
    hidden: boolean;
    aspect: number;
    objects: HitObject[];
}

export interface HitMap {
    selectable: boolean;
    pages: HitPage[];
}

export type PreviewAnswer =
    | { kind: 'ready'; blob: Blob }
    | { kind: 'waiting'; retryAfterMs: number }
    | { kind: 'unavailable' };

const FIRST_WAIT_MS = 500;
const MAX_WAIT_MS = 3000;
const WAIT_GROWTH = 1.6;

const waitOf = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : MAX_WAIT_MS);

/**
 * How long to wait before asking again: half a second, growing with each try, never above three
 * seconds; a server that asks for less gets less.
 */
export function nextPreviewWait(tries: number, serverHint: number): number {
    const grown = FIRST_WAIT_MS * WAIT_GROWTH ** Math.max(0, tries - 1);
    return Math.round(Math.min(MAX_WAIT_MS, serverHint, grown));
}

/** One ask for the PDF of a stored file. A failure other than "no renderer" throws. */
async function fetchFilePreview(key: string): Promise<PreviewAnswer> {
    const res = await apiFetch('GET /api/file-previews', { query: { file: key, part: 'pdf' } });
    if (res.status === 202) {
        const body = await res.json().catch(() => null) as { retryAfterMs?: unknown } | null;
        return { kind: 'waiting', retryAfterMs: waitOf(body?.retryAfterMs) };
    }
    if (res.status === 503 || res.status === 415) return { kind: 'unavailable' };
    if (!res.ok) throw new Error(`preview ${res.status}`);
    return { kind: 'ready', blob: await res.blob() };
}

/** The hit map of a stored file; an empty, unselectable map when it has none. */
async function fetchFileHitMap(key: string): Promise<HitMap> {
    const map = await apiJson<'GET /api/file-previews', { selectable?: unknown; pages?: unknown }>('GET /api/file-previews', { query: { file: key, part: 'map' } });
    return { selectable: map?.selectable === true, pages: Array.isArray(map?.pages) ? map.pages as HitMap['pages'] : [] };
}

/** A paragraph of a Word file a new version changed, with its text (the panel finds it on the page by it). */
export interface WordParagraph { ref: string; text: string }

async function fetchWordParagraphs(key: string, refs: readonly string[]): Promise<WordParagraph[]> {
    const map = await apiJson<'GET /api/file-previews', { paragraphs?: unknown }>('GET /api/file-previews', { query: { file: key, part: 'map', refs: refs.join(',') } });
    const list = Array.isArray(map?.paragraphs) ? map.paragraphs as unknown[] : [];
    return list.filter((p): p is WordParagraph => !!p && typeof (p as WordParagraph).ref === 'string' && typeof (p as WordParagraph).text === 'string');
}

async function fetchQuoteParagraphs(key: string, page: number, quote: string): Promise<WordParagraph[]> {
    const map = await apiJson<'GET /api/file-previews', { paragraphs?: unknown }>('GET /api/file-previews', { query: { file: key, part: 'map', quote, page } });
    const list = Array.isArray(map?.paragraphs) ? map.paragraphs as unknown[] : [];
    return list.filter((p): p is WordParagraph => !!p && typeof (p as WordParagraph).ref === 'string' && typeof (p as WordParagraph).text === 'string');
}

export const filePreviewKeys = {
    pdf: (key: string) => ['file-preview', 'pdf', key] as const,
    map: (key: string) => ['file-preview', 'map', key] as const,
    paragraphs: (key: string, refs: readonly string[]) => ['file-preview', 'paragraphs', key, refs.join('\n')] as const,
    quote: (key: string, page: number, quote: string) => ['file-preview', 'quote', key, page, quote] as const,
    grid: (key: string, sheet: string, window: number) => ['file-preview', 'grid', key, sheet, window] as const,
};

/** The PDF of a stored file, asked again while the server says it is on its way. */
export function useFilePreview(key: string | null) {
    return useQuery<PreviewAnswer, Error>({
        queryKey: filePreviewKeys.pdf(key ?? ''),
        queryFn: () => fetchFilePreview(key as string),
        enabled: !!key,
        staleTime: Infinity,
        retry: false,
        refetchInterval: (query) => (query.state.data?.kind === 'waiting' ? nextPreviewWait(query.state.dataUpdateCount, query.state.data.retryAfterMs) : false),
    });
}

/** What can be selected on the pages of a stored file. */
export function useFileHitMap(key: string | null, enabled: boolean) {
    return useQuery<HitMap, Error>({
        queryKey: filePreviewKeys.map(key ?? ''),
        queryFn: () => fetchFileHitMap(key as string),
        enabled: !!key && enabled,
        staleTime: Infinity,
        retry: false,
    });
}

/** The text of the paragraphs (refs "p:<id>") a version of a Word file changed; nothing is asked without refs. */
export function useWordParagraphs(key: string | null, refs: readonly string[]) {
    const paragraphRefs = refs.filter((r) => r.startsWith('p:'));
    return useQuery<WordParagraph[], Error>({
        queryKey: filePreviewKeys.paragraphs(key ?? '', paragraphRefs),
        queryFn: () => fetchWordParagraphs(key as string, paragraphRefs),
        enabled: !!key && paragraphRefs.length > 0,
        staleTime: Infinity,
        retry: false,
    });
}

/** A selected item as far as the quote lookup reads it. */
interface QuoteLike { ref: string; slide: number; role: string; quote?: string }

const NO_QUOTE_PARAGRAPHS: Readonly<Record<string, WordParagraph[]>> = Object.freeze({});

/**
 * The paragraphs of a Word file (`key`) each selected quote lies in, by the quote's ref: the page's text layer gives
 * one line per run, so the panel marks every line of these instead. Nothing is asked without a file; a quote whose
 * paragraphs are not known yet is missing from the answer.
 */
export function useQuoteParagraphs(key: string | null, items: readonly QuoteLike[]): Readonly<Record<string, WordParagraph[]>> {
    const quotes = key ? items.filter((i): i is QuoteLike & { quote: string } => i.role === 'quote' && !!i.quote) : [];
    return useQueries({
        queries: quotes.map((i) => ({
            queryKey: filePreviewKeys.quote(key ?? '', i.slide, i.quote),
            queryFn: () => fetchQuoteParagraphs(key as string, i.slide, i.quote),
            staleTime: Infinity,
            retry: false,
        })),
        combine: (results) => {
            const out: Record<string, WordParagraph[]> = {};
            results.forEach((r, n) => { if (r.data?.length) out[(quotes[n] as QuoteLike).ref] = r.data; });
            return Object.keys(out).length ? out : NO_QUOTE_PARAGRAPHS;
        },
    });
}

/** The kinds a file in the composer may be kept as for a look before sending (server chatDraftFiles.mts DRAFT_MIMES). */
const DRAFT_MIMES: Readonly<Record<string, string>> = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** The kind a file of this name is kept as, or null when it cannot be (a PDF is drawn from its own bytes). */
export function draftMimeOf(name: string): string | null {
    const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    return Object.hasOwn(DRAFT_MIMES, ext) ? DRAFT_MIMES[ext] as string : null;
}

/**
 * Keep a Word, Excel or PowerPoint file still in the composer for a short while, so the panel can show it before the
 * message is sent; answers its storage key (under the person's own drafts). The preview routes then take that key.
 */
export async function createFileDraft(blob: Blob, name: string): Promise<string> {
    const mime = draftMimeOf(name);
    if (!mime) throw new Error('not a kind of file kept for a preview');
    const form = new FormData();
    form.append('file', blob.type === mime ? blob : new Blob([blob], { type: mime }), name);
    const answer = await apiJson<'POST /api/file-previews/drafts', { file: string }>('POST /api/file-previews/drafts', { init: { body: form } });
    return answer.file;
}

/** The draft is not needed any more (the message was sent, the file taken out, the panel closed). */
export async function removeFileDraft(key: string): Promise<void> {
    await apiRequest('DELETE /api/file-previews/drafts', { query: { file: key } }).catch(() => undefined);
}

/** Store an older version again as the newest; the server puts it in the chat and answers with that message. */
export async function restoreFileVersion(key: string, conversationId: string): Promise<{ card: Record<string, unknown>; message: Record<string, unknown> }> {
    return apiJson<'POST /api/file-previews/restore', { card: Record<string, unknown>; message: Record<string, unknown> }>('POST /api/file-previews/restore', { body: { file: key, conversationId } });
}

/** A workbook in the panel's own grid: one window of rows of one sheet (server/core/documents/preview/gridSource.mts). */
export interface GridStyle {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    /** Font name and size (pt) when they differ from the workbook's default font. */
    font?: string;
    size?: number;
    color?: string;
    fill?: string;
    horizontal?: string;
    vertical?: string;
    wrap?: boolean;
    indent?: number;
    /** Drawn edges as "thin #RRGGBB". */
    border?: Partial<Record<'top' | 'right' | 'bottom' | 'left', string>>;
    /** The colour of the cell's data bar. */
    bar?: string;
}

/** `bar`: a data bar's length as a share of the cell; `pending`: a formula not computed yet, `text` is the formula. */
export interface GridCell { column: number; text: string; style?: number; bar?: number; pending?: true }

export interface GridWindow {
    sheets: Array<{ name: string; hidden?: boolean }>;
    sheet: string;
    size: { rows: number; columns: number };
    frozen: { rows: number; columns: number } | null;
    /** CSS px of a column not in `columns`. */
    defaultWidth?: number;
    columns: Array<{ column: number; width: number }>;
    merges: string[];
    /** CSS px of a row of the workbook's default height, and the rows of this window of another height (0: hidden). */
    defaultHeight?: number;
    heights?: Record<string, number>;
    styles: GridStyle[];
    from: number;
    to: number;
    rows: Array<{ row: number; cells: GridCell[] }>;
}

export type GridAnswer = { kind: 'ready'; grid: GridWindow } | { kind: 'unavailable' };

/** Rows asked for at once. */
export const GRID_WINDOW_ROWS = 100;

/** The query string of one window of rows of a sheet (`''`: the first sheet). */
export function gridWindowQuery(sheet: string, window: number): { rowsFrom: number; rowsTo: number; sheet?: string } {
    const rowsFrom = window * GRID_WINDOW_ROWS + 1;
    return { rowsFrom, rowsTo: rowsFrom + GRID_WINDOW_ROWS - 1, ...(sheet ? { sheet } : {}) };
}

/** A grid answer from its response: a 503 or 415 is "no grid here". */
export async function gridAnswerOf(res: Response): Promise<GridAnswer> {
    if (res.status === 503 || res.status === 415) return { kind: 'unavailable' };
    if (!res.ok) throw new Error(`grid ${res.status}`);
    return { kind: 'ready', grid: await res.json() as GridWindow };
}

async function fetchFileGrid(key: string, sheet: string, window: number): Promise<GridAnswer> {
    return gridAnswerOf(await apiFetch('GET /api/file-previews', { query: { file: key, part: 'grid' as const, ...gridWindowQuery(sheet, window) } }));
}

/** Where a grid's windows come from: a stored file of the chat, or another route that answers the same windows. */
export interface GridSource {
    /** Names the file in the query cache. */
    id: string;
    fetchWindow: (sheet: string, window: number) => Promise<GridAnswer>;
}

/** The grid of a stored file of the chat. */
export function storedFileGrid(key: string | null): GridSource | null {
    return key ? { id: key, fetchWindow: (sheet, window) => fetchFileGrid(key, sheet, window) } : null;
}

/** The windows of rows of a sheet (`''`: the first) that are on screen, numbered from 0. */
export function useGridWindows(source: GridSource | null, sheet: string, windows: readonly number[]) {
    return useQueries({
        queries: windows.map((w) => ({
            queryKey: filePreviewKeys.grid(source?.id ?? '', sheet, w),
            queryFn: () => (source as GridSource).fetchWindow(sheet, w),
            enabled: !!source,
            staleTime: Infinity,
            retry: false,
        })),
    });
}

/** The windows of rows of a stored file's sheet that are on screen. */
export function useFileGridWindows(key: string | null, sheet: string, windows: readonly number[]) {
    return useGridWindows(storedFileGrid(key), sheet, windows);
}
