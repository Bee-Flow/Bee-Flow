// @typecheck strict
/**
 * One budget per leaf, or per item for a fan-out. A leaf may checkpoint a
 * confirmed channel or page in its private progress object. The next unit
 * then has its own budget, while attempt numbers keep increasing for the log.
 * The object lives only for this dispatch, never on a definition or run.
 */
const { cancellableSleep } = require('./cancellableSleep');
const { isRunCancelled, RunCancelledError } = require('./runCancelled.mts');
const { stepRetryFor, RETRY_BACKOFF_MAX_MS } = require('./runPolicy');

const containers = new Set(['loop', 'parallel', 'call_layer', 'call_block']);
const listWrites = new Set(['sharepoint_create_item', 'sharepoint_update_item', 'sharepoint_delete_item']);

/** @param {{ type?: string, method?: string, acceptedStatuses?: unknown, tool?: string }} step @param {import('./runPolicy').RunPolicy} policy */
function actionRetry(step, policy) {
    // Replaying a container after an inner action failed would repeat all
    // its successful siblings and multiply the configured number of tries.
    if (containers.has(step.type || '')) return null;
    if (step.type === 'integration_action' && listWrites.has(step.tool || '')) return null;
    // Transport retries on old definitions are an existing contract. A new
    // status policy never replays a write whose effect may already be live.
    if (step.type === 'http_request' && step.acceptedStatuses !== undefined
        && !['GET', 'HEAD'].includes(String(step.method || 'GET').toUpperCase())) return null;
    return stepRetryFor(step, policy);
}

/**
 * @typedef {{ completed: number, checkCancel?: (() => Promise<void>) | null }} Progress
 * @typedef {{ number: number, startedAt: string, progress: Progress }} Attempt
 * @typedef {Error & { errorClass?: string, retryable?: boolean, retryAfterMs?: number }} ActionError
 * @typedef {{ max: number, backoffMs?: number } | null} Retry
 */

/** @param {ActionError} error @param {Retry} retry @param {number} failures */
function retryDelay(error, retry, failures) {
    if (!retry || failures > retry.max || error.retryable === false || error.errorClass === 'binding_unresolved') return null;
    const delay = Math.max(retry.backoffMs || 0, error.retryAfterMs || 0);
    return delay <= RETRY_BACKOFF_MAX_MS ? delay : null;
}

/**
 * @template T
 * @param {{ retry: Retry, signal?: AbortSignal, checkCancel?: (() => Promise<void>) | null,
 *   perform: (attempt: Attempt) => Promise<T>,
 *   failed: (error: ActionError, attempt: Attempt) => Promise<void> | void }} options
 */
async function attemptAction({ retry, signal, checkCancel, perform, failed }) {
    const progress = { completed: 0, checkCancel };
    let failures = 0;
    for (let number = 1; ; number++) {
        const checkpoint = progress.completed;
        const attempt = { number, progress, startedAt: new Date().toISOString() };
        try {
            return await perform(attempt);
        } catch (error) {
            if (isRunCancelled(error) || signal?.aborted) throw new RunCancelledError();
            await failed(error, attempt); // records this attempt, or rethrows a control signal
            failures = progress.completed !== checkpoint ? 1 : failures + 1;
            const delay = retryDelay(error, retry, failures);
            if (delay === null) throw error;
            await cancellableSleep(delay, signal);
            if (signal?.aborted) throw new RunCancelledError();
            await checkCancel?.();
        }
    }
}

module.exports = { actionRetry, attemptAction };
