import { acceptsStatus } from '../automationModel/httpOptions.mts';

const temporary = new Set([408, 425, 429, 500, 502, 503, 504]);

/** HTTP Retry-After is seconds or an HTTP date. A wait beyond the runner
 * limit ends the retry path instead of calling sooner than requested. */
export function retryAfterMs(value: string | null | undefined, now = Date.now()): number {
    if (!value) return 0;
    const text = value.trim();
    if (!text) return 0;
    if ([...text].every(c => c >= '0' && c <= '9')) return Number(text) * 1000;
    const at = Date.parse(text);
    return Number.isFinite(at) ? Math.max(at - now, 0) : 0;
}

export class HttpStatusError extends Error {
    errorClass = 'http_status';
    retryable: boolean;
    retryAfterMs: number;
    constructor(status: number, wait: string | null | undefined) {
        super(`http_request: HTTP ${status} is outside the accepted status codes.`);
        this.retryable = temporary.has(status);
        this.retryAfterMs = this.retryable ? retryAfterMs(wait) : 0;
    }
}

export function checkStatus(step: Parameters<typeof acceptsStatus>[0], status: number, retryAfter?: string | null) {
    if (!acceptsStatus(step, status)) throw new HttpStatusError(status, retryAfter);
}
