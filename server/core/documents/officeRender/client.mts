/**
 * The HTTP client of the office-render sidecar (office-render/src/app.mjs).
 *
 *   version()                 GET /health, cached for a minute: the converter version every cache key carries
 *   slots()                   the converter's own number of conversions at once, from the same /health (null
 *                             before it answered, or when it does not say)
 *   intake()                  how many requests the converter wants in flight (its slots plus room to convert
 *                             waiting files of one kind together); its slots when it does not say
 *   convert({ bytes, format, priority }) POST /convert -> { pdf, version }; `priority` goes as X-Office-Priority
 *                             (background: made ahead of need, it waits behind every interactive conversion)
 *
 * Calls go through fetchFixedEndpoint (an operator-configured sidecar on a private network). What can go wrong
 * comes back as one of three errors, so the caller can tell "try later" from "this file has no preview":
 *   - OfficeRenderUnavailableError: no answer, a refused key, a 5xx: the converter is not usable right now;
 *   - OfficeRenderBusyError: the sidecar's queue is full (429); retry after `retryAfterMs`;
 *   - OfficeRenderRejectedError: the sidecar answered and will not convert this file (413, 415, 422, 504).
 */

import { createRequire } from 'node:module';
import type { OfficeRenderEndpoint } from './limits.mts';
import type { RenderPriority } from './queue.mts';

const nodeRequire = createRequire(import.meta.url);

export class OfficeRenderUnavailableError extends Error {
    constructor(message: string) { super(message); this.name = 'OfficeRenderUnavailableError'; }
}
export class OfficeRenderBusyError extends Error {
    readonly retryAfterMs: number;
    constructor(retryAfterMs: number) { super('the document converter is busy'); this.name = 'OfficeRenderBusyError'; this.retryAfterMs = retryAfterMs; }
}
export class OfficeRenderRejectedError extends Error {
    readonly code: string;
    constructor(code: string) { super(`the document converter refused the file (${code})`); this.name = 'OfficeRenderRejectedError'; this.code = code; }
}

type FetchLike = (url: string, init: RequestInit & { timeoutMs?: number }) => Promise<Response>;

export interface OfficeRenderClientDeps {
    endpoint: OfficeRenderEndpoint;
    /** One request, queue wait in the sidecar included. */
    timeoutMs: number;
    fetch?: FetchLike;
    now?: () => number;
    versionTtlMs?: number;
}

export interface OfficeRenderClient {
    version(): Promise<string>;
    slots(): number | null;
    intake(): number | null;
    convert(input: { bytes: Buffer; format: string; priority?: RenderPriority }): Promise<{ pdf: Buffer; version: string }>;
    /** Forget the cached version (after the sidecar went away, it may come back as another build). */
    forgetVersion(): void;
}

const REJECTED: Record<number, string> = { 413: 'too_large', 415: 'unsupported_format', 422: 'conversion_failed', 504: 'timeout' };

/** Only letters, digits, dot and dash: the version becomes part of a storage key. */
export function keySafeVersion(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    let out = '';
    for (const c of raw.slice(0, 64)) {
        const code = c.charCodeAt(0);
        const ok = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || c === '.' || c === '-';
        if (ok) out += c;
    }
    return out;
}

function wholePositive(raw: unknown): number | null {
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
}

function retryAfterMs(res: Response): number {
    const s = Number(res.headers.get('retry-after'));
    return Number.isFinite(s) && s > 0 ? Math.min(s, 60) * 1000 : 2000;
}

const realFetch: FetchLike = (url, init) =>
    (nodeRequire('../../../utils/fixedEndpointFetch.mts') as typeof import('../../../utils/fixedEndpointFetch.mts')).fetchFixedEndpoint(url, init);

export function createOfficeRenderClient(deps: OfficeRenderClientDeps): OfficeRenderClient {
    const fetchImpl = deps.fetch ?? realFetch;
    const now = deps.now ?? Date.now;
    const ttl = deps.versionTtlMs ?? 60_000;
    const auth: Record<string, string> = deps.endpoint.apiKey ? { Authorization: `Bearer ${deps.endpoint.apiKey}` } : {};
    let cached: { version: string; at: number } | null = null;
    let reportedSlots: number | null = null;
    let reportedIntake: number | null = null;

    async function call(path: string, init: RequestInit & { timeoutMs?: number }): Promise<Response> {
        try {
            return await fetchImpl(`${deps.endpoint.url}${path}`, init);
        } catch (err) {
            throw new OfficeRenderUnavailableError(`the document converter did not answer: ${(err as Error).message}`);
        }
    }

    async function version(): Promise<string> {
        if (cached && now() - cached.at < ttl) return cached.version;
        const res = await call('/health', { method: 'GET', timeoutMs: 5000 });
        if (!res.ok) throw new OfficeRenderUnavailableError(`the document converter answered ${res.status} on /health`);
        const body = await res.json().catch(() => null) as { version?: unknown; concurrency?: unknown; intake?: unknown } | null;
        const v = keySafeVersion(body?.version);
        if (!v) throw new OfficeRenderUnavailableError('the document converter reported no version');
        reportedSlots = wholePositive(body?.concurrency);
        reportedIntake = wholePositive(body?.intake) ?? reportedSlots;
        cached = { version: v, at: now() };
        return v;
    }

    async function convert({ bytes, format, priority = 'interactive' }: { bytes: Buffer; format: string; priority?: RenderPriority }): Promise<{ pdf: Buffer; version: string }> {
        const res = await call(`/convert?format=${encodeURIComponent(format)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'X-Office-Priority': priority, ...auth },
            body: new Uint8Array(bytes),
            timeoutMs: deps.timeoutMs,
        });
        if (res.status === 429) throw new OfficeRenderBusyError(retryAfterMs(res));
        if (REJECTED[res.status]) throw new OfficeRenderRejectedError(REJECTED[res.status]);
        if (!res.ok) throw new OfficeRenderUnavailableError(`the document converter answered ${res.status}`);
        const pdf = Buffer.from(await res.arrayBuffer());
        if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new OfficeRenderRejectedError('not_a_pdf');
        const v = keySafeVersion(res.headers.get('x-converter-version')) || await version();
        return { pdf, version: v };
    }

    return { version, slots: () => reportedSlots, intake: () => reportedIntake, convert, forgetVersion: () => { cached = null; } };
}
