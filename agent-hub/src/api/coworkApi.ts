/**
 * Thin client over /api/cowork for the Work surface.
 *
 * Cowork items are the schedules the Chat ⇄ Cowork switch produces: their own
 * rows, their own runner tick, and — unlike the prompt tasks this used to sit
 * on — a history row per execution, which is what the Studio Cowork tab reads.
 *
 * The `{ items, maxItems }` shape is kept for callers; only the transport
 * moved.
 */
import { API_BASE, authFetch } from '../utils/helpers';
import { apiJson } from './typedRequest';
import type {
    CoworkAgent, CoworkItem, CoworkPayload, CoworkReviewAction, CoworkTriggerPayload, CoworkRun, CoworkSpec, CoworkStatsData, CoworkUpdate,
} from './cowork.types';

const BASE = () => `${API_BASE}/api/cowork`;

/**
 * URL for one item, with an optional sub-path (`/toggle`, `/runs`).
 *
 * The id is escaped here, at the single place these URLs are built, so it can
 * only ever be one path segment: a `../` cannot climb out of /api/cowork and a
 * `?` cannot graft a query string onto the request. Ids happen to come from our
 * own list response today, but the guard belongs to the URL, not to today's
 * caller.
 */
const itemUrl = (id: string, suffix = ''): string => `${BASE()}/${encodeURIComponent(id)}${suffix}`;

/** An Error that also carries the server's machine-readable `code` (e.g. `mail_not_connected`). */
export class CoworkRequestError extends Error {
    code?: string;
    existingId?: string;
    /** The HTTP status; a refusal (4xx) is not tried again. */
    status?: number;
    constructor(message: string, code?: string, status?: number) {
        super(message);
        this.name = 'CoworkRequestError';
        this.code = code;
        this.status = status;
    }
}

async function readError(res: Response, fallback: string): Promise<Error> {
    const body = await res.json().catch(() => ({}));
    const error = new CoworkRequestError(body?.error || fallback, typeof body?.code === 'string' ? body.code : undefined, res.status);
    if (error.code === 'cowork_already_created' && typeof body.details?.id === 'string') error.existingId = body.details.id;
    return error;
}

export async function listCowork(): Promise<{ items: CoworkItem[]; maxItems: number; stepTypes?: string[] }> {
    const res = await authFetch(BASE());
    if (!res.ok) throw await readError(res, 'Could not load your work');
    const data = await res.json();
    return { items: data.schedules || [], maxItems: data.maxSchedules || 10, ...(Array.isArray(data.stepTypes) ? { stepTypes: data.stepTypes } : {}) };
}

/** The mail apps (`gmail`, `msgraph`) the signed-in user has connected: what a mail trigger can watch. */
export async function listCoworkMailProviders(): Promise<string[]> {
    const res = await authFetch(`${BASE()}/mail-providers`);
    if (!res.ok) throw await readError(res, 'Could not read your mail connections');
    const data = await res.json();
    return Array.isArray(data.providers) ? data.providers.filter((p: unknown): p is string => typeof p === 'string') : [];
}

export async function createCowork(payload: CoworkPayload | CoworkTriggerPayload, creationKey?: string): Promise<CoworkItem> {
    const res = await authFetch(BASE(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(creationKey && { 'Idempotency-Key': creationKey }) },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw await readError(res, 'Could not create this work');
    return res.json();
}

export async function updateCowork(id: string, payload: CoworkUpdate): Promise<CoworkItem> {
    const res = await authFetch(itemUrl(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw await readError(res, 'Could not save this work');
    return res.json();
}

export async function toggleCowork(id: string): Promise<unknown> {
    const res = await authFetch(itemUrl(id, '/toggle'), { method: 'POST' });
    if (!res.ok) throw await readError(res, 'Could not pause/resume this work');
    return res.json();
}

export async function runCoworkNow(id: string): Promise<unknown> {
    const res = await authFetch(itemUrl(id, '/run-now'), { method: 'POST' });
    if (!res.ok) throw await readError(res, 'Could not start this work');
    return res.json();
}

/** Stop what is on the go now: the making of its steps, their test, or its run. A refusal (nothing is) throws its sentence. */
export async function stopCowork(id: string): Promise<{ stopped: boolean; what?: 'making' | 'test' | 'run' }> {
    const res = await authFetch(itemUrl(id, '/stop'), { method: 'POST' });
    if (!res.ok) throw await readError(res, 'Could not stop this run');
    return res.json();
}

export async function deleteCowork(id: string): Promise<unknown> {
    const res = await authFetch(itemUrl(id), { method: 'DELETE' });
    if (!res.ok) throw await readError(res, 'Could not delete this work');
    return res.json();
}

/**
 * Ask the server to turn a spoken-language brief into a cowork spec.
 * Creates nothing — the caller decides what to do with the answer.
 */
export async function composeCowork(brief: string, { timezone }: { timezone?: string } = {}): Promise<CoworkSpec> {
    const res = await authFetch(`${BASE()}/compose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            brief,
            timezone: timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        }),
    });
    if (!res.ok) throw await readError(res, 'Could not work out what to schedule');
    return res.json();
}

/** Execution history for one schedule, newest first. */
export async function listCoworkRuns(id: string, { limit = 25, offset = 0 }: { limit?: number; offset?: number } = {}): Promise<{ runs: CoworkRun[]; total: number }> {
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    const res = await authFetch(itemUrl(id, `/runs?${qs}`));
    if (!res.ok) throw await readError(res, 'Could not load the run history');
    const data = await res.json();
    return { runs: data.runs || [], total: data.total || 0 };
}

/**
 * The figures behind one command (CW-11): how many times it ran, how many of those
 * succeeded, and how long one run takes on average.
 *
 * `total` counts the RETAINED history (the retention sweep cleans up after 90 days).
 * `runCount` is the lifetime counter of the schedule itself, and is what "ran 42
 * times" should say. They deliberately diverge. Do not confuse them.
 *
 * There is no cost or token field in here. The run path does not record usage
 * (CW-12), and a missing field that renders as "€ 0.00" is worse than a card that
 * is not there. `avgDurationMs` stays null as long as no attempt has been completed
 * yet. That is something other than zero milliseconds.
 */
export async function getCoworkStats(id: string): Promise<CoworkStatsData> {
    const res = await authFetch(itemUrl(id, '/stats'));
    if (!res.ok) throw await readError(res, 'Could not load the figures for this work');
    const data = await res.json();
    return {
        total: data.total || 0,
        success: data.success || 0,
        failed: data.failed || 0,
        avgDurationMs: data.avgDurationMs ?? null,
        runCount: data.runCount || 0,
        createdAt: data.createdAt || null,
    };
}

/** Agents the user can hand work to. Empty list when the beta is off. */
export async function listCoworkAgents(): Promise<CoworkAgent[]> {
    const res = await authFetch(`${API_BASE}/agents/all`);
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data) ? data : (data.agents || []);
}

/**
 * Handle a run that asked for review: answer it (the agent continues in the same conversation, as a follow-up run in
 * Cowork) or close it without a follow-up. A refusal (already handled, over the follow-up limit, the item is running)
 * throws a RefusedError with the server's message.
 */
export async function resolveCoworkReview(
    id: string, runId: string, body: { action: CoworkReviewAction; answer?: string },
): Promise<{ run: CoworkRun | null; followUpRunId: string | null }> {
    return apiJson('POST /api/cowork/{id}/runs/{runId}/review', { params: { id, runId }, body });
}
