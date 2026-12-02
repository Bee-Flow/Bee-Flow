/**
 * renderOfficeToPdf: the preview of a Word, Excel or PowerPoint file as a PDF, without ever holding a request
 * open while LibreOffice works.
 *
 *   renderOfficeToPdf({ bytes, format, ownerPrefix: 'users/<id>/' }) ->
 *     { status: 'ready', key, pdf }                       the PDF (from the cache, converted earlier)
 *     { status: 'queued' | 'rendering', position, retryAfterMs }   a conversion is on its way; ask again
 *     { status: 'busy', retryAfterMs }                    this replica's queue, or this owner's share, is full
 *     { status: 'failed', retryAfterMs }                  the converter could not convert this file just now
 *     { status: 'unsupported', reason: 'format' | 'too_large' }
 *     { status: 'unavailable' }                           no converter configured (OFFICE_RENDER_URL), it does
 *                                                         not answer, or object storage is down
 *
 * The first call for a file starts its conversion in the background and answers `rendering` (or `queued`) at
 * once; the job writes the PDF to the cache (cache.mts), and a later call finds it there and answers `ready`.
 * Calls for the same bytes and converter version share one job (queue.mts). A file the converter refused is
 * not tried again for OFFICE_PREVIEW_FAILED_RETRY_MS, so polling a damaged file does not convert it over and
 * over.
 *
 * What the route that serves previews needs: renderOfficeToPdf, officePreviewFormat (limits.mts) for the 415,
 * officePreviewConfigured() for the "no converter on this server" hint, and isOwnerPrefix / previewKey
 * (cache.mts) to keep a caller inside their own prefix.
 */

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { OfficeRenderBusyError, OfficeRenderRejectedError, createOfficeRenderClient, type OfficeRenderClient } from './client.mts';
import { createPreviewCache, isOwnerPrefix, previewKey, type PreviewCache, type PreviewStorage } from './cache.mts';
import { officePreviewFormat, officePreviewLimits, officeRenderEndpoint, type OfficePreviewLimits } from './limits.mts';
import { RenderQueueFullError, createRenderQueue, type RenderQueue } from './queue.mts';

const nodeRequire = createRequire(import.meta.url);
type Log = { warn: (...a: unknown[]) => void };

export type OfficePreviewResult =
    | { status: 'ready'; key: string; pdf: Buffer }
    | { status: 'queued' | 'rendering'; position: number; retryAfterMs: number }
    | { status: 'busy'; retryAfterMs: number }
    | { status: 'failed'; retryAfterMs: number }
    | { status: 'unsupported'; reason: 'format' | 'too_large' }
    | { status: 'unavailable' };

export interface OfficePreviewInput {
    bytes: Buffer;
    /** The file's extension or format name: docx, xlsx, pptx, their older and open variants. */
    format: string;
    /** `users/<id>/` of the person the file belongs to. */
    ownerPrefix: string;
}

export interface OfficeRenderServiceDeps {
    client: OfficeRenderClient | null;
    cache: PreviewCache;
    storageAvailable: () => boolean;
    queue: RenderQueue;
    limits: OfficePreviewLimits;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    log?: Log;
}

const BUSY_RETRIES = 3;
const MAX_FAILURES_REMEMBERED = 1000;

const sha256 = (bytes: Buffer): string => crypto.createHash('sha256').update(bytes).digest('hex');
const pollAfter = (position: number): number => 1000 * Math.min(10, 1 + position);

export function createOfficeRenderService(deps: OfficeRenderServiceDeps) {
    const now = deps.now ?? Date.now;
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref(); }));
    const log = deps.log ?? (nodeRequire('../../../telemetry/log.js') as Log);
    const failedUntil = new Map<string, number>();

    function rememberFailure(key: string): void {
        if (failedUntil.size >= MAX_FAILURES_REMEMBERED) failedUntil.delete(failedUntil.keys().next().value as string);
        failedUntil.set(key, now() + deps.limits.failedRetryMs);
    }

    function recentFailure(key: string): number {
        const until = failedUntil.get(key);
        if (until === undefined) return 0;
        if (until <= now()) { failedUntil.delete(key); return 0; }
        return until - now();
    }

    /** The sidecar's answer, waiting out its own full queue a few times. */
    async function convert(client: OfficeRenderClient, bytes: Buffer, format: string) {
        for (let attempt = 0; ; attempt++) {
            try {
                return await client.convert({ bytes, format });
            } catch (err) {
                if (!(err instanceof OfficeRenderBusyError) || attempt >= BUSY_RETRIES) throw err;
                await sleep(Math.min(err.retryAfterMs, 5000));
            }
        }
    }

    interface JobPlan { client: OfficeRenderClient; input: OfficePreviewInput; format: string; sha: string; key: string; version: string }

    function job({ client, input, format, sha, key, version }: JobPlan) {
        return async (): Promise<void> => {
            try {
                const out = await convert(client, input.bytes, format);
                if (out.version !== version) client.forgetVersion();
                await deps.cache.write(out.version === version ? key : previewKey(input.ownerPrefix, sha, out.version), out.pdf);
            } catch (err) {
                if (err instanceof OfficeRenderRejectedError) rememberFailure(key);
                else client.forgetVersion();
                log.warn(`[OfficePreview] a ${format} preview was not made:`, (err as Error).message);
            }
        };
    }

    async function render(input: OfficePreviewInput): Promise<OfficePreviewResult> {
        if (!isOwnerPrefix(input.ownerPrefix)) throw new Error('office preview: the owner prefix must be users/<id>/');
        const format = officePreviewFormat(input.format);
        if (!format) return { status: 'unsupported', reason: 'format' };
        if (input.bytes.length > deps.limits.maxInputBytes) return { status: 'unsupported', reason: 'too_large' };
        const client = deps.client;
        if (!client || !deps.storageAvailable()) return { status: 'unavailable' };
        let version: string;
        try {
            version = await client.version();
        } catch {
            return { status: 'unavailable' };
        }
        const sha = sha256(input.bytes);
        const key = previewKey(input.ownerPrefix, sha, version);
        const pdf = await deps.cache.read(key);
        if (pdf) return { status: 'ready', key, pdf };
        const failedFor = recentFailure(key);
        if (failedFor > 0) return { status: 'failed', retryAfterMs: failedFor };
        try {
            const state = deps.queue.submit({ key, owner: input.ownerPrefix, run: job({ client, input, format, sha, key, version }) });
            return { status: state.state, position: state.position, retryAfterMs: pollAfter(state.position) };
        } catch (err) {
            if (err instanceof RenderQueueFullError) return { status: 'busy', retryAfterMs: 5000 };
            throw err;
        }
    }

    return { render };
}

let defaultService: ReturnType<typeof createOfficeRenderService> | null = null;

function serverService(): ReturnType<typeof createOfficeRenderService> {
    if (defaultService) return defaultService;
    const limits = officePreviewLimits();
    const endpoint = officeRenderEndpoint();
    const storage = nodeRequire('../../../stores/storageStore.js') as PreviewStorage;
    defaultService = createOfficeRenderService({
        client: endpoint ? createOfficeRenderClient({ endpoint, timeoutMs: limits.timeoutMs }) : null,
        cache: createPreviewCache(storage),
        storageAvailable: () => storage.isAvailable(),
        queue: createRenderQueue(limits),
        limits,
    });
    return defaultService;
}

/** The preview of an Office file as a PDF (see the header). Never waits for a conversion. */
export function renderOfficeToPdf(input: OfficePreviewInput): Promise<OfficePreviewResult> {
    return serverService().render(input);
}

/** True when this server is configured with a document converter (OFFICE_RENDER_URL). */
export function officePreviewConfigured(): boolean {
    return officeRenderEndpoint() !== null;
}
