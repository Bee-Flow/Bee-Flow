/**
 * What the file panel beside the chat shows: a PDF of the file, and the hit map of what can be
 * selected on its pages. Pure apart from the two dependencies it is given.
 *
 *   previewFormatOf(name, contentType)  the format a stored file is previewed as, or null
 *   pdfPreviewOf({ bytes, format, ownerPrefix }, renderer)
 *       a PDF is itself; an Office file goes to the renderer, which answers
 *         { status: 'ready', pdf } | { status: 'queued' | 'rendering', position? } | { status: 'unavailable' }
 *   hitMapOf({ bytes, format }, runJob)
 *       a presentation's hit map from its own geometry (the 'pptx.hitmap' worker job); every other
 *       format has none yet and answers { selectable: false, pages: [] }.
 *
 * The renderer is a seam: `defaultOfficeRenderer` answers `unavailable` until a renderer is
 * connected there (see RENDERER SEAM below). Selection never depends on it.
 */

export type RenderResult =
    | { status: 'ready'; pdf: Buffer }
    | { status: 'queued' | 'rendering'; position?: number }
    | { status: 'unavailable' };

export interface OfficeRenderer {
    /** Turn an Office file into a PDF, or say it is on its way, or that nothing here can. */
    renderOfficeToPdf(input: { bytes: Buffer; format: string; ownerPrefix: string }): Promise<RenderResult>;
}

const UNAVAILABLE: OfficeRenderer = Object.freeze({
    renderOfficeToPdf: async (): Promise<RenderResult> => ({ status: 'unavailable' }),
});

/**
 * RENDERER SEAM. The one place a converter is connected: return an OfficeRenderer whose
 * renderOfficeToPdf honours the contract above (cache per package hash under `ownerPrefix`,
 * queue position while it works). Until then no Office file gets a picture here; the panel
 * says so and offers the download, and selection on a presentation still has its hit map.
 */
export function defaultOfficeRenderer(): OfficeRenderer {
    return UNAVAILABLE;
}

/** Whether a renderer can make a PDF of an Office file here (it is not the stand-in that answers `unavailable`). */
export function canRenderOffice(renderer: OfficeRenderer = defaultOfficeRenderer()): boolean {
    return renderer !== UNAVAILABLE;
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

/** How long a client waits before asking again while a picture is being made. */
export function retryAfterMs(position: number | undefined): number {
    const ahead = typeof position === 'number' && position > 0 ? position : 0;
    return Math.min(10_000, 1500 + ahead * 1000);
}

/** The PDF of a stored file: itself, or what the renderer makes of it. */
export async function pdfPreviewOf(
    input: { bytes: Buffer; format: string; ownerPrefix: string },
    renderer: OfficeRenderer,
): Promise<RenderResult> {
    if (input.format === 'pdf') return { status: 'ready', pdf: input.bytes };
    if (!OFFICE_PREVIEW_FORMATS.has(input.format)) return { status: 'unavailable' };
    return renderer.renderOfficeToPdf(input);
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
