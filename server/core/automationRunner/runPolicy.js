// @typecheck
/**
 * `definition.runPolicy` — how an automation behaves when it runs (Studio →
 * Automations handoff 5, Settings › Advanced):
 *
 *   {
 *     retry:          { max: 0..5, then: 'stop_notify' | 'continue' },
 *     maxDurationMin: 1..60,
 *     concurrency:    'serial' | 'parallel',
 *     maxConcurrentRuns: 1..100 (only applies in parallel mode),
 *     retentionDays:  7..365,
 *     connections:    'owner' | 'caller',
 *   }
 *
 * Every key is optional; a missing one means the platform default:
 *
 *   retry.max       the default retry count for a step WITHOUT its own
 *                   `retry` (a step's own setting always wins). Default 0.
 *   retry.then      after the last attempt fails: 'stop_notify' ends the run
 *                   as failed and notifies (today's behaviour); 'continue'
 *                   records the step as a handled error and carries on down
 *                   its normal path. Branching steps (If/Switch/Guard) always
 *                   stop: there is no single "normal path" out of them.
 *   maxDurationMin  the run's time budget, WORK time only — waiting on a
 *                   Wait step, an approval or a form page does not count
 *                   (the runner already extends its deadline for those).
 *   concurrency     'serial' (default): one live run at a time, as before.
 *                   'parallel': a live run that finds the automation busy runs
 *                   alongside instead of waiting or being skipped. An automation
 *                   an agent starts (trigger agent_call) defaults to 'parallel':
 *                   two colleagues asking at once must both get an answer.
 *   connections     whose integration connections (Google, Microsoft, Nextcloud,
 *                   ...) a run uses when somebody OTHER than the owner starts it
 *                   (a shared user, an agent calling the automation).
 *                   'owner' (default): the owner's, as ever. 'caller': only the
 *                   starter's own, never the owner's; a starter without the
 *                   connection stops the run before step 1
 *                   (callerConnections.js). The option can only NARROW access.
 *   retentionDays   run history for THIS automation is deleted after
 *                   min(platform retention, retentionDays) days
 *                   (jobs/runRetention.js).
 *
 * Two functions: `sanitizeRunPolicy` for the save path (strict — a value out
 * of range is an error the author sees, never silently clamped), and
 * `resolveRunPolicy` for the runner (lenient — whatever is stored, the runner
 * gets a complete, in-range policy).
 *
 * Pure.
 */

'use strict';

const RETRY_MAX = 5;
// The longest wait between two tries of one step: the default run budget.
const RETRY_BACKOFF_MAX_MS = 300_000;
const RETRY_THEN = Object.freeze(['stop_notify', 'continue']);
const DURATION_MIN = 1;
const DURATION_MAX = 60;
const CONCURRENCY = Object.freeze(['serial', 'parallel']);
const MAX_CONCURRENT_RUNS = 100;
const MAX_QUEUED_RUNS = 100;
const CONNECTIONS = Object.freeze(['owner', 'caller']);
const RETENTION_MIN = 7;
const RETENTION_MAX = 365;

const DEFAULT_RUN_POLICY = Object.freeze({
    retry: Object.freeze({ max: 0, then: 'stop_notify' }),
    maxDurationMin: null,
    concurrency: 'serial',
    retentionDays: null,
    connections: 'owner',
});

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
/**
 * @param {string} path
 * @param {string} message
 */
const issue = (path, message) => ({ code: 'run_policy.invalid', severity: 'error', path: `runPolicy.${path}`, message });

/**
 * Validate and clean a runPolicy for storage.
 *
 * Unknown keys are dropped (a client that sends a field the server does not
 * know gets it removed, not stored to be misread later); every known key must
 * be the right type and in range, or it is an error naming the field.
 * `undefined` / `null` → `{ value: undefined }`: no policy, nothing stored.
 *
 * @returns {{ value: object|undefined, errors: Array<object> }}
 */
function sanitizeRunPolicy(raw) {
    if (raw === undefined || raw === null) return { value: undefined, errors: [] };
    if (typeof raw !== 'object' || Array.isArray(raw)) {
        return { value: undefined, errors: [issue('', 'runPolicy is an object: retry, maxDurationMin, concurrency, maxConcurrentRuns, connections, retentionDays.')] };
    }
    /** @type {{ code: string; severity: string; path: string; message: string; }[]} */
    const errors = [];
    const value = {};

    if (raw.retry !== undefined && raw.retry !== null) {
        const r = raw.retry;
        if (typeof r !== 'object' || Array.isArray(r)) {
            errors.push(issue('retry', 'retry is an object: { max, then }.'));
        } else {
            const retry = {};
            if (r.max !== undefined) {
                if (!isInt(r.max) || r.max < 0 || r.max > RETRY_MAX) errors.push(issue('retry.max', `retry.max is a whole number from 0 to ${RETRY_MAX}.`));
                else retry.max = r.max;
            }
            if (r.then !== undefined) {
                if (!RETRY_THEN.includes(r.then)) errors.push(issue('retry.then', `retry.then is one of: ${RETRY_THEN.join(', ')}.`));
                else retry.then = r.then;
            }
            if (Object.keys(retry).length) value.retry = retry;
        }
    }
    if (raw.maxDurationMin !== undefined && raw.maxDurationMin !== null) {
        const m = raw.maxDurationMin;
        if (!isInt(m) || m < DURATION_MIN || m > DURATION_MAX) errors.push(issue('maxDurationMin', `maxDurationMin is a whole number of minutes from ${DURATION_MIN} to ${DURATION_MAX}.`));
        else value.maxDurationMin = m;
    }
    if (raw.concurrency !== undefined && raw.concurrency !== null) {
        if (!CONCURRENCY.includes(raw.concurrency)) errors.push(issue('concurrency', `concurrency is one of: ${CONCURRENCY.join(', ')}.`));
        else value.concurrency = raw.concurrency;
    }
    if (raw.maxConcurrentRuns != null) {
        const n = raw.maxConcurrentRuns;
        if (!isInt(n) || n < 1 || n > MAX_CONCURRENT_RUNS) {
            errors.push(issue('maxConcurrentRuns', `Set the maximum number of parallel runs to a whole number from 1 to ${MAX_CONCURRENT_RUNS}.`));
        } else value.maxConcurrentRuns = n;
    }
    if (raw.connections !== undefined && raw.connections !== null) {
        if (!CONNECTIONS.includes(raw.connections)) errors.push(issue('connections', `connections is one of: ${CONNECTIONS.join(', ')}.`));
        else value.connections = raw.connections;
    }
    if (raw.retentionDays !== undefined && raw.retentionDays !== null) {
        const d = raw.retentionDays;
        if (!isInt(d) || d < RETENTION_MIN || d > RETENTION_MAX) errors.push(issue('retentionDays', `retentionDays is a whole number of days from ${RETENTION_MIN} to ${RETENTION_MAX}.`));
        else value.retentionDays = d;
    }
    return { value: errors.length ? undefined : value, errors };
}

/**
 * A definition with its runPolicy sanitised in place of the one it carried.
 * Returns `{ definition, errors }`; the definition is a shallow copy only when
 * something changed.
 */
function withSanitizedRunPolicy(definition) {
    if (!definition || typeof definition !== 'object' || definition.runPolicy === undefined) {
        return { definition, errors: [] };
    }
    const { value, errors } = sanitizeRunPolicy(definition.runPolicy);
    if (errors.length) return { definition, errors };
    const next = { ...definition };
    if (value === undefined) delete next.runPolicy;
    else next.runPolicy = value;
    return { definition: next, errors: [] };
}

/**
 * The concurrency an automation gets when it stores none: 'parallel' when an
 * agent starts it, else the platform default.
 * @param {unknown} definition
 */
function defaultConcurrencyOf(definition) {
    const trigger = definition && typeof definition === 'object' ? /** @type {{ trigger?: { kind?: unknown } }} */ (definition).trigger : null;
    return trigger && trigger.kind === 'agent_call' ? 'parallel' : DEFAULT_RUN_POLICY.concurrency;
}

function parallelLimit(concurrency, maxConcurrentRuns) {
    if (concurrency !== 'parallel' || !isInt(maxConcurrentRuns)) return {};
    return { maxConcurrentRuns: Math.min(MAX_CONCURRENT_RUNS, Math.max(1, maxConcurrentRuns)) };
}

/** The complete policy a run follows. Never throws; bad stored values fall back to defaults. */
function resolveRunPolicy(definition) {
    const raw = definition && typeof definition === 'object' ? definition.runPolicy : null;
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const r = src.retry && typeof src.retry === 'object' ? src.retry : {};
    const max = isInt(r.max) ? Math.min(Math.max(r.max, 0), RETRY_MAX) : DEFAULT_RUN_POLICY.retry.max;
    const then = RETRY_THEN.includes(r.then) ? r.then : DEFAULT_RUN_POLICY.retry.then;
    const dur = isInt(src.maxDurationMin) ? Math.min(Math.max(src.maxDurationMin, DURATION_MIN), DURATION_MAX) : null;
    const days = isInt(src.retentionDays) ? Math.min(Math.max(src.retentionDays, RETENTION_MIN), RETENTION_MAX) : null;
    const concurrency = CONCURRENCY.includes(src.concurrency) ? src.concurrency : defaultConcurrencyOf(definition);
    return {
        retry: { max, then },
        maxDurationMin: dur,
        concurrency,
        ...parallelLimit(concurrency, src.maxConcurrentRuns),
        retentionDays: days,
        connections: CONNECTIONS.includes(src.connections) ? src.connections : DEFAULT_RUN_POLICY.connections,
    };
}

/**
 * A step's stored `retry`, bounded. Nothing validates the field on save, so
 * what a run follows is clamped here: at most RETRY_MAX extra tries (the
 * automation default's own ceiling, and the most the editor offers) and at
 * most RETRY_BACKOFF_MAX_MS between two of them. Anything that is not a number
 * reads as 0, which is the runner's "do not retry".
 * @param {unknown} retry
 * @returns {{ max: number, backoffMs: number } | null}
 */
function boundedStepRetry(retry) {
    if (!retry || typeof retry !== 'object') return null;
    const r = /** @type {{ max?: unknown, backoffMs?: unknown }} */ (retry);
    /** @param {unknown} v @param {number} ceiling */
    const bounded = (v, ceiling) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 0), ceiling) : 0;
    };
    return { max: bounded(r.max, RETRY_MAX), backoffMs: bounded(r.backoffMs, RETRY_BACKOFF_MAX_MS) };
}

/** The retry a step gets: its own (bounded) when it has one, else the automation's default (or null). */
function stepRetryFor(step, policy) {
    if (step && step.retry) return boundedStepRetry(step.retry);
    const max = policy?.retry?.max || 0;
    return max > 0 ? { max } : null;
}

/** The run timeout in ms the automation asks for, or null for "use the row / platform default". */
function runTimeoutMsFor(policy) {
    return policy && isInt(policy.maxDurationMin) ? policy.maxDurationMin * 60_000 : null;
}

module.exports = {
    DEFAULT_RUN_POLICY, MAX_CONCURRENT_RUNS, MAX_QUEUED_RUNS,
    RETRY_MAX, RETRY_BACKOFF_MAX_MS, RETRY_THEN, DURATION_MIN, DURATION_MAX, CONCURRENCY, CONNECTIONS, RETENTION_MIN, RETENTION_MAX,
    sanitizeRunPolicy,
    withSanitizedRunPolicy,
    resolveRunPolicy,
    defaultConcurrencyOf,
    boundedStepRetry,
    stepRetryFor,
    runTimeoutMsFor,
};

/**
 * @typedef {{ retry?: { max?: number, then?: string }, maxDurationMin?: number|null, concurrency?: string, maxConcurrentRuns?: number|null,
 *   connections?: string, retentionDays?: number|null }} RunPolicyInput
 * @typedef {ReturnType<typeof resolveRunPolicy>} RunPolicy
 * @typedef {{ runPolicy?: RunPolicyInput, [key: string]: unknown }} PolicyDefinition
 */
