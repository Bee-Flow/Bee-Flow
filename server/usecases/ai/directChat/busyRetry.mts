/**
 * A model round that the provider turned away because it was busy ("overloaded", 429, 503, 529) is tried again
 * after the wait the provider asked for, instead of ending the person's turn with the work of the earlier rounds
 * (a search, an image, a file) left without an answer.
 *
 * A round whose connection to the provider dropped before anything came back ("Connection error.", a reset socket)
 * is tried once more after a short wait: the work of the earlier rounds (a version written) then still gets its
 * answer. CHAT_CONNECTION_RETRIES sets how often (0 = never). A time-out is not tried again: it already waited.
 *
 * Only a round that has streamed nothing yet is tried again: once text or a tool call reached the person, a
 * second attempt would say it twice. CHAT_BUSY_RETRIES sets how often (0 = never), CHAT_BUSY_RETRY_MAX_WAIT_MS the
 * longest single wait.
 */
import { envInt } from '../../../utils/envNumber.mts';
import { recordLlmWait } from '../../../telemetry/capacity.mts';

interface BusyInfo { status: number | null; retryAfterMs: number | null }

export interface BusyRetryDeps {
    /** What the provider's error says about being busy, or null for any other error. */
    busyInfo: (err: unknown) => BusyInfo | null;
    wait?: (ms: number) => Promise<void>;
    retries?: number;
    maxWaitMs?: number;
    /** True once this round has streamed text, thinking or a tool call. */
    streamed: () => boolean;
    /** True when the person left: nothing is tried again for nobody. */
    gone?: () => boolean;
    onRetry?: (attempt: number, waitMs: number, err: unknown) => void;
    /** Whether the error is a dropped connection (default: isConnectionLost). */
    connectionLost?: (err: unknown) => boolean;
    /** How often a dropped connection is tried again (default CHAT_CONNECTION_RETRIES, 1). */
    connectionRetries?: number;
}

const DEFAULT_WAIT_MS = 2000;
const CONNECTION_WAIT_MS = 2000;
const LOST_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED']);

/** A connection to the provider that dropped (the SDK's APIConnectionError, a reset socket), not a time-out. */
export function isConnectionLost(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const e = err as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
    if (e.name === 'APIConnectionTimeoutError') return false;
    if (e.name === 'APIConnectionError') return true;
    if (typeof e.code === 'string' && LOST_CODES.has(e.code)) return true;
    return typeof e.message === 'string' && e.message.startsWith('Connection error');
}
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Runs `attempt`, and again while the provider says it is busy, up to the configured number of times. */
interface RetryState { busyTries: number; reconnects: number }

/** How long to wait before the next attempt after `err`, or null when the round ends with it. */
function nextWait(err: unknown, state: RetryState, deps: BusyRetryDeps, limits: { retries: number; maxWaitMs: number; connectionRetries: number }): number | null {
    if (deps.streamed() || deps.gone?.()) return null;
    if ((deps.connectionLost ?? isConnectionLost)(err)) {
        if (state.reconnects >= limits.connectionRetries) return null;
        state.reconnects += 1;
        return CONNECTION_WAIT_MS;
    }
    const busy = deps.busyInfo(err);
    if (!busy || state.busyTries >= limits.retries) return null;
    state.busyTries += 1;
    // Each further attempt waits longer when the provider named no wait itself.
    const asked = busy.retryAfterMs ?? DEFAULT_WAIT_MS * state.busyTries;
    return Math.min(Math.max(asked, 0), limits.maxWaitMs);
}

/** Runs `attempt`, and again while the provider says it is busy (or the connection dropped once), up to the configured number of times. */
export async function withBusyRetry<T>(attempt: () => Promise<T>, deps: BusyRetryDeps): Promise<T> {
    const limits = {
        retries: deps.retries ?? envInt('CHAT_BUSY_RETRIES', 3, { min: 0 }),
        maxWaitMs: deps.maxWaitMs ?? envInt('CHAT_BUSY_RETRY_MAX_WAIT_MS', 20000, { min: 0 }),
        connectionRetries: deps.connectionRetries ?? envInt('CHAT_CONNECTION_RETRIES', 1, { min: 0 }),
    };
    const wait = deps.wait ?? pause;
    const state: RetryState = { busyTries: 0, reconnects: 0 };
    for (;;) {
        try {
            return await attempt();
        } catch (err) {
            const waitMs = nextWait(err, state, deps, limits);
            if (waitMs === null) throw err;
            deps.onRetry?.(state.busyTries + state.reconnects, waitMs, err);
            const start = performance.now();
            try {
                await wait(waitMs);
            } finally {
                recordLlmWait('chat_retry', performance.now() - start);
            }
        }
    }
}
