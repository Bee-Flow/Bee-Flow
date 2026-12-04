/**
 * Page-picture jobs in the document parse worker pool (../documentParsePool.js), under
 * VIEW_PAGES_TIMEOUT_MS and the pool's memory ceiling: pdf.js and the canvas run on a worker
 * thread, so a crafted PDF can stall or exhaust one worker, never the server. The canvas library
 * works on a worker thread (pagePictures.worker.test.js draws a page through the real pool).
 *
 *   const value = await runPagePicturesJob('pages.render', bytes, request);
 *
 * Handlers (the whole list of what a worker runs; a job never carries a module path):
 *   pages.analyse  { pages }               → ./pdfPages.mts analysePdfPages
 *   pages.render   RenderRequest            → ./render.mts renderPictures (covers painted in)
 *   pages.layout   {}                       → ./pdfLayout.mts pdfLayoutText
 *   pages.images   { pages, minPx }         → ./pdfPictures.mts extractPdfPictures
 *
 * VIEW_PAGES_TIMEOUT_MS=0 runs the job on the calling thread without a deadline (tests, debugging).
 * Arguments and results cross the thread boundary as plain data; Buffers arrive as Uint8Array.
 */
import { createRequire } from 'node:module';
import { pagePictureLimits } from './limits.mts';

const nodeRequire = createRequire(import.meta.url);

type Handler = (bytes: Buffer, args: Record<string, unknown>) => Promise<unknown>;

export const PAGE_PICTURE_HANDLERS: Readonly<Record<string, () => Promise<Handler>>> = Object.freeze({
    'pages.analyse': async () => {
        const m = await import('./pdfPages.mts');
        return (bytes, args) => m.analysePdfPages(bytes, Array.isArray(args.pages) ? args.pages as number[] : []);
    },
    'pages.render': async () => {
        const m = await import('./render.mts');
        return (bytes, args) => m.renderPictures(bytes, args as unknown as import('./render.mts').RenderRequest);
    },
    'pages.layout': async () => {
        const m = await import('./pdfLayout.mts');
        return (bytes) => m.pdfLayoutText(bytes);
    },
    'pages.images': async () => {
        const m = await import('./pdfPictures.mts');
        return (bytes, args) => m.extractPdfPictures(bytes, args as unknown as import('./pdfPictures.mts').ExtractRequest);
    },
});

export interface PagePicturesJob { kind: 'pagePictures'; handler: string; buffer: Buffer | Uint8Array; args?: Record<string, unknown> }
export type PagePicturesReply = { ok: true; value: unknown } | { ok: false; error: string };

/** The sentences of a failure (./pagesWords.mts says their first sentence in the person's language). */
export const PAGES_TOO_LONG = 'Drawing the pages of this file took too long. Ask for fewer pages at a time.';
export const PAGES_TOO_LARGE = 'Drawing the pages of this file needs more memory than one file may use.';
export const PAGES_NOT_DRAWN = 'The pages of this file could not be drawn.';
export const PAGES_UNREADABLE = 'The pages of this file could not be read or drawn.';

/** A failure the tool can say to the model as it is. */
export class PagePicturesError extends Error {
    constructor(message: string) { super(message); this.name = 'PagePicturesError'; }
}

const asBuffer = (b: Buffer | Uint8Array): Buffer => (Buffer.isBuffer(b) ? b : Buffer.from(b.buffer, b.byteOffset, b.byteLength));

async function runHere(handler: string, buffer: Buffer | Uint8Array, args: Record<string, unknown>): Promise<unknown> {
    const load = Object.hasOwn(PAGE_PICTURE_HANDLERS, handler) ? PAGE_PICTURE_HANDLERS[handler] : undefined;
    if (!load) throw new PagePicturesError(`Unknown page job "${handler}".`);
    const run = await load();
    return run(asBuffer(buffer), args);
}

/** The worker side: a reply that never throws. */
export async function runPagePicturesJobMessage(job: PagePicturesJob): Promise<PagePicturesReply> {
    try {
        return { ok: true, value: await runHere(job.handler, job.buffer, job.args ?? {}) };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export interface RunPagePicturesDeps {
    runJobInWorker?: (job: PagePicturesJob, timeoutMs: number) => Promise<unknown>;
    timeoutMs?: number;
}

/**
 * One log line per failed job, with the handler and the reason: the step list only says that the pages could not be
 * drawn. The reason is pdf.js's or the pool's own message (never the file's name or text, which a job does not carry).
 */
function logFailure(handler: string, reason: unknown): void {
    const said = String(reason ?? 'no reason given').replace(/\s+/g, ' ').slice(0, 200);
    (nodeRequire('../../../telemetry/log') as { warn: (...a: unknown[]) => void }).warn(`[PagePictures] ${handler} failed: ${said}`);
}

function poolFailure(handler: string, err: unknown): PagePicturesError {
    const kind = (err as { kind?: unknown } | null)?.kind;
    logFailure(handler, typeof kind === 'string' ? kind : (err as Error | null)?.message);
    if (kind === 'timeout') return new PagePicturesError(PAGES_TOO_LONG);
    if (kind === 'memory') return new PagePicturesError(PAGES_TOO_LARGE);
    return new PagePicturesError(PAGES_NOT_DRAWN);
}

/** Run a page job in a worker (or here, with VIEW_PAGES_TIMEOUT_MS=0). Throws PagePicturesError. */
export async function runPagePicturesJob(handler: string, buffer: Buffer, args: Record<string, unknown> = {}, deps: RunPagePicturesDeps = {}): Promise<unknown> {
    const timeoutMs = deps.timeoutMs ?? pagePictureLimits().timeoutMs;
    if (timeoutMs === 0) {
        try {
            return await runHere(handler, buffer, args);
        } catch (err) {
            logFailure(handler, (err as Error | null)?.message);
            if (err instanceof PagePicturesError) throw err;
            throw new PagePicturesError(PAGES_UNREADABLE);
        }
    }
    const run = deps.runJobInWorker
        ?? (nodeRequire('../documentParsePool.js') as { runJobInWorker: NonNullable<RunPagePicturesDeps['runJobInWorker']> }).runJobInWorker;
    let reply: unknown;
    try {
        reply = await run({ kind: 'pagePictures', handler, buffer, args }, timeoutMs);
    } catch (err) {
        throw poolFailure(handler, err);
    }
    const r = reply as PagePicturesReply | null;
    if (!r || r.ok !== true) {
        logFailure(handler, r && r.ok === false ? r.error : 'no reply');
        throw new PagePicturesError(PAGES_UNREADABLE);
    }
    return r.value;
}
