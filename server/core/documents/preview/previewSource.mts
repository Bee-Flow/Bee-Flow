/**
 * What the file panel beside the chat shows: a PDF of the file, and the hit map of what can be
 * selected on its pages. Pure apart from the two dependencies it is given.
 *
 *   previewFormatOf(name, contentType)  the format a stored file is previewed as, or null
 *   pdfPreviewOf({ bytes, format, ownerPrefix, priority? }, renderer)
 *       a PDF is itself; an Office file goes to the renderer, which answers
 *         { status: 'ready', pdf } | { status: 'queued' | 'rendering' | 'busy', position?, retryAfterMs? }
 *         | { status: 'failed', retryAfterMs? } | { status: 'unsupported', reason? } | { status: 'unavailable' }
 *   hitMapOf({ bytes, format }, runJob)
 *       a presentation's hit map from its own geometry (the 'pptx.hitmap' worker job); every other
 *       format has none yet and answers { selectable: false, pages: [] }.
 *
 * Who is waiting decides the priority: the panel's ask and view_file_pages are `interactive` (the default),
 * warmPreview (a version converted ahead of need) is `background`; the converter serves interactive work first.
 *
 * The renderer is a seam: `defaultOfficeRenderer` is the document converter
 * (core/documents/officeRender/service.mts), which answers `unavailable` when none is configured
 * (see RENDERER SEAM below). Selection never depends on it.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type RenderResult =
    | { status: 'ready'; pdf: Buffer }
    /** On its way (`busy`: the queue is full, ask again later); `retryAfterMs` when the renderer knows. */
    | { status: 'queued' | 'rendering' | 'busy'; position?: number; retryAfterMs?: number }
    /** The converter could not make a picture of this file; it is not tried again before `retryAfterMs`. */
    | { status: 'failed'; retryAfterMs?: number }
    /** Not a format the renderer takes, or too large for it. */
    | { status: 'unsupported'; reason?: string }
    | { status: 'unavailable' };

/** `background`: converted ahead of need, nobody is looking yet; interactive when absent. */
export type PreviewPriority = 'interactive' | 'background';
/**
 * `cacheId` and `sealing`: a file kept encrypted (a sealed library file) is cached under a keyed id instead of the plain
 * hash of its bytes, and its picture is stored encrypted (core/documents/officeRender/service.mts).
 */
export interface PreviewSealing { seal(pdf: Buffer): Buffer | Promise<Buffer>; open(stored: Buffer): Buffer | Promise<Buffer> }
export interface PreviewInput { bytes: Buffer; format: string; ownerPrefix: string; priority?: PreviewPriority; cacheId?: string; sealing?: PreviewSealing }

export interface OfficeRenderer {
    /** Turn an Office file into a PDF, or say it is on its way, or that nothing here can. */
    renderOfficeToPdf(input: PreviewInput): Promise<RenderResult>;
    /** The same, waiting up to `waitMs` on a conversion on its way (answers the moment it is done). */
    renderOfficeToPdfWithin?(input: PreviewInput, waitMs: number): Promise<RenderResult>;
}

/** The converter takes the macro-enabled formats under their plain names (it opens them with macros off). */
const CONVERTER_FORMAT: Readonly<Record<string, string>> = Object.freeze({ docm: 'docx', xlsm: 'xlsx', pptm: 'pptx' });

/**
 * RENDERER SEAM. The one place a converter is connected: the document converter of
 * core/documents/officeRender/service.mts (cache per bytes and converter version under
 * `ownerPrefix`, queue position while it works, never waiting for a conversion). Without
 * OFFICE_RENDER_URL it answers `unavailable`: the panel says so and offers the download, and
 * selection on a presentation still has its hit map.
 */
export function defaultOfficeRenderer(): OfficeRenderer {
    const service = (): typeof import('../officeRender/service.mts') => nodeRequire('../officeRender/service.mts') as typeof import('../officeRender/service.mts');
    const converterInput = (input: PreviewInput): PreviewInput => ({ ...input, format: CONVERTER_FORMAT[input.format] ?? input.format });
    return {
        renderOfficeToPdf: (input) => service().renderOfficeToPdf(converterInput(input)),
        renderOfficeToPdfWithin: (input, waitMs) => service().renderOfficeToPdfWithin(converterInput(input), waitMs),
    };
}

/**
 * Whether a PDF of an Office file can be made here: a converter is configured (OFFICE_RENDER_URL,
 * core/documents/officeRender/service.mts), or the caller brings its own renderer.
 */
export function canRenderOffice(renderer?: OfficeRenderer): boolean {
    if (renderer) return true;
    const service = nodeRequire('../officeRender/service.mts') as typeof import('../officeRender/service.mts');
    return service.officePreviewConfigured();
}

/** Office formats a renderer may be asked for. */
export const OFFICE_PREVIEW_FORMATS: ReadonlySet<string> = new Set(['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm']);

const BY_TYPE: ReadonlyArray<[string, string]> = [
    ['application/pdf', 'pdf'],
    ['wordprocessingml', 'docx'],
    ['ms-word.document.macroenabled', 'docm'],
    ['spreadsheetml', 'xlsx'],
    ['ms-excel.sheet.macroenabled', 'xlsm'],
    ['presentationml', 'pptx'],
    ['ms-powerpoint.presentation.macroenabled', 'pptm'],
];

/** The format a stored file is previewed as, from its name (the storage key keeps it) or its type; null when there is no preview. */
export function previewFormatOf(name: string, contentType?: string | null): string | null {
    const lower = name.toLowerCase();
    const dot = lower.lastIndexOf('.');
    const ext = dot >= 0 ? lower.slice(dot + 1) : '';
    if (ext === 'pdf' || OFFICE_PREVIEW_FORMATS.has(ext)) return ext;
    const type = (contentType || '').toLowerCase();
    const hit = BY_TYPE.find(([part]) => type.includes(part));
    return hit ? hit[1] : null;
}

/** Workbooks: the panel shows its own grid, so a new version is not converted ahead (Calc is the converter's slowest part). */
const GRID_ONLY: ReadonlySet<string> = new Set(['xlsx', 'xlsm']);

/**
 * Start making the picture of a file that was just stored, without waiting for it: the panel beside
 * the chat asks for it moments later and finds it ready, or further along. Only Office formats; a
 * failure is only reported to `onError` (the panel's own ask answers it properly).
 */
export function warmPreview(
    input: PreviewInput,
    renderer: OfficeRenderer = defaultOfficeRenderer(),
    onError: (err: unknown) => void = () => {},
): void {
    if (!OFFICE_PREVIEW_FORMATS.has(input.format) || GRID_ONLY.has(input.format)) return;
    Promise.resolve().then(() => renderer.renderOfficeToPdf({ ...input, priority: 'background' })).catch(onError);
}

/** How long a client waits before asking again while a picture is being made: the renderer's own estimate, else by queue position. */
export function retryAfterMs(position: number | undefined, given?: number): number {
    if (typeof given === 'number' && Number.isFinite(given) && given > 0) return Math.min(60_000, Math.round(given));
    const ahead = typeof position === 'number' && position > 0 ? position : 0;
    return Math.min(10_000, 1500 + ahead * 1000);
}

/** The PDF of a stored file: itself, or what the renderer makes of it. */
export async function pdfPreviewOf(
    input: PreviewInput,
    renderer: OfficeRenderer,
): Promise<RenderResult> {
    if (input.format === 'pdf') return { status: 'ready', pdf: input.bytes };
    if (!OFFICE_PREVIEW_FORMATS.has(input.format)) return { status: 'unavailable' };
    return renderer.renderOfficeToPdf(input);
}

const WAITING: ReadonlySet<RenderResult['status']> = new Set(['queued', 'rendering', 'busy']);
const POLL_MIN_MS = 150;
const POLL_MAX_MS = 1000;

/**
 * The PDF of a file for a caller that needs it now (view_file_pages), up to `waitMs` (a conversion
 * takes about half a second; the converter's own deadline ends a stuck one). A renderer that can wait
 * on the conversion itself (renderOfficeToPdfWithin) is asked once; another is asked again while the
 * picture is on its way. Whatever is not ready by then is returned as the renderer said it.
 */
export async function pdfPreviewWithin(
    input: PreviewInput,
    renderer: OfficeRenderer,
    { waitMs, sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }), now = Date.now }:
        { waitMs: number; sleep?: (ms: number) => Promise<void>; now?: () => number },
): Promise<RenderResult> {
    if (renderer.renderOfficeToPdfWithin && OFFICE_PREVIEW_FORMATS.has(input.format)) return renderer.renderOfficeToPdfWithin(input, waitMs);
    const started = now();
    for (;;) {
        const made = await pdfPreviewOf(input, renderer);
        if (!WAITING.has(made.status)) return made;
        const left = waitMs - (now() - started);
        if (left <= 0) return made;
        const hint = 'retryAfterMs' in made && typeof made.retryAfterMs === 'number' ? made.retryAfterMs : POLL_MAX_MS;
        await sleep(Math.max(POLL_MIN_MS, Math.min(left, POLL_MAX_MS, hint)));
    }
}

export interface PreviewHitMap {
    selectable: boolean;
    pages: unknown[];
    [key: string]: unknown;
}

export type RunHitMapJob = (request: { handler: string; buffer: Buffer; args?: unknown }) => Promise<{ result: unknown }>;

/** What can be selected on the pages of a file. Only a presentation has it for now. */
export async function hitMapOf(input: { bytes: Buffer; format: string }, runJob: RunHitMapJob): Promise<PreviewHitMap> {
    if (input.format !== 'pptx' && input.format !== 'pptm') return { selectable: false, pages: [] };
    const { result } = await runJob({ handler: 'pptx.hitmap', buffer: input.bytes });
    const map = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
    return { ...map, selectable: true, pages: Array.isArray(map.pages) ? map.pages : [] };
}
