/**
 * A time-out for one model call made by an App Studio action step.
 *
 * Without it a provider that stops answering holds the step (and the whole
 * sequence, and app_run_action) for as long as the provider's own socket
 * time-out, minutes, and leaves the records the sequence had already touched
 * half updated. This guard gives every call a deadline, ABORTS the request when
 * it passes (the signal reaches the provider SDK, see the adapters in
 * core/providers), retries ONCE after a time-out, and then fails the step with a
 * message the dispatcher passes through (see actionExecutor/dispatch.js).
 *
 * Only the app action path uses it. Other errors are not retried here.
 *
 * Limit: STUDIO_AI_CALL_TIMEOUT_MS, default 180000 (an AI step over a stack of documents takes minutes), 0 = no time-out (STUDIO_APP_AI_TIMEOUT_MS is
 * read as an alias when it is unset; aiRuntime's adapter timeoutMs reads the same value).
 * Logs carry the step kind, the model id, durations and a status or code, never
 * prompt text, document content or an error message from the provider.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const DEFAULT_AI_CALL_TIMEOUT_MS = 180_000;

type LogLike = { info: (...a: unknown[]) => void };
/** `timeoutMs`: this call's own time-out in place of the configured one (an Investigate run's, research/researchLimits.mts). */
export type GuardDeps = { log?: LogLike; now?: () => number; env?: Record<string, string | undefined>; timeoutMs?: number };

/** Env value to milliseconds: unset, blank, negative or not a number gives the default; 0 means no time-out. */
export function aiCallTimeoutMs(env: Record<string, string | undefined> = process.env): number {
    const own = env.STUDIO_AI_CALL_TIMEOUT_MS;
    // The older STUDIO_APP_AI_TIMEOUT_MS (the adapters' timeoutMs) is an alias, read only when the knob is unset.
    const raw = own === undefined || String(own).trim() === '' ? env.STUDIO_APP_AI_TIMEOUT_MS : own;
    if (raw === undefined || String(raw).trim() === '') return DEFAULT_AI_CALL_TIMEOUT_MS;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return DEFAULT_AI_CALL_TIMEOUT_MS;
    return Math.floor(n);
}

/** The step error: HttpError-shaped (status, code, safe) so the dispatcher keeps the message. */
export function aiTimeoutError(timeoutMs: number): Error {
    const { HttpError } = nodeRequire('../core/http/errors');
    const seconds = Math.round(timeoutMs / 1000);
    const e = new HttpError(504, 'ai_timeout', `The AI gave no answer within ${seconds} s`);
    e.safe = true;
    return e;
}

/** What may be logged about a failure: a status or code, never the message. */
function safeReason(e: unknown): string {
    const x = e as { status?: unknown; code?: unknown; name?: unknown } | null;
    if (typeof x?.status === 'number') return `status ${x.status}`;
    if (typeof x?.code === 'string') return x.code.slice(0, 60);
    return typeof x?.name === 'string' ? x.name.slice(0, 60) : 'error';
}

/** Rejects when the signal aborts (or has); `pending` is silenced so a late answer or error is not an unhandled rejection. */
function abortion(signal: AbortSignal, pending: Promise<unknown>, reason: () => Error = () => new Error('aborted')): Promise<never> {
    pending.catch(() => {});
    return new Promise<never>((_, reject) => {
        if (signal.aborted) { reject(reason()); return; }
        signal.addEventListener('abort', () => reject(reason()), { once: true });
    });
}

/**
 * Run `call` with an AbortSignal that fires after the configured time-out; one retry after a
 * time-out, then the step error. With the time-out off the call runs without a signal.
 */
export async function guardedAiCall<T>(
    call: (signal: AbortSignal | undefined) => Promise<T>,
    info: { kind: string; model: string },
    deps: GuardDeps = {},
): Promise<T> {
    const log = deps.log ?? nodeRequire('../telemetry/log');
    const now = deps.now ?? Date.now;
    const timeoutMs = typeof deps.timeoutMs === 'number' && deps.timeoutMs >= 0 ? Math.floor(deps.timeoutMs) : aiCallTimeoutMs(deps.env);
    const tag = `[AppAI] ${info.kind} ${info.model}`;

    for (let attempt = 1; ; attempt += 1) {
        const t0 = now();
        const controller = timeoutMs > 0 ? new AbortController() : null;
        let timedOut = false;
        const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
        try {
            const pending = call(controller?.signal);
            // An adapter that ignores the signal must not keep the step waiting: the deadline wins the race.
            const out = controller ? await Promise.race([pending, abortion(controller.signal, pending)]) : await pending;
            log.info(`${tag} done in ${now() - t0} ms`);
            return out;
        } catch (e) {
            const ms = now() - t0;
            if (!timedOut) {
                log.info(`${tag} failed after ${ms} ms: ${safeReason(e)}`);
                throw e;
            }
            log.info(`${tag} timed out after ${ms} ms (attempt ${attempt})`);
            if (attempt >= 2) throw aiTimeoutError(timeoutMs);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
}

/** A model as one call sees it: its id and, for an investigation (actionExecutor/investigatePort.mts), its own time-out and stop signal. */
export type GuardedModel = { modelId: string; callTimeoutMs?: unknown; signal?: unknown };

/**
 * The time-out of one call of `model`: its own `callTimeoutMs` when it has one (the writer of an investigation: a
 * deep-thinking answer over a run's notes takes longer than one step's call), otherwise STUDIO_AI_CALL_TIMEOUT_MS.
 */
export function callTimeoutOf(model: { callTimeoutMs?: unknown } | null | undefined): number {
    const own = model?.callTimeoutMs;
    return typeof own === 'number' && Number.isFinite(own) && own >= 0 ? Math.floor(own) : aiCallTimeoutMs();
}

const stopped = (): Error => Object.assign(new Error('The AI call was stopped'), { name: 'AbortError' });

/**
 * One model call of `model` under the guard: `run(extra)` gets `{ signal }` to pass on, aborted at the deadline or
 * when the model's own `signal` aborts (an investigation that was stopped). An adapter that ignores the signal does
 * not keep a stopped investigation waiting: the stop wins the race, as an AbortError.
 */
export function guardedModelCall<T>(kind: string, model: GuardedModel, run: (extra: { signal?: AbortSignal }) => Promise<T>): Promise<T> {
    const own = model.signal instanceof AbortSignal ? model.signal : null;
    return guardedAiCall((signal) => {
        const both = signal && own ? AbortSignal.any([signal, own]) : (signal ?? own);
        const pending = run(both ? { signal: both } : {});
        return own ? Promise.race([pending, abortion(own, pending, stopped)]) : pending;
    }, { kind, model: model.modelId }, model.callTimeoutMs === undefined ? {} : { timeoutMs: callTimeoutOf(model) });
}
