/**
 * renderOfficeToPdf: the preview of a Word, Excel or PowerPoint file as a PDF, without ever holding a request
 * open while LibreOffice works.
 *
 *   renderOfficeToPdf({ bytes, format, ownerPrefix: 'users/<id>/', priority? }) ->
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
 * `priority` is `interactive` (somebody has the preview open: the default) or `background` (made ahead of need);
 * queue.mts serves interactive work first and promotes a background job somebody starts waiting for, and the
 * sidecar is told the same (X-Office-Priority). `retryAfterMs` is half a second while the file converts, and
 * grows with the queue position by how long conversions here take (a running average).
 *
 *   renderOfficeToPdfWithin(input, waitMs) is the same for an in-process caller that waits (view_file_pages):
 *   it awaits the job itself and answers `ready` the moment the PDF is stored, or what render says once
 *   `waitMs` has passed.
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
import { officePreviewFormat, officePreviewLimits, officeRenderEndpoint, previewSlots, type OfficePreviewLimits } from './limits.mts';
import { RenderQueueFullError, createRenderQueue, type RenderPriority, type RenderQueue } from './queue.mts';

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
    /** `background` for a conversion made ahead of need; interactive when absent. */
    priority?: RenderPriority;
    /** A keyed id of the bytes (64 hex) the cache uses instead of their plain sha-256: a file kept encrypted. */
    cacheId?: string;
    /** How the cached PDF of such a file is encrypted before it is stored, and opened when it is read. */
    sealing?: { seal(pdf: Buffer): Buffer | Promise<Buffer>; open(stored: Buffer): Buffer | Promise<Buffer> };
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
    /** Conversions this replica runs at once, for the advice when to ask again. */
    slots?: () => number;
}

const BUSY_RETRIES = 3;
const MAX_FAILURES_REMEMBERED = 1000;
/** While a file converts, ask again after this long. */
const POLL_RENDERING_MS = 500;
const POLL_MAX_MS = 10_000;
/** What a conversion is assumed to take before one was measured here. */
const FIRST_ESTIMATE_MS = 1000;

const sha256 = (bytes: Buffer): string => crypto.createHash('sha256').update(bytes).digest('hex');

/** Files the converter refused, each until its retry time (the oldest forgotten past MAX_FAILURES_REMEMBERED). */
function failureMemory(now: () => number, retryMs: number) {
    const failedUntil = new Map<string, number>();
    return {
        remember(key: string): void {
            if (failedUntil.size >= MAX_FAILURES_REMEMBERED) failedUntil.delete(failedUntil.keys().next().value as string);
            failedUntil.set(key, now() + retryMs);
        },
        /** How long the file of `key` is still not tried again (0 = it may be). */
        remaining(key: string): number {
            const until = failedUntil.get(key);
            if (until === undefined) return 0;
            if (until <= now()) { failedUntil.delete(key); return 0; }
            return until - now();
        },
    };
}

/** The sidecar's answer, waiting out its own full queue a few times. */
async function convertWaitingOutBusy(client: OfficeRenderClient, input: { bytes: Buffer; format: string; priority: RenderPriority }, sleep: (ms: number) => Promise<void>) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await client.convert(input);
        } catch (err) {
            if (!(err instanceof OfficeRenderBusyError) || attempt >= BUSY_RETRIES) throw err;
            await sleep(Math.min(err.retryAfterMs, 5000));
        }
    }
}

export function createOfficeRenderService(deps: OfficeRenderServiceDeps) {
    const now = deps.now ?? Date.now;
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref(); }));
    const log = deps.log ?? (nodeRequire('../../../telemetry/log.js') as Log);
    const failures = failureMemory(now, deps.limits.failedRetryMs);
    let typicalMs = FIRST_ESTIMATE_MS;

    /** When to ask again: soon while it converts; for a queued file, by the work ahead of it. */
    function pollAfter(position: number): number {
        if (position <= 0) return POLL_RENDERING_MS;
        const slots = Math.max(1, deps.slots?.() ?? 1);
        return Math.min(POLL_MAX_MS, Math.round(POLL_RENDERING_MS + (position * typicalMs) / slots));
    }

    interface JobPlan { client: OfficeRenderClient; input: OfficePreviewInput; format: string; sha: string; key: string; version: string }

    function job({ client, input, format, sha, key, version }: JobPlan) {
        return async ({ priority }: { priority: RenderPriority }): Promise<void> => {
            const started = now();
            try {
                const out = await convertWaitingOutBusy(client, { bytes: input.bytes, format, priority }, sleep);
                typicalMs = Math.round(0.8 * typicalMs + 0.2 * Math.max(1, now() - started));
                if (out.version !== version) client.forgetVersion();
                const stored = input.sealing ? await input.sealing.seal(out.pdf) : out.pdf;
                await deps.cache.write(out.version === version ? key : previewKey(input.ownerPrefix, sha, out.version), stored);
            } catch (err) {
                if (err instanceof OfficeRenderRejectedError) failures.remember(key);
                else client.forgetVersion();
                log.warn(`[OfficePreview] a ${format} preview was not made:`, (err as Error).message);
            }
        };
    }

    /** The cached PDF of `key`, opened when the file's picture is stored encrypted; null when there is none that opens. */
    async function readCached(key: string, input: OfficePreviewInput): Promise<Buffer | null> {
        const stored = await deps.cache.read(key);
        if (!stored || !input.sealing) return stored;
        try {
            return await input.sealing.open(stored);
        } catch {
            return null;
        }
    }

    /** One look: the final answer, or the state of the job of `key`. */
    async function renderOnce(input: OfficePreviewInput): Promise<{ result: OfficePreviewResult; key?: string }> {
        if (!isOwnerPrefix(input.ownerPrefix)) throw new Error('office preview: the owner prefix must be users/<id>/');
        const format = officePreviewFormat(input.format);
        if (!format) return { result: { status: 'unsupported', reason: 'format' } };
        if (input.bytes.length > deps.limits.maxInputBytes) return { result: { status: 'unsupported', reason: 'too_large' } };
        const client = deps.client;
        if (!client || !deps.storageAvailable()) return { result: { status: 'unavailable' } };
        let version: string;
        try {
            version = await client.version();
        } catch {
            return { result: { status: 'unavailable' } };
        }
        const sha = input.cacheId ?? sha256(input.bytes);
        const key = previewKey(input.ownerPrefix, sha, version);
        const pdf = await readCached(key, input);
        if (pdf) return { result: { status: 'ready', key, pdf } };
        const failedFor = failures.remaining(key);
        if (failedFor > 0) return { result: { status: 'failed', retryAfterMs: failedFor } };
        try {
            const state = deps.queue.submit({ key, owner: input.ownerPrefix, priority: input.priority ?? 'interactive', run: job({ client, input, format, sha, key, version }) });
            return { result: { status: state.state, position: state.position, retryAfterMs: pollAfter(state.position) }, key };
        } catch (err) {
            if (err instanceof RenderQueueFullError) return { result: { status: 'busy', retryAfterMs: 5000 } };
            throw err;
        }
    }

    /**
     * The preview of a file; with `waitMs`, waits up to that long for a conversion on its way (on the job itself,
     * so the answer comes the moment the PDF is stored).
     */
    async function render(input: OfficePreviewInput, { waitMs = 0 }: { waitMs?: number } = {}): Promise<OfficePreviewResult> {
        const until = now() + waitMs;
        for (;;) {
            const { result, key } = await renderOnce(input);
            const left = until - now();
            const waiting = result.status === 'queued' || result.status === 'rendering' || result.status === 'busy';
            if (!waiting || left <= 0) return result;
            const pause = key ? deps.queue.settled(key) : sleep(Math.min(left, 1000));
            await Promise.race([pause, sleep(left)]);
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
    const client = endpoint ? createOfficeRenderClient({ endpoint, timeoutMs: limits.timeoutMs }) : null;
    defaultService = createOfficeRenderService({
        client,
        cache: createPreviewCache(storage),
        storageAvailable: () => storage.isAvailable(),
        queue: createRenderQueue({ ...limits, concurrency: () => previewSlots(limits.concurrency, () => client?.intake() ?? null) }),
        limits,
        slots: () => client?.slots() ?? 2,
    });
    return defaultService;
}

/** The preview of an Office file as a PDF (see the header). Never waits for a conversion. */
export function renderOfficeToPdf(input: OfficePreviewInput): Promise<OfficePreviewResult> {
    return serverService().render(input);
}

/** The same, waiting up to `waitMs` for a conversion on its way (an in-process caller that needs the PDF now). */
export function renderOfficeToPdfWithin(input: OfficePreviewInput, waitMs: number): Promise<OfficePreviewResult> {
    return serverService().render(input, { waitMs });
}

/** True when this server is configured with a document converter (OFFICE_RENDER_URL). */
export function officePreviewConfigured(): boolean {
    return officeRenderEndpoint() !== null;
}
