/**
 * The server's side of the document converter: where it is and how much this replica sends it.
 *
 *   OFFICE_RENDER_URL                 base URL of the office-render sidecar (http://office-render:8400). Empty =
 *                                     no converter: every preview answers `unavailable`. selfhost.sh sets it only
 *                                     when the `office` profile runs.
 *   OFFICE_RENDER_API_KEY             sent as a bearer token when set (the sidecar's own OFFICE_RENDER_API_KEY).
 *   OFFICE_PREVIEW_CONCURRENCY        conversions this replica has in flight at once. 0 or unset: as many as the
 *                                     converter takes (the `intake` of its /health: its slots plus room to
 *                                     convert waiting files of one kind together), else 2
 *   OFFICE_PREVIEW_QUEUE_MAX          conversions waiting on this replica (default 20; 0 = none wait)
 *   OFFICE_PREVIEW_PER_USER_MAX       conversions one owner has queued or running (default 3; 0 = no cap)
 *   OFFICE_PREVIEW_MAX_INPUT_BYTES    largest file sent for a preview (default 50 MB)
 *   OFFICE_PREVIEW_TIMEOUT_MS         one request to the sidecar, queue wait there included (default 120000)
 *   OFFICE_PREVIEW_TTL_DAYS           cached previews older than this are swept (default 30; 0 = keep)
 *   OFFICE_PREVIEW_FAILED_RETRY_MS    a file the converter could not convert is not tried again for this long
 *                                     (default 120000)
 *
 * The sidecar has its own OFFICE_RENDER_* limits (office-render/src/config.mjs); the two sets are separate on
 * purpose, so one .env can tune the container and the server without one setting meaning two things.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
type EnvInt = (name: string, fallback: number, opts?: { min?: number; max?: number }) => number;
const envInt = (): EnvInt => (nodeRequire('../../../utils/envNumber.mts') as { envInt: EnvInt }).envInt;

const MB = 1024 * 1024;

export interface OfficePreviewLimits {
    concurrency: number;
    queueMax: number;
    perUserMax: number;
    maxInputBytes: number;
    timeoutMs: number;
    ttlDays: number;
    failedRetryMs: number;
}

export function officePreviewLimits(): OfficePreviewLimits {
    const int = envInt();
    return {
        concurrency: int('OFFICE_PREVIEW_CONCURRENCY', 0, { min: 0, max: 64 }),
        queueMax: int('OFFICE_PREVIEW_QUEUE_MAX', 20, { min: 0 }),
        perUserMax: int('OFFICE_PREVIEW_PER_USER_MAX', 3, { min: 0 }),
        maxInputBytes: int('OFFICE_PREVIEW_MAX_INPUT_BYTES', 50 * MB, { min: 1 }),
        timeoutMs: int('OFFICE_PREVIEW_TIMEOUT_MS', 120_000, { min: 1000 }),
        ttlDays: int('OFFICE_PREVIEW_TTL_DAYS', 30, { min: 0 }),
        failedRetryMs: int('OFFICE_PREVIEW_FAILED_RETRY_MS', 120_000, { min: 0 }),
    };
}

/** Slots when neither the operator nor the converter gave a number. */
const DEFAULT_SLOTS = 2;
/** The most in flight taken over from what the converter reports. */
const MAX_FOLLOWED_SLOTS = 16;

/**
 * The replica's conversions in flight: OFFICE_PREVIEW_CONCURRENCY when set, else what the converter takes
 * (`intake`: every slot busy plus room for batches; the rest waits here, in this queue's order), else 2.
 */
export function previewSlots(configured: number, converterIntake: () => number | null): number {
    if (configured > 0) return configured;
    const reported = converterIntake();
    return reported ? Math.min(reported, MAX_FOLLOWED_SLOTS) : DEFAULT_SLOTS;
}

export interface OfficeRenderEndpoint {
    url: string;
    apiKey: string;
}

/** The sidecar's address, or null when none is configured. */
export function officeRenderEndpoint(env: NodeJS.ProcessEnv = process.env): OfficeRenderEndpoint | null {
    let url = (env.OFFICE_RENDER_URL || '').trim();
    while (url.endsWith('/')) url = url.slice(0, -1);
    if (!url) return null;
    return { url, apiKey: (env.OFFICE_RENDER_API_KEY || '').trim() };
}

/** The formats the converter takes (office-render/src/formats.mjs). */
export const OFFICE_PREVIEW_FORMATS: readonly string[] = Object.freeze(['docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'pptx', 'ppt', 'odp']);

/** A file extension or format name as a converter format (`.DOCX` -> `docx`), or '' when it has no preview. */
export function officePreviewFormat(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const f = raw.trim().toLowerCase();
    const bare = f.startsWith('.') ? f.slice(1) : f;
    return OFFICE_PREVIEW_FORMATS.includes(bare) ? bare : '';
}
