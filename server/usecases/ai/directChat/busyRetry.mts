/**
 * A model round that the provider turned away because it was busy ("overloaded", 429, 503, 529) is tried again
 * after the wait the provider asked for, instead of ending the person's turn with the work of the earlier rounds
 * (a search, an image, a file) left without an answer.
 *
 * Only a round that has streamed nothing yet is tried again: once text or a tool call reached the person, a
 * second attempt would say it twice. CHAT_BUSY_RETRIES sets how often (0 = never), CHAT_BUSY_RETRY_MAX_WAIT_MS the
 * longest single wait.
 */
import { envInt } from '../../../utils/envNumber.mts';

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
}

const DEFAULT_WAIT_MS = 2000;
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Runs `attempt`, and again while the provider says it is busy, up to the configured number of times. */
export async function withBusyRetry<T>(attempt: () => Promise<T>, deps: BusyRetryDeps): Promise<T> {
    const retries = deps.retries ?? envInt('CHAT_BUSY_RETRIES', 3, { min: 0 });
    const maxWaitMs = deps.maxWaitMs ?? envInt('CHAT_BUSY_RETRY_MAX_WAIT_MS', 20000, { min: 0 });
    const wait = deps.wait ?? pause;
    for (let tried = 0; ; tried += 1) {
        try {
            return await attempt();
        } catch (err) {
            const busy = deps.busyInfo(err);
            if (!busy || tried >= retries || deps.streamed() || deps.gone?.()) throw err;
            // Each further attempt waits longer when the provider named no wait itself.
            const asked = busy.retryAfterMs ?? DEFAULT_WAIT_MS * (tried + 1);
            const waitMs = Math.min(Math.max(asked, 0), maxWaitMs);
            deps.onRetry?.(tried + 1, waitMs, err);
            await wait(waitMs);
        }
    }
}
